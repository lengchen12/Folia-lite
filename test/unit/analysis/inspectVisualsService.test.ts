import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';
import type { InspectVisuals } from '@/services/analysis/inspectVisuals';
import { decodeStereoAtRate } from '@/services/analysis/trackAudio';

// test/unit/analysis/inspectVisualsService.test.ts
// C5 service: a stored row answers without reading bytes; a miss reads → decodes → computes →
// stores; a skipped / undecodable / unreadable track is a failure and writes nothing; two asks for
// the same track share one job. The worker fallback is exercised for real (Node has no Worker, so
// computeInspectVisualsOffThread runs the same pure function on the main thread).

const mocks = vi.hoisted(() => ({
    getFromCache: vi.fn(),
    saveToCache: vi.fn(),
    readTrackBytes: vi.fn(),
    decodeTrackAtRate: vi.fn(),
    getPlaybackAnalysisTarget: vi.fn(),
}));

vi.mock('@/services/db', () => ({
    getFromCache: mocks.getFromCache,
    saveToCache: mocks.saveToCache,
}));
vi.mock('@/services/beatFx/beatFxSource', () => ({
    readTrackBytes: mocks.readTrackBytes,
}));
vi.mock('@/services/analysis/trackBytes', () => ({
    decodeTrackAtRate: mocks.decodeTrackAtRate,
}));
vi.mock('@/services/playbackRecovery/representationRegistry', () => ({
    getPlaybackAnalysisTarget: mocks.getPlaybackAnalysisTarget,
}));

import {
    ensureInspectVisuals,
    isInspectVisuals,
    readStoredInspectVisuals,
    resetInspectVisualsForTests,
} from '@/services/analysis/inspectVisualsService';
import {
    INSPECT_VISUALS_VERSION,
    inspectVisualsCacheKey,
    isInspectVisualsKey,
} from '@/services/analysis/inspectVisualsKeys';
import { computeInspectVisuals, GONIOMETER_SIZE } from '@/services/analysis/inspectVisuals';

const song = { id: 'song-1', title: 'One', durationMs: 4000 } as unknown as SongResult;
const KEY = 'analysis-key-1';

const stereoBuffer = (sampleRate = 22050) => {
    const left = new Float32Array(22050 * 2).fill(0.25);
    const right = Float32Array.from({ length: 22050 * 2 }, (_, index) => Math.sin(index / 10));
    return {
        sampleRate,
        duration: 2,
        numberOfChannels: 2,
        getChannelData: (channel: number) => (channel === 0 ? left : right),
    };
};

const storedVisuals = (key: string): InspectVisuals =>
    computeInspectVisuals({
        left: new Float32Array(64).fill(0.25),
        right: null,
        sampleRate: 100,
        durationSec: 1,
        buckets: 4,
        analysisKey: key,
    });

const setupTarget = () => {
    mocks.getPlaybackAnalysisTarget.mockReturnValue({ key: KEY, representation: { format: 'flac' } });
};

describe('inspect visuals cache keys', () => {
    it('stamps the version into the key and recognises its own prefix', () => {
        expect(INSPECT_VISUALS_VERSION).toBe(1);
        expect(inspectVisualsCacheKey('abc')).toBe('inspect_visuals_abc_v1');
        expect(isInspectVisualsKey('inspect_visuals_abc_v1')).toBe(true);
        expect(isInspectVisualsKey('automix_profile_abc')).toBe(false);
        expect(isInspectVisualsKey('lyric_abc')).toBe(false);
    });
});

describe('ensureInspectVisuals', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetInspectVisualsForTests();
        setupTarget();
        mocks.getFromCache.mockResolvedValue(null);
        mocks.saveToCache.mockResolvedValue(undefined);
        mocks.readTrackBytes.mockResolvedValue({ bytes: new Uint8Array([1, 2, 3]), source: 'own' });
        mocks.decodeTrackAtRate.mockResolvedValue(stereoBuffer());
    });

    it('answers from the stored row without reading or decoding the track', async () => {
        mocks.getFromCache.mockResolvedValue(storedVisuals(KEY));
        const result = await ensureInspectVisuals(song);
        expect(result.status).toBe('ready');
        if (result.status === 'ready') {
            expect(result.cached).toBe(true);
            expect(result.key).toBe(KEY);
            expect(result.visuals.correlation).toBeCloseTo(1, 6);
        }
        expect(mocks.readTrackBytes).not.toHaveBeenCalled();
        expect(mocks.decodeTrackAtRate).not.toHaveBeenCalled();
        expect(mocks.saveToCache).not.toHaveBeenCalled();
    });

    it('ignores a stored row of another version or for another key', async () => {
        const wrongVersion = { ...storedVisuals(KEY), version: INSPECT_VISUALS_VERSION + 1 };
        mocks.getFromCache.mockResolvedValueOnce(wrongVersion);
        const result = await ensureInspectVisuals(song);
        expect(result.status).toBe('ready');
        if (result.status === 'ready') expect(result.cached).toBe(false);
        expect(mocks.readTrackBytes).toHaveBeenCalledTimes(1);
    });

    it('on a miss: reads, decodes at 22.05 kHz, computes stereo stats and stores the row', async () => {
        const result = await ensureInspectVisuals(song);
        expect(result.status).toBe('ready');
        if (result.status !== 'ready') return;
        expect(result.cached).toBe(false);
        expect(result.key).toBe(KEY);
        expect(mocks.decodeTrackAtRate).toHaveBeenCalledWith(
            KEY,
            22050,
            expect.any(Uint8Array),
            decodeStereoAtRate,
            'inspect visuals',
            'own',
            true,
        );
        expect(mocks.saveToCache).toHaveBeenCalledWith(inspectVisualsCacheKey(KEY), result.visuals);
        expect(result.visuals.analysisKey).toBe(KEY);
        expect(result.visuals.stereo).toBe(true);
        expect(result.visuals.sampleRate).toBe(22050);
        expect(result.visuals.durationSec).toBe(2);
        expect(result.visuals.peakMax.length).toBe(1024);
        expect(result.visuals.gonio.length).toBe(GONIOMETER_SIZE * GONIOMETER_SIZE);
    });

    it('reports progress in order', async () => {
        const stages: string[] = [];
        await ensureInspectVisuals(song, { onProgress: progress => stages.push(progress.stage) });
        expect(stages).toEqual(['reading', 'decoding', 'computing']);
    });

    it('is mono-safe: a one-channel decode produces stereo:false and no goniometer', async () => {
        const mono = stereoBuffer();
        mocks.decodeTrackAtRate.mockResolvedValue({
            ...mono,
            numberOfChannels: 1,
            getChannelData: () => new Float32Array(22050 * 2).fill(0.25),
        });
        const result = await ensureInspectVisuals(song);
        expect(result.status).toBe('ready');
        if (result.status !== 'ready') return;
        expect(result.visuals.stereo).toBe(false);
        expect(result.visuals.correlation).toBe(1);
        expect(result.visuals.sideToMidDb).toBeNull();
        expect(Array.from(result.visuals.gonio).every(value => value === 0)).toBe(true);
    });

    it('fails without writing when there are no bytes to read', async () => {
        mocks.readTrackBytes.mockResolvedValue({ bytes: null, note: 'skipped: missing', source: null });
        const result = await ensureInspectVisuals(song);
        expect(result).toEqual({ status: 'failed', key: KEY, reason: 'skipped: missing' });
        expect(mocks.decodeTrackAtRate).not.toHaveBeenCalled();
        expect(mocks.saveToCache).not.toHaveBeenCalled();
    });

    it('fails without writing when the decode fails', async () => {
        mocks.decodeTrackAtRate.mockResolvedValue(null);
        const result = await ensureInspectVisuals(song);
        expect(result).toEqual({ status: 'failed', key: KEY, reason: 'decode-failed' });
        expect(mocks.saveToCache).not.toHaveBeenCalled();
    });

    it('fails without writing when reading throws', async () => {
        mocks.readTrackBytes.mockRejectedValue(new Error('disk gone'));
        const result = await ensureInspectVisuals(song);
        expect(result.status).toBe('failed');
        if (result.status === 'failed') expect(result.reason).toContain('disk gone');
        expect(mocks.saveToCache).not.toHaveBeenCalled();
    });

    it('lets two asks for the same track share one job', async () => {
        let releaseRead: (value: unknown) => void = () => {};
        mocks.readTrackBytes.mockImplementationOnce(
            () => new Promise(resolve => { releaseRead = resolve; }),
        );
        const first = ensureInspectVisuals(song);
        const second = ensureInspectVisuals(song);
        // Let both calls get through their cache lookup so the read is actually in flight.
        await vi.waitFor(() => expect(mocks.readTrackBytes).toHaveBeenCalledTimes(1));
        releaseRead({ bytes: new Uint8Array([1]), source: 'own' });
        const [a, b] = await Promise.all([first, second]);
        expect(a.status).toBe('ready');
        expect(b.status).toBe('ready');
        expect(mocks.readTrackBytes).toHaveBeenCalledTimes(1);
        expect(mocks.decodeTrackAtRate).toHaveBeenCalledTimes(1);
        expect(mocks.saveToCache).toHaveBeenCalledTimes(1);
    });

    it('force re-runs a track that already has a stored row', async () => {
        mocks.getFromCache.mockResolvedValue(storedVisuals(KEY));
        const result = await ensureInspectVisuals(song, { force: true });
        expect(result.status).toBe('ready');
        expect(mocks.readTrackBytes).toHaveBeenCalledTimes(1);
    });
});

describe('readStoredInspectVisuals / isInspectVisuals', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetInspectVisualsForTests();
    });

    it('accepts a well-formed row and rejects malformed or foreign ones', async () => {
        const good = storedVisuals(KEY);
        expect(isInspectVisuals(good)).toBe(true);
        expect(isInspectVisuals(null)).toBe(false);
        expect(isInspectVisuals({ ...good, version: 99 })).toBe(false);
        expect(isInspectVisuals({ ...good, peakMax: new Int16Array(3) })).toBe(false);
        expect(isInspectVisuals({ ...good, gonio: new Uint8Array(10) })).toBe(false);
        expect(isInspectVisuals({ ...good, transients: new Int16Array(0) })).toBe(false);
        expect(isInspectVisuals({ ...good, correlation: Number.NaN })).toBe(false);

        mocks.getFromCache.mockResolvedValue(good);
        const read = await readStoredInspectVisuals(KEY);
        expect(read).not.toBeNull();
        expect(read!.analysisKey).toBe(KEY);

        mocks.getFromCache.mockResolvedValue({ ...good, analysisKey: 'other-key' });
        expect(await readStoredInspectVisuals(KEY)).toBeNull();

        mocks.getFromCache.mockResolvedValue({ ...good, version: 2 });
        expect(await readStoredInspectVisuals(KEY)).toBeNull();
    });
});
