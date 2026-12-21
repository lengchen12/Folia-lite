import { describe, expect, it } from 'vitest';
import {
    computeInspectVisuals,
    decimateChannel,
    decimateStereo,
    detectTransients,
    gonioCell,
    gonioCoordinates,
    GONIOMETER_SIZE,
    INSPECT_VISUALS_BUCKETS,
    MAX_TRANSIENTS,
    stereoStatsOf,
} from '@/services/analysis/inspectVisuals';

// test/unit/analysis/inspectVisuals.test.ts
// C5: the pure half of the waveform / transient / stereo visuals. No DOM and no audio graph: every
// rule the cards show is checked here on plain Float32Arrays.

const filled = (length: number, value: number): Float32Array => new Float32Array(length).fill(value);
const scaled = (length: number, cycles: number): Float32Array =>
    Float32Array.from({ length }, (_, index) => Math.sin((index / length) * Math.PI * 2 * cycles));

describe('computeInspectVisuals', () => {
    it('fills peakMin / peakMax / rms for every bucket', () => {
        // Ten cycles over ten buckets: each 0.1 s bucket holds a full sine period, so every bucket
        // has both positive and negative samples and a non-zero RMS.
        const left = scaled(1000, 10);
        const visuals = computeInspectVisuals({ left, right: null, sampleRate: 1000, durationSec: 1, buckets: 10 });

        expect(visuals.buckets).toBe(10);
        expect(visuals.peakMin).toHaveLength(10);
        expect(visuals.peakMax).toHaveLength(10);
        expect(visuals.rms).toHaveLength(10);
        for (let bucket = 0; bucket < 10; bucket += 1) {
            expect(visuals.peakMax[bucket]).toBeGreaterThan(0);
            expect(visuals.peakMin[bucket]).toBeLessThan(0);
            expect(visuals.rms[bucket]).toBeGreaterThan(0);
        }
    });

    it('defaults to 1024 buckets, a 96-cell goniometer and the version stamp', () => {
        const visuals = computeInspectVisuals({
            left: filled(16, 0.25),
            right: null,
            sampleRate: 16,
            durationSec: 1,
        });
        expect(visuals.buckets).toBe(INSPECT_VISUALS_BUCKETS);
        expect(visuals.peakMin.length).toBe(1024);
        expect(visuals.gonioSize).toBe(GONIOMETER_SIZE);
        expect(visuals.gonio.length).toBe(GONIOMETER_SIZE * GONIOMETER_SIZE);
        expect(visuals.version).toBe(1);
        expect(visuals.durationSec).toBe(1);
        expect(visuals.sampleRate).toBe(16);
    });

    it('reports mono honestly: no phase information and an empty grid', () => {
        const visuals = computeInspectVisuals({
            left: filled(64, 0.25),
            right: null,
            sampleRate: 100,
            durationSec: 0.64,
            buckets: 4,
        });
        expect(visuals.stereo).toBe(false);
        expect(visuals.correlation).toBe(1);
        expect(visuals.sideToMidDb).toBeNull();
        expect(Array.from(visuals.gonio).every(value => value === 0)).toBe(true);
    });

    it('counts clipped samples on both channels', () => {
        const left = Float32Array.of(1, -1, 0.5, 0);
        const right = Float32Array.of(-1, 0.999, 0.5, 0);
        const visuals = computeInspectVisuals({ left, right, sampleRate: 4, durationSec: 1, buckets: 1 });
        expect(visuals.clipCount).toBe(4);
    });

    it('builds the goniometer from the stereo pair', () => {
        const left = filled(8, 0.5);
        const right = filled(8, 0.5);
        const visuals = computeInspectVisuals({ left, right, sampleRate: 8, durationSec: 1, buckets: 1, stereoStride: 1 });
        const cell = gonioCell(gonioCoordinates(0.5, 0.5).u, gonioCoordinates(0.5, 0.5).v);
        expect(visuals.gonio[cell.y * GONIOMETER_SIZE + cell.x]).toBe(255);
        // Only that cell is lit: identical channels are the centre column, not the whole grid.
        const lit = Array.from(visuals.gonio).filter(value => value > 0);
        expect(lit).toHaveLength(1);
    });

    it('uses sourceSampleRate (the decode rate) when provided and keeps sampleRate for the decimated rate', () => {
        const visuals = computeInspectVisuals({
            left: scaled(128, 2),
            right: null,
            sampleRate: 5512.5,
            sourceSampleRate: 22050,
            durationSec: 1,
            buckets: 8,
        });
        expect(visuals.sampleRate).toBe(22050);
    });

    it('caps buckets to a sane range', () => {
        const visuals = computeInspectVisuals({ left: filled(16, 0.1), right: null, sampleRate: 16, durationSec: 1, buckets: 99999 });
        expect(visuals.buckets).toBe(4096);
        expect(visuals.peakMax).toHaveLength(4096);
    });
});

describe('stereoStatsOf', () => {
    it('measures identical channels as fully correlated with no side signal', () => {
        const left = Float32Array.of(0.5, -0.5, 0.25);
        const stats = stereoStatsOf(left, left.slice());
        expect(stats.correlation).toBeCloseTo(1, 6);
        expect(stats.sideToMidDb).toBe(-120);
    });

    it('measures anti-phase channels as -1 with +120 dB side/mid clamp', () => {
        const left = Float32Array.of(0.5, 0.5);
        const right = Float32Array.of(-0.5, -0.5);
        const stats = stereoStatsOf(left, right);
        expect(stats.correlation).toBeCloseTo(-1, 6);
        expect(stats.sideToMidDb).toBe(120);
    });

    it('measures uncorrelated channels: r = 0 and equal mid/side energy', () => {
        const left = Float32Array.of(1, 0);
        const right = Float32Array.of(0, 1);
        const stats = stereoStatsOf(left, right);
        expect(stats.correlation).toBeCloseTo(0, 6);
        expect(stats.sideToMidDb).toBeCloseTo(0, 6);
    });

    it('answers silence with r = 0 and a null side/mid value, and mono with r = 1', () => {
        expect(stereoStatsOf(filled(4, 0), filled(4, 0))).toEqual({ correlation: 0, sideToMidDb: null });
        expect(stereoStatsOf(filled(4, 0.5), null)).toEqual({ correlation: 1, sideToMidDb: null });
    });
});

describe('gonio helpers', () => {
    it('maps mid/side coordinates to the 96-cell grid', () => {
        const diagonal = gonioCoordinates(1, 0);
        expect(diagonal.u).toBeCloseTo(Math.SQRT1_2, 12);
        expect(diagonal.v).toBeCloseTo(Math.SQRT1_2, 12);
        expect(gonioCell(-1, 1)).toEqual({ x: 0, y: 0 });
        expect(gonioCell(1, -1)).toEqual({ x: 95, y: 95 });
        const centre = gonioCell(0, 0);
        expect(centre).toEqual({ x: 48, y: 48 });
    });

    it('clamps out-of-range points into the grid', () => {
        expect(gonioCell(-2, -2)).toEqual({ x: 0, y: 95 });
        expect(gonioCell(2, 2)).toEqual({ x: 95, y: 0 });
    });
});

describe('detectTransients', () => {
    const rate = 1000;
    const block = 20; // 20 ms at 1 kHz

    const blocksToSignal = (levels: number[]): Float32Array => {
        const values = new Float32Array(levels.length * block);
        levels.forEach((amplitude, index) => values.fill(amplitude, index * block, (index + 1) * block));
        return values;
    };

    it('finds an onset where a level rises by at least 6 dB over 100 ms', () => {
        const quiet = 1e-5; // -100 dB
        const signal = blocksToSignal([...Array(5).fill(quiet), ...Array(10).fill(0.5)]);
        const transients = detectTransients(signal, null, rate);
        expect(transients).toHaveLength(1);
        expect(transients[0]).toBeCloseTo(0.1, 5);
    });

    it('keeps only the strongest onsets when there are more than MAX_TRANSIENTS', () => {
        // Every 160 ms: 60 ms very quiet, 20 ms loud, 80 ms medium. The loud block is a local peak
        // and rises 50 dB over the 100 ms before it.
        const quiet = 1e-5;
        const medium = Math.sqrt(1e-5);
        const levels: number[] = [];
        for (let cycle = 0; cycle < 80; cycle += 1) {
            levels.push(quiet, quiet, quiet, 1, medium, medium, medium, medium);
        }
        const transients = detectTransients(blocksToSignal(levels), null, rate);
        expect(transients).toHaveLength(MAX_TRANSIENTS);
        for (let index = 1; index < transients.length; index += 1) {
            expect(transients[index]).toBeGreaterThan(transients[index - 1]);
        }
    });

    it('returns nothing for a flat signal or a single block', () => {
        expect(detectTransients(filled(block, 0.5), null, rate)).toHaveLength(0);
        expect(detectTransients(Float32Array.of(0.5), null, rate)).toHaveLength(0);
    });
});

describe('clipCount', () => {
    it('uses a caller-measured count instead of counting the decimated input', () => {
        const left = Float32Array.of(1, -1, 1, -1, 0, 0, 0, 0);
        const counted = computeInspectVisuals({ left, right: null, sampleRate: 8, durationSec: 1, buckets: 2 });
        expect(counted.clipCount).toBe(4);
        const supplied = computeInspectVisuals({ left, right: null, sampleRate: 8, durationSec: 1, buckets: 2, clipCount: 16 });
        expect(supplied.clipCount).toBe(16);
        const zero = computeInspectVisuals({ left, right: null, sampleRate: 8, durationSec: 1, buckets: 2, clipCount: 0 });
        expect(zero.clipCount).toBe(0);
    });
});

describe('decimation', () => {
    it('keeps every step-th sample and returns a copy for step 1', () => {
        const input = Float32Array.of(0, 1, 2, 3, 4, 5, 6, 7, 8);
        expect(Array.from(decimateChannel(input, 2))).toEqual([0, 2, 4, 6, 8]);
        const copy = decimateChannel(input, 1);
        expect(Array.from(copy)).toEqual(Array.from(input));
        expect(copy).not.toBe(input);
    });

    it('decimates both channels and leaves a mono source mono', () => {
        const left = Float32Array.of(0, 1, 2, 3);
        const right = Float32Array.of(10, 11, 12, 13);
        const stereo = decimateStereo(left, right, 2);
        expect(Array.from(stereo.left)).toEqual([0, 2]);
        expect(Array.from(stereo.right!)).toEqual([10, 12]);
        const mono = decimateStereo(left, null, 2);
        expect(mono.right).toBeNull();
        expect(mono.left).toHaveLength(2);
    });
});
