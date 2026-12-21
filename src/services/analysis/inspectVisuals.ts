// src/services/analysis/inspectVisuals.ts
// Pure computation of the «看这首» whole-song visuals: the waveform envelope (per-bucket min/max,
// RMS and transient onsets) and the stereo statistics + goniometer density grid.
//
// No DOM, no Worker, no audio graph: it takes Float32Array channels and returns plain typed arrays,
// so it runs on a worker or on the main thread (Node tests) and both paths compute the same answer.
// The caller decimates the channels before handing them over; `stereoStride` says how many input
// samples one stereo/goniometer sample spans (the service picks 8 original samples).

import { INSPECT_VISUALS_VERSION } from './inspectVisualsKeys';

export const INSPECT_VISUALS_BUCKETS = 1024;

/** Stereo statistics and goniometer sample every 8th input sample by default (22.05k → 2756 pairs/s). */
export const INSPECT_VISUALS_STEREO_STRIDE = 8;

/** Goniometer grid resolution in cells per side (96 × 96). */
export const GONIOMETER_SIZE = 96;

/** Largest number of transient onsets kept per track. */
export const MAX_TRANSIENTS = 64;

/** Sample rate the service decodes at before decimation. */
export const INSPECT_VISUALS_SAMPLE_RATE = 22050;

/** Decimation step applied to the channels before they go to the worker. */
export const INSPECT_VISUALS_DECIMATE = 4;

const SQRT2 = Math.SQRT2;
export const CLIP_THRESHOLD = 0.999;
const TRANSIENT_BLOCK_SECONDS = 0.02;
const TRANSIENT_RISE_SECONDS = 0.1;
const TRANSIENT_RISE_DB = 6;
const TRANSIENT_MERGE_SECONDS = 0.12;
const SILENCE_DB = -180;

export interface InspectVisualsInput {
    /** Left channel (or mono) samples, already decimated by the caller. */
    left: Float32Array;
    /** Right channel samples, or null for a mono source. */
    right: Float32Array | null;
    /** Sample rate of `left` / `right` (the decimated rate when decimated). */
    sampleRate: number;
    durationSec: number;
    buckets?: number;
    /** Stride in input samples between two stereo / goniometer samples; default 8. */
    stereoStride?: number;
    /** The decode sample rate recorded in the result; defaults to `sampleRate`. */
    sourceSampleRate?: number;
    /** The track's analysis key, stamped into the result by the service. */
    analysisKey?: string;
    /** Full-rate clip count measured before decimation; computed from the input when omitted. */
    clipCount?: number;
}

export interface InspectVisuals {
    version: number;
    analysisKey: string;
    durationSec: number;
    sampleRate: number;
    buckets: number;
    /** Per-bucket minimum / maximum of the mono mix, quantised to Int16 (−32767..32767). */
    peakMin: Int16Array;
    peakMax: Int16Array;
    /** Per-bucket RMS of the mono mix, quantised to Int16 (0..32767). */
    rms: Int16Array;
    /** Onset times in seconds, ascending, at most MAX_TRANSIENTS. */
    transients: Float32Array;
    stereo: boolean;
    /** Pearson correlation over the sampled pairs; 1 for mono, 0 when either channel is silent. */
    correlation: number;
    /** 20·log10(side RMS / mid RMS); null for mono or digital silence; clamped to ±120 dB. */
    sideToMidDb: number | null;
    /** Samples at or above 0.999 of full scale, per channel. */
    clipCount: number;
    gonioSize: number;
    /** Row-major GONIOMETER_SIZE × GONIOMETER_SIZE density grid, log-compressed to bytes. */
    gonio: Uint8Array;
}

export interface StereoStats {
    correlation: number;
    sideToMidDb: number | null;
}

const quantizeSigned = (value: number): number => {
    const clamped = value < -1 ? -1 : value > 1 ? 1 : value;
    return Math.round(clamped * 32767);
};

const quantizePositive = (value: number): number => {
    const clamped = value < 0 ? 0 : value > 1 ? 1 : value;
    return Math.round(clamped * 32767);
};

const monoAt = (left: Float32Array, right: Float32Array | null, index: number): number =>
    right ? (left[index] + right[index]) / 2 : left[index];

/** Stereo sample stride only makes sense when a right channel exists. */
const hasStereoChannel = (right: Float32Array | null): right is Float32Array =>
    right !== null && right.length > 0;

/**
 * Pearson correlation and side/mid balance of two channels, sampled every `stride` samples.
 * `outL` / `outR` may differ in length; the shorter length is used.
 */
export const stereoStatsOf = (
    outL: Float32Array,
    outR: Float32Array | null,
    stride: number = 1,
): StereoStats => {
    if (!hasStereoChannel(outR)) return { correlation: 1, sideToMidDb: null };
    const length = Math.min(outL.length, outR.length);
    const step = Math.max(1, Math.floor(stride));
    let sumLL = 0;
    let sumRR = 0;
    let sumLR = 0;
    let sumMid2 = 0;
    let sumSide2 = 0;
    for (let index = 0; index < length; index += step) {
        const l = outL[index];
        const r = outR[index];
        sumLL += l * l;
        sumRR += r * r;
        sumLR += l * r;
        const mid = (l + r) / 2;
        const side = (l - r) / 2;
        sumMid2 += mid * mid;
        sumSide2 += side * side;
    }
    const denominator = Math.sqrt(sumLL * sumRR);
    const correlation = denominator > 0 ? Math.max(-1, Math.min(1, sumLR / denominator)) : 0;
    const midRms = Math.sqrt(sumMid2);
    const sideRms = Math.sqrt(sumSide2);
    let sideToMidDb: number | null;
    if (midRms <= 0 && sideRms <= 0) sideToMidDb = null;
    else if (midRms <= 0) sideToMidDb = 120;
    else if (sideRms <= 0) sideToMidDb = -120;
    else sideToMidDb = Math.max(-120, Math.min(120, 20 * Math.log10(sideRms / midRms)));
    return { correlation, sideToMidDb };
};

/** Goniometer coordinates for a stereo pair: u = (L − R)/√2 (side), v = (L + R)/√2 (mid), clamped. */
export const gonioCoordinates = (left: number, right: number): { u: number; v: number } => {
    const u = (left - right) / SQRT2;
    const v = (left + right) / SQRT2;
    return { u: Math.max(-1, Math.min(1, u)), v: Math.max(-1, Math.min(1, v)) };
};

/** Grid cell for a goniometer point; y grows downward so +mid (L=R) points up. */
export const gonioCell = (u: number, v: number): { x: number; y: number } => {
    const x = Math.max(0, Math.min(GONIOMETER_SIZE - 1, Math.floor(((u + 1) / 2) * GONIOMETER_SIZE)));
    const y = Math.max(0, Math.min(GONIOMETER_SIZE - 1, Math.floor(((1 - v) / 2) * GONIOMETER_SIZE)));
    return { x, y };
};

/** Onset detection over a dB envelope of 20 ms blocks: a rise of ≥6 dB over 100 ms at a local peak. */
export const detectTransients = (left: Float32Array, right: Float32Array | null, sampleRate: number): Float32Array => {
    const length = right ? Math.min(left.length, right.length) : left.length;
    const rate = sampleRate > 0 ? sampleRate : 1;
    const blockSize = Math.max(1, Math.round(TRANSIENT_BLOCK_SECONDS * rate));
    const blockCount = Math.floor(length / blockSize);
    if (blockCount < 2) return new Float32Array(0);
    const envelope = new Float32Array(blockCount);
    for (let block = 0; block < blockCount; block += 1) {
        const start = block * blockSize;
        let sumSq = 0;
        for (let index = start; index < start + blockSize; index += 1) {
            const value = monoAt(left, right, index);
            sumSq += value * value;
        }
        const rms = Math.sqrt(sumSq / blockSize);
        envelope[block] = rms > 0 ? Math.max(SILENCE_DB, 20 * Math.log10(rms)) : SILENCE_DB;
    }
    const riseBlocks = Math.max(1, Math.round(TRANSIENT_RISE_SECONDS / TRANSIENT_BLOCK_SECONDS));
    const candidates: Array<{ time: number; db: number }> = [];
    for (let block = riseBlocks; block < blockCount; block += 1) {
        const previous = envelope[block - 1];
        const next = block + 1 < blockCount ? envelope[block + 1] : Number.NEGATIVE_INFINITY;
        if (!(envelope[block] > previous && envelope[block] >= next)) continue;
        if (envelope[block] - envelope[block - riseBlocks] < TRANSIENT_RISE_DB) continue;
        candidates.push({ time: (block * blockSize) / rate, db: envelope[block] });
    }
    // Merge onsets closer than 120 ms, keeping the stronger one.
    const merged: Array<{ time: number; db: number }> = [];
    for (const candidate of candidates) {
        if (merged.length > 0) {
            const last = merged[merged.length - 1];
            if (candidate.time - last.time < TRANSIENT_MERGE_SECONDS) {
                if (candidate.db > last.db) merged[merged.length - 1] = candidate;
                continue;
            }
        }
        merged.push(candidate);
    }
    // Cap at MAX_TRANSIENTS, keeping the strongest onsets and returning them in time order.
    let chosen = merged;
    if (chosen.length > MAX_TRANSIENTS) {
        chosen = [...chosen].sort((a, b) => b.db - a.db).slice(0, MAX_TRANSIENTS).sort((a, b) => a.time - b.time);
    }
    return Float32Array.from(chosen, entry => entry.time);
};

/** Drops every `step`-th sample of a channel, as a copy (the decode owner's arrays stay untouched). */
export const decimateChannel = (channel: Float32Array, step: number): Float32Array => {
    if (step <= 1) return channel.slice();
    const length = Math.ceil(channel.length / step);
    const output = new Float32Array(length);
    for (let index = 0, source = 0; index < length; index += 1, source += step) output[index] = channel[source];
    return output;
};

/** Copies both channels decimated by `step`; safe to hand to a worker / transfer afterwards. */
export const decimateStereo = (
    left: Float32Array,
    right: Float32Array | null,
    step: number,
): { left: Float32Array; right: Float32Array | null } => ({
    left: decimateChannel(left, step),
    right: right && right.length > 0 ? decimateChannel(right, step) : null,
});

/**
 * The whole computation. `left` / `right` are at `input.sampleRate` (possibly already decimated);
 * the result's `sampleRate` is `input.sourceSampleRate ?? input.sampleRate`.
 */
export const computeInspectVisuals = (input: InspectVisualsInput): InspectVisuals => {
    const { left } = input;
    const right = hasStereoChannel(input.right) ? input.right : null;
    const length = right ? Math.min(left.length, right.length) : left.length;
    const sampleRate = input.sampleRate > 0 ? input.sampleRate : 1;
    const requestedBuckets = Math.floor(input.buckets ?? INSPECT_VISUALS_BUCKETS);
    const buckets = Math.max(1, Math.min(4096, Number.isFinite(requestedBuckets) ? requestedBuckets : INSPECT_VISUALS_BUCKETS));

    const peakMin = new Int16Array(buckets);
    const peakMax = new Int16Array(buckets);
    const rms = new Int16Array(buckets);
    for (let bucket = 0; bucket < buckets; bucket += 1) {
        const start = Math.floor((bucket * length) / buckets);
        const end = Math.floor(((bucket + 1) * length) / buckets);
        if (end <= start) continue;
        let low = 1;
        let high = -1;
        let sumSq = 0;
        for (let index = start; index < end; index += 1) {
            const value = monoAt(left, right, index);
            if (value < low) low = value;
            if (value > high) high = value;
            sumSq += value * value;
        }
        peakMin[bucket] = quantizeSigned(low);
        peakMax[bucket] = quantizeSigned(high);
        rms[bucket] = quantizePositive(Math.sqrt(sumSq / (end - start)));
    }

    let clipCount = 0;
    if (input.clipCount === undefined) {
        for (let index = 0; index < length; index += 1) {
            if (Math.abs(left[index]) >= CLIP_THRESHOLD) clipCount += 1;
            if (right && Math.abs(right[index]) >= CLIP_THRESHOLD) clipCount += 1;
        }
    } else {
        clipCount = Number.isFinite(input.clipCount) ? Math.max(0, Math.round(input.clipCount)) : 0;
    }

    const transients = detectTransients(left, right, sampleRate);

    const stereo = right !== null;
    const stride = Math.max(1, Math.floor(input.stereoStride ?? INSPECT_VISUALS_STEREO_STRIDE));
    const stats: StereoStats = stereo ? stereoStatsOf(left, right, stride) : { correlation: 1, sideToMidDb: null };
    const gonio = new Uint8Array(GONIOMETER_SIZE * GONIOMETER_SIZE);
    if (right) {
        const counts = new Uint32Array(GONIOMETER_SIZE * GONIOMETER_SIZE);
        for (let index = 0; index < length; index += stride) {
            const { u, v } = gonioCoordinates(left[index], right[index]);
            const cell = gonioCell(u, v);
            counts[cell.y * GONIOMETER_SIZE + cell.x] += 1;
        }
        let maxCount = 0;
        for (let index = 0; index < counts.length; index += 1) if (counts[index] > maxCount) maxCount = counts[index];
        if (maxCount > 0) {
            const denominator = Math.log1p(maxCount);
            for (let index = 0; index < counts.length; index += 1) {
                gonio[index] = Math.round((255 * Math.log1p(counts[index])) / denominator);
            }
        }
    }

    return {
        version: INSPECT_VISUALS_VERSION,
        analysisKey: input.analysisKey ?? '',
        durationSec: input.durationSec,
        sampleRate: input.sourceSampleRate ?? sampleRate,
        buckets,
        peakMin,
        peakMax,
        rms,
        transients,
        stereo,
        correlation: stats.correlation,
        sideToMidDb: stats.sideToMidDb,
        clipCount,
        gonioSize: GONIOMETER_SIZE,
        gonio,
    };
};
