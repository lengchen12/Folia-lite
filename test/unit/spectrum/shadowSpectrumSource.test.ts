import { describe, expect, it, beforeEach } from 'vitest';
import {
    SHADOW_BAND_COUNT,
    SHADOW_BAR_COUNT,
    SHADOW_FRAME_BYTES,
    clearShadowSpectrum,
    sampleShadowSpectrum,
    setShadowSpectrum,
    shadowSpectrumKey,
    shadowSpectrumLinear,
    shadowSpectrumReady,
} from '../../../src/components/app/playback/bridges/shadowSpectrumSource';
import type { SpectrumFramesHeader } from '../../../src/services/spectrum/spectrumClient';

const header = (frameCount: number, frameRate = 60): SpectrumFramesHeader => ({
    version: 2,
    sampleRate: 44100,
    fftSize: 2048,
    hop: 735,
    bandCount: SHADOW_BAND_COUNT,
    frameRate,
    aggregateCount: 5,
    barCount: SHADOW_BAR_COUNT,
    frameCount,
    durationMs: frameCount * (1000 / frameRate),
});

/** Frame `index` carries a value derived from the index, so interpolation is visible in the output. */
const framesFor = (count: number): Uint8Array => {
    const frames = new Uint8Array(count * SHADOW_FRAME_BYTES);
    for (let frame = 0; frame < count; frame += 1) {
        frames.fill(frame * 10, frame * SHADOW_FRAME_BYTES, (frame + 1) * SHADOW_FRAME_BYTES);
    }
    return frames;
};

describe('shadowSpectrumSource', () => {
    beforeEach(() => {
        clearShadowSpectrum();
    });

    it('keeps nothing when the payload is shorter than the header promises', () => {
        setShadowSpectrum('key', header(4), new Uint8Array(SHADOW_FRAME_BYTES * 3));
        expect(shadowSpectrumReady()).toBe(false);
        expect(shadowSpectrumKey()).toBeNull();
        expect(sampleShadowSpectrum(0)).toBeNull();
    });

    it('returns the exact frame values on a frame boundary, with bands and bars apart', () => {
        setShadowSpectrum('key', header(4), framesFor(4));

        const sample = sampleShadowSpectrum(2 / 60);
        expect(sample).not.toBeNull();
        expect(sample!.bands).toHaveLength(SHADOW_BAND_COUNT);
        expect(sample!.bars).toHaveLength(SHADOW_BAR_COUNT);
        expect(sample!.bands[0]).toBe(20);
        expect(sample!.aggregates[4]).toBe(20);
        expect(sample!.bars[0]).toBe(20);
        expect(sample!.bars[SHADOW_BAR_COUNT - 1]).toBe(20);
    });

    it('interpolates the two neighbouring frames halfway between them', () => {
        setShadowSpectrum('key', header(4), framesFor(4));

        const sample = sampleShadowSpectrum(1.5 / 60);
        // Frame 1 is 10, frame 2 is 20; halfway is 15.
        expect(sample!.bands[0]).toBe(15);
        expect(sample!.bars[0]).toBe(15);
    });

    it('clamps before the first frame and after the last one', () => {
        setShadowSpectrum('key', header(4), framesFor(4));

        expect(sampleShadowSpectrum(-5)!.bands[0]).toBe(0);
        // Last frame is 30; asking for a minute clamps to it instead of reading past the buffer.
        expect(sampleShadowSpectrum(60)!.bands[0]).toBe(30);
    });

    it('honours the frame rate in the header', () => {
        setShadowSpectrum('key', header(4, 30), framesFor(4));

        expect(sampleShadowSpectrum(1 / 30)!.bands[0]).toBe(10);
        expect(sampleShadowSpectrum(2 / 30)!.bands[0]).toBe(20);
    });

    it('returns a 1024-bin array whose ends take the first and last band', () => {
        setShadowSpectrum('key', header(4), framesFor(4));
        // Give the first and last band distinct values so the mapping is visible.
        const frames = framesFor(4);
        for (let frame = 0; frame < 4; frame += 1) {
            const base = frame * SHADOW_FRAME_BYTES;
            frames[base] = 7;
            frames[base + SHADOW_BAND_COUNT - 1] = 200;
        }
        setShadowSpectrum('key', header(4), frames);

        const linear = shadowSpectrumLinear(0);
        expect(linear).toHaveLength(1024);
        expect(linear[0]).toBe(7);
        expect(linear[1023]).toBe(200);
    });

    it('drops the strip when it is cleared', () => {
        setShadowSpectrum('key', header(4), framesFor(4));
        expect(shadowSpectrumReady()).toBe(true);

        clearShadowSpectrum();
        expect(shadowSpectrumReady()).toBe(false);
        expect(sampleShadowSpectrum(1)).toBeNull();
        expect(shadowSpectrumLinear(1).every(value => value === 0)).toBe(true);
    });
});
