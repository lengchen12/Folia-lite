import { getFromCache, saveToCache } from '../db';
import { readTrackBytes } from '../beatFx/beatFxSource';
import { getPlaybackAnalysisTarget } from '../playbackRecovery/representationRegistry';
import type { SongResult } from '../../types';
import { decodeStereoAtRate } from './trackAudio';
import { decodeTrackAtRate } from './trackBytes';
import { computeInspectVisualsOffThread } from './inspectVisualsOffThread';
import {
    GONIOMETER_SIZE,
    INSPECT_VISUALS_DECIMATE,
    INSPECT_VISUALS_SAMPLE_RATE,
    INSPECT_VISUALS_STEREO_STRIDE,
    CLIP_THRESHOLD,
    decimateStereo,
    type InspectVisuals,
} from './inspectVisuals';
import {
    INSPECT_VISUALS_VERSION,
    inspectVisualsCacheKey,
} from './inspectVisualsKeys';

// src/services/analysis/inspectVisualsService.ts
// Whole-song waveform / transient / stereo visuals, computed once per track and kept in
// `metadata_cache` under `inspect_visuals_<analysisKey>_v1` (about 14 KB a track).
//
// One decode feeds both cards: the waveform card and the vectorscope card share this service, and
// two asks for the same track join the same in-flight promise. Bytes come through the same
// `readTrackBytes` path as beats and profiles (the representation's bytes or the local copy), are
// decoded at 22.05 kHz, decimated by 4 and handed to the worker. Failures are not cached.

export type InspectVisualsStage = 'reading' | 'decoding' | 'computing';

export interface InspectVisualsProgress {
    stage: InspectVisualsStage;
}

export type InspectVisualsResult =
    | { status: 'ready'; key: string; visuals: InspectVisuals; cached: boolean }
    | { status: 'failed'; key: string; reason: string };

const inflight = new Map<string, Promise<InspectVisualsResult>>();

const isTypedArray = (value: unknown, kind: 'int16' | 'float32' | 'uint8'): value is Int16Array | Float32Array | Uint8Array => {
    if (kind === 'int16') return value instanceof Int16Array;
    if (kind === 'float32') return value instanceof Float32Array;
    return value instanceof Uint8Array;
};

/** Structural check on a row read back from the cache; a malformed or old row is ignored. */
export const isInspectVisuals = (value: unknown): value is InspectVisuals => {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Partial<InspectVisuals>;
    if (candidate.version !== INSPECT_VISUALS_VERSION) return false;
    if (typeof candidate.buckets !== 'number' || candidate.buckets <= 0) return false;
    const { peakMin, peakMax, rms, gonio } = candidate;
    if (!isTypedArray(peakMin, 'int16') || !isTypedArray(peakMax, 'int16') || !isTypedArray(rms, 'int16')) return false;
    if (peakMin.length !== candidate.buckets || peakMax.length !== candidate.buckets || rms.length !== candidate.buckets) return false;
    if (!isTypedArray(candidate.transients, 'float32')) return false;
    if (candidate.gonioSize !== GONIOMETER_SIZE || !isTypedArray(gonio, 'uint8') || gonio.length !== GONIOMETER_SIZE * GONIOMETER_SIZE) return false;
    if (typeof candidate.stereo !== 'boolean') return false;
    if (typeof candidate.correlation !== 'number' || !Number.isFinite(candidate.correlation)) return false;
    if (candidate.sideToMidDb !== null && (typeof candidate.sideToMidDb !== 'number' || !Number.isFinite(candidate.sideToMidDb))) return false;
    return true;
};

/** The stored visuals for `analysisKey`, or null when absent / an older version / malformed. */
export const readStoredInspectVisuals = async (analysisKey: string): Promise<InspectVisuals | null> => {
    const stored = await getFromCache<InspectVisuals>(inspectVisualsCacheKey(analysisKey));
    if (!stored || !isInspectVisuals(stored)) return null;
    if (stored.analysisKey !== analysisKey) return null;
    return stored;
};

const durationSecondsOf = (song: SongResult, buffer: AudioBuffer): number => {
    if (buffer.duration > 0) return buffer.duration;
    return typeof song.durationMs === 'number' && song.durationMs > 0 ? song.durationMs / 1000 : 0;
};

const runCompute = async (
    song: SongResult,
    key: string,
    representation: Parameters<typeof readTrackBytes>[2],
    onProgress?: (progress: InspectVisualsProgress) => void,
): Promise<InspectVisualsResult> => {
    try {
        onProgress?.({ stage: 'reading' });
        const read = await readTrackBytes(song, key, representation);
        if (!read.bytes) return { status: 'failed', key, reason: read.note ?? 'no-bytes' };

        onProgress?.({ stage: 'decoding' });
        const buffer = await decodeTrackAtRate(
            key,
            INSPECT_VISUALS_SAMPLE_RATE,
            read.bytes,
            decodeStereoAtRate,
            'inspect visuals',
            read.source,
            true,
        );
        if (!buffer) return { status: 'failed', key, reason: 'decode-failed' };

        onProgress?.({ stage: 'computing' });
        const left = buffer.getChannelData(0);
        const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
        // Count clips at the decoded rate: the 4x decimated arrays would only see a quarter of
        // them and the waveform card would under-report clipped samples.
        let clipCount = 0;
        for (let index = 0; index < left.length; index += 1) {
            if (Math.abs(left[index]) >= CLIP_THRESHOLD) clipCount += 1;
        }
        if (right) {
            for (let index = 0; index < right.length; index += 1) {
                if (Math.abs(right[index]) >= CLIP_THRESHOLD) clipCount += 1;
            }
        }
        const decimated = decimateStereo(left, right, INSPECT_VISUALS_DECIMATE);
        const visuals = await computeInspectVisualsOffThread({
            left: decimated.left,
            right: decimated.right,
            sampleRate: buffer.sampleRate / INSPECT_VISUALS_DECIMATE,
            sourceSampleRate: buffer.sampleRate,
            durationSec: durationSecondsOf(song, buffer),
            stereoStride: INSPECT_VISUALS_STEREO_STRIDE / INSPECT_VISUALS_DECIMATE,
            analysisKey: key,
            clipCount,
        });
        await saveToCache(inspectVisualsCacheKey(key), visuals);
        return { status: 'ready', key, visuals, cached: false };
    } catch (error) {
        return { status: 'failed', key, reason: String(error) };
    }
};

/**
 * The whole-song visuals for `song`: stored row when there is one, otherwise read → decode →
 * compute → store. A second ask for the same analysis key while one is running joins it.
 */
export const ensureInspectVisuals = async (
    song: SongResult,
    options: { onProgress?: (progress: InspectVisualsProgress) => void; force?: boolean } = {},
): Promise<InspectVisualsResult> => {
    const { key, representation } = getPlaybackAnalysisTarget(song);
    if (!options.force) {
        const stored = await readStoredInspectVisuals(key);
        if (stored) return { status: 'ready', key, visuals: stored, cached: true };
    }
    const running = inflight.get(key);
    if (running) return running;
    const run = runCompute(song, key, representation, options.onProgress).finally(() => {
        if (inflight.get(key) === run) inflight.delete(key);
    });
    inflight.set(key, run);
    return run;
};

/** Test-only: forgets in-flight jobs. */
export const resetInspectVisualsForTests = (): void => {
    inflight.clear();
};
