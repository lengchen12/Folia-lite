import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
import { chartBandEdges } from '../../../src/utils/spectrumBands';
const analysis = require('../../../electron/spectrum/analysis.cjs');

const SAMPLE_RATE = analysis.SAMPLE_RATE;
const FFT_SIZE = analysis.FFT_SIZE;

function sine(frequency: number, seconds: number, amplitude = 0.8, rate = SAMPLE_RATE) {
    const count = Math.round(rate * seconds);
    const samples = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
        samples[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / rate);
    }
    return samples;
}

function peakBandIndex(frames: Uint8Array, index: number) {
    const { bands } = analysis.frameAt(frames, index);
    let best = 0;
    for (let i = 1; i < bands.length; i += 1) if (bands[i] > bands[best]) best = i;
    return best;
}

// The renderer builds the same band edges (src/utils/spectrumBands.ts) for the Web route; this test
// keeps the two definitions from drifting apart.
describe('spectrum band edges', () => {
    it('match the renderer\'s chartBandEdges()', () => {
        const edges = chartBandEdges();
        expect(edges).toHaveLength(analysis.BANDS.length);
        for (let i = 0; i < edges.length; i += 1) {
            expect(analysis.BANDS[i].fromBin).toBe(edges[i].fromBin);
            expect(analysis.BANDS[i].toBin).toBe(edges[i].toBin);
            expect(analysis.BANDS[i].fromHz).toBeCloseTo(edges[i].fromHz, 6);
            expect(analysis.BANDS[i].toHz).toBeCloseTo(edges[i].toHz, 6);
        }
    });
});

describe('spectrum analysis constants', () => {
    it('matches the Web route: 44.1 kHz, 4096 FFT, 10.77 Hz per bin', () => {
        expect(analysis.SAMPLE_RATE).toBe(44100);
        expect(analysis.FFT_SIZE).toBe(4096);
        expect(analysis.BIN_HZ).toBeCloseTo(10.7666, 2);
        expect(analysis.FRAME_RATE).toBe(60);
        expect(analysis.HOP).toBe(735);
    });

    it('describes 64 bands, the five aggregates and the 72 Monet bars', () => {
        expect(analysis.BAND_COUNT).toBe(64);
        expect(analysis.AGGREGATES.map((entry: { name: string }) => entry.name)).toEqual(['bass', 'lowMid', 'mid', 'vocal', 'treble']);
        expect(analysis.MONET_BAR_COUNT).toBe(72);
        expect(analysis.MIN_RAW_SPECTRUM_BIN).toBe(6);
        expect(analysis.FRAME_BYTES).toBe(64 + 5 + 72);
        expect(analysis.BANDS).toHaveLength(64);
        // The bottom bands are single FFT bins, so the chart's lowest bar is 10.77 Hz wide, not 20 Hz.
        expect(analysis.BANDS[0].fromHz).toBeCloseTo(analysis.BIN_HZ, 6);
        expect(analysis.BANDS[0].toHz).toBeCloseTo(analysis.BIN_HZ * 2, 6);
        expect(analysis.LOW_LINEAR_BANDS).toBe(12);
        expect(analysis.BANDS[63].toHz).toBeCloseTo(16000, 3);
        for (let i = 1; i < analysis.BANDS.length; i += 1) {
            expect(analysis.BANDS[i].fromHz).toBeGreaterThan(analysis.BANDS[i - 1].fromHz);
            expect(analysis.BANDS[i].fromHz).toBeCloseTo(analysis.BANDS[i - 1].toHz, 6);
            // Every band is at least one bin wide, so no two bars are the same measurement.
            expect(analysis.BANDS[i].toBin).toBeGreaterThanOrEqual(analysis.BANDS[i].fromBin);
            expect(analysis.BANDS[i].fromBin).toBeGreaterThanOrEqual(analysis.BANDS[i - 1].fromBin + (i <= analysis.LOW_LINEAR_BANDS ? 1 : 0));
        }
    });

    it('maps dBFS to bytes over the full 0 dBFS range', () => {
        expect(analysis.byteFromMagnitude(0)).toBe(0);
        expect(analysis.byteFromMagnitude(1e-6)).toBe(0);
        expect(analysis.byteFromMagnitude(1)).toBe(255);
        // -30 dBFS is 70% of the way up the range; -65 dBFS is 35% and lands near the middle.
        expect(analysis.byteFromMagnitude(0.0316)).toBeGreaterThanOrEqual(172);
        expect(analysis.byteFromMagnitude(0.0316)).toBeLessThanOrEqual(184);
        expect(analysis.byteFromMagnitude(0.000562)).toBeGreaterThanOrEqual(84);
        expect(analysis.byteFromMagnitude(0.000562)).toBeLessThanOrEqual(98);
    });
});

describe('spectrum frame extraction', () => {
    it('produces one frame per 1/60 s of audio', () => {
        const samples = new Float32Array(SAMPLE_RATE * 2);
        // (88200 - 4096) / 735 + 1 = 115: the strip covers every full window in the
        // file, which is five frames short of the nominal rate over two seconds.
        expect(analysis.frameCountFor(samples.length)).toBe(115);
        expect(analysis.frameCountFor(FFT_SIZE)).toBe(1);
        expect(analysis.frameCountFor(FFT_SIZE - 1)).toBe(0);
    });

    it('puts a 1 kHz tone in the band that contains 1 kHz', () => {
        const analyzed = analysis.analyzeSamples(sine(1000, 0.5));
        const containing = analysis.BANDS.findIndex((band: { fromHz: number; toHz: number }) => band.fromHz <= 1000 && band.toHz > 1000);
        expect(containing).toBeGreaterThan(0);
        // A bin can sit on the edge of two bands, so the peak may land one band either way.
        const peak = peakBandIndex(analyzed.frames, 3);
        expect(Math.abs(peak - containing)).toBeLessThanOrEqual(1);
        expect(analysis.frameAt(analyzed.frames, 3).bands[containing]).toBeGreaterThan(150);
    });

    it('reports low bass for a 60 Hz tone and a quiet spectrum for silence', () => {
        const bass = analysis.analyzeSamples(sine(60, 0.5));
        const frame = analysis.frameAt(bass.frames, 2);
        // The aggregate is the mean over every bin in 20–150 Hz; a 4096-point FFT spreads that
        // range over twice as many bins as the old 2048 did, so a single tone's mean is lower.
        expect(frame.aggregates[0]).toBeGreaterThan(140);
        expect(frame.aggregates[4]).toBeLessThan(40);

        const quiet = analysis.analyzeSamples(new Float32Array(SAMPLE_RATE));
        expect(analysis.frameAt(quiet.frames, 1).aggregates[0]).toBe(0);
        expect(analysis.frameAt(quiet.frames, 1).aggregates[4]).toBe(0);
    });

    it('reports the duration of the analysed samples', () => {
        const analyzed = analysis.analyzeSamples(new Float32Array(SAMPLE_RATE * 3));
        expect(analyzed.durationMs).toBe(3000);
        // The last frame needs a full window, so 3 s gives 175 frames of 1/60 s.
        expect(analyzed.frameCount).toBe(analysis.frameCountFor(SAMPLE_RATE * 3));
        expect(Math.abs(analyzed.frameCount - 180)).toBeLessThanOrEqual(5);
    });
});

describe('frames file', () => {
    it('round-trips header, frame count and payload size', () => {
        const analyzed = analysis.analyzeSamples(sine(440, 1));
        const encoded = analysis.encodeFrames(analyzed);
        expect(encoded.length).toBe(analysis.HEADER_BYTES + analyzed.frameCount * analysis.FRAME_BYTES);

        const parsed = analysis.parseFramesFile(encoded);
        expect(parsed.header.version).toBe(analysis.ALGORITHM_VERSION);
        expect(parsed.header.sampleRate).toBe(SAMPLE_RATE);
        expect(parsed.header.fftSize).toBe(FFT_SIZE);
        expect(parsed.header.hop).toBe(analysis.HOP);
        expect(parsed.header.bandCount).toBe(64);
        expect(parsed.header.aggregateCount).toBe(5);
        expect(parsed.header.barCount).toBe(72);
        expect(parsed.header.frameCount).toBe(analyzed.frameCount);
        expect(parsed.header.durationMs).toBe(1000);
        expect(parsed.frames.length).toBe(analyzed.frameCount * analysis.FRAME_BYTES);
    });

    it('reads bars back and refuses a file built by another algorithm version', () => {
        const analyzed = analysis.analyzeSamples(sine(440, 0.5));
        const encoded = analysis.encodeFrames(analyzed);
        const parsed = analysis.parseFramesFile(encoded);
        const frame = analysis.frameAt(parsed.frames, 5);
        expect(frame.bars.length).toBe(72);
        for (const bar of frame.bars) expect(bar).toBeGreaterThanOrEqual(0);

        const older = Buffer.from(encoded);
        older.writeUInt16LE(4, 4);
        expect(() => analysis.parseFramesFile(older)).toThrow(/algorithm version 4, expected 5/);
    });

    it('rejects files with a bad magic or a truncated payload', () => {
        const analyzed = analysis.analyzeSamples(sine(440, 0.5));
        const encoded = analysis.encodeFrames(analyzed);

        const wrongMagic = Buffer.from(encoded);
        wrongMagic.write('NOPE', 0, 'ascii');
        expect(() => analysis.parseFramesFile(wrongMagic)).toThrow(/unknown magic/);

        expect(() => analysis.parseFramesFile(encoded.subarray(0, encoded.length - 4))).toThrow(/header says/);
        expect(() => analysis.parseFramesFile(Buffer.alloc(4))).toThrow(/too short/);
    });

    it('reads frames back with bands first and aggregates last', () => {
        const analyzed = analysis.analyzeSamples(sine(1000, 1));
        const parsed = analysis.parseFramesFile(analysis.encodeFrames(analyzed));
        const frame = analysis.frameAt(parsed.frames, 10);
        expect(frame.bands.length).toBe(64);
        expect(frame.aggregates.length).toBe(5);
        expect(frame.bars.length).toBe(72);
        // 1 kHz sits in `mid` (400–1200 Hz); the mean over that wide range is lower
        // than the band peak, but it must clearly beat the bass range.
        expect(frame.aggregates[2]).toBeGreaterThan(30);
        expect(frame.aggregates[2]).toBeGreaterThan(frame.aggregates[0]);
    });
});

// The reference implementation: the sampler in
// src/components/visualizer/monet/AudioOverlay.tsx, copied verbatim so a change
// on either side fails this test instead of silently shifting the bars.
function referenceMonetBars(rawSpectrum: Uint8Array) {
    const BAR_COUNT = 72;
    const MIN_RAW_SPECTRUM_BIN = 6;
    const usableBinCount = rawSpectrum.length - MIN_RAW_SPECTRUM_BIN;
    const bars: number[] = [];
    for (let bar = 0; bar < BAR_COUNT; bar += 1) {
        const clampedIndex = bar / (BAR_COUNT - 1);
        const mappedIndex = Math.expm1(clampedIndex * Math.log(usableBinCount + 1));
        const centerIndex = MIN_RAW_SPECTRUM_BIN + mappedIndex;
        const edgeSoftness = 1 - Math.abs(clampedIndex - 0.5) * 2;
        const windowRadius = Math.max(1, Math.round(5 - edgeSoftness * 3));
        const start = Math.max(MIN_RAW_SPECTRUM_BIN, Math.floor(centerIndex - windowRadius));
        const end = Math.min(rawSpectrum.length - 1, Math.ceil(centerIndex + windowRadius));
        let weighted = 0;
        let weights = 0;
        for (let bin = start; bin <= end; bin += 1) {
            const distance = Math.abs(bin - centerIndex);
            const weight = Math.max(0.1, 1 - distance / (windowRadius + 1));
            weighted += rawSpectrum[bin] * weight;
            weights += weight;
        }
        const averaged = weights > 0 ? weighted / weights : 0;
        const noiseFloor = 16 + (1 - clampedIndex) * 12;
        const normalized = Math.max(0, Math.min(1, (averaged - noiseFloor) / (255 - noiseFloor)));
        const power = 1.8 + (1 - clampedIndex) * 0.4;
        const processed = Math.pow(normalized, power);
        const lowFrequencyCompensation = 0.52 + clampedIndex * 0.62;
        const presenceLift = 0.92 + Math.sqrt(clampedIndex) * 0.14;
        bars.push(Math.max(0, Math.min(1, processed * lowFrequencyCompensation * presenceLift)));
    }
    return bars;
}

describe('monet bars', () => {
    it('matches the Monet sampler bar for bar', () => {
    // A deterministic, frequency-shaped spectrum: loud lows, a rising tail.
        const raw = new Uint8Array(2048);
        for (let bin = 0; bin < raw.length; bin += 1) {
            const envelope = 255 / (1 + bin / 60);
            const ripple = 0.5 + 0.5 * Math.sin(bin / 17);
            raw[bin] = Math.round(envelope * ripple);
        }
        const reference = referenceMonetBars(raw);
        const bars = analysis.monetBars(raw);
        expect(bars.length).toBe(72);
        for (let bar = 0; bar < bars.length; bar += 1) {
            expect(Math.abs(bars[bar] - reference[bar] * 255)).toBeLessThanOrEqual(1);
        }
    });

    it('keeps silence silent and a full-scale spectrum high', () => {
        const silent = analysis.monetBars(new Uint8Array(2048));
        expect(Array.from(silent)).toEqual(new Array(72).fill(0));
        const loud = analysis.monetBars(new Uint8Array(2048).fill(255));
        // Low bars carry the 0.52 low-frequency compensation; high bars the presence
        // lift. Full scale is well above mid either way.
        for (const bar of loud) expect(bar).toBeGreaterThan(100);
        expect(loud[71]).toBeGreaterThan(150);
    });
});
