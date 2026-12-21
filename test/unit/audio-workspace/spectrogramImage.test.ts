import { describe, expect, it } from 'vitest';
import {
    renderSpectrogramRgba,
    spectrogramColumnBytes,
    spectrogramLut,
    spectrogramRgb,
    SPECTROGRAM_LUT_SIZE,
    SPECTROGRAM_PALETTE_STOPS,
} from '@/components/audio-workspace/inspect/spectrogramImage';
import type { SpectrumFramesHeader } from '@/services/spectrum/spectrumClient';

// test/unit/audio-workspace/spectrogramImage.test.ts
// C3 pure pixels: LUT stops, frame averaging per column, band row order, truncated strip safety.

const header = (frameCount: number, bandCount: number = 4): SpectrumFramesHeader => ({
    version: 5,
    sampleRate: 44100,
    fftSize: 4096,
    hop: 735,
    bandCount,
    frameRate: 60,
    aggregateCount: 1,
    barCount: 2,
    frameCount,
    durationMs: frameCount * (1000 / 60),
});

const strip = (frameCount: number, bands: number[]): Uint8Array => {
    const stride = bands.length + 1 + 2;
    const frames = new Uint8Array(frameCount * stride);
    for (let frame = 0; frame < frameCount; frame += 1) {
        for (let band = 0; band < bands.length; band += 1) frames[frame * stride + band] = bands[band] + frame * 10;
    }
    return frames;
};

describe('spectrogramImage LUT', () => {
    it('has 256 opaque entries and hits every palette stop exactly', () => {
        const dark = spectrogramLut('dark');
        const light = spectrogramLut('light');
        expect(SPECTROGRAM_LUT_SIZE).toBe(256);
        expect(dark.length).toBe(256 * 4);
        expect(light.length).toBe(256 * 4);
        const positions = [0, 51, 102, 153, 204, 255];
        SPECTROGRAM_PALETTE_STOPS.dark.forEach((hex, index) => {
            const value = Number.parseInt(hex.slice(1), 16);
            const at = positions[index] * 4;
            expect([dark[at], dark[at + 1], dark[at + 2], dark[at + 3]]).toEqual([(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff, 255]);
        });
        expect(spectrogramRgb('light', 255)).toEqual([0x5c, 0x2c, 0x0c]);
        expect(spectrogramRgb('light', 0)).toEqual([0xf2, 0xf4, 0xf7]);
        // Repeated calls return the same palette, out-of-range values clamp.
        expect(spectrogramRgb('dark', -10)).toEqual(spectrogramRgb('dark', 0));
        expect(spectrogramRgb('dark', 999)).toEqual(spectrogramRgb('dark', 255));
    });
});

describe('spectrogramImage columns', () => {
    it('averages the frames under a column and maps edge columns into range', () => {
        const h = header(4);
        const frames = strip(4, [10, 20, 30, 40]);
        // Two columns over four frames: each averages two adjacent frames.
        expect(Array.from(spectrogramColumnBytes(h, frames, 2, 0) ?? [])).toEqual([15, 25, 35, 45]);
        expect(Array.from(spectrogramColumnBytes(h, frames, 2, 1) ?? [])).toEqual([35, 45, 55, 65]);
        // More columns than frames: every column reads a real frame, none reads out of bounds.
        const wide = spectrogramColumnBytes(h, frames, 10, 9);
        expect(Array.from(wide ?? [])).toEqual([40, 50, 60, 70]);
        expect(spectrogramColumnBytes(h, frames, 2, 2)).toBeNull();
        expect(spectrogramColumnBytes(h, frames, 0, 0)).toBeNull();
    });

    it('rejects a truncated strip, empty frames and mismatched band counts', () => {
        expect(spectrogramColumnBytes(header(4), strip(4, [1, 2, 3, 4]).subarray(0, 3), 2, 0)).toBeNull();
        expect(spectrogramColumnBytes(header(0), new Uint8Array(0), 2, 0)).toBeNull();
        expect(spectrogramColumnBytes(header(4, 0), new Uint8Array(4 * 3), 2, 0)).toBeNull();
    });
});

describe('spectrogramImage render', () => {
    it('draws top row = highest band and one RGBA row per band per column', () => {
        const h = header(2);
        const frames = strip(2, [10, 20, 30, 40]);
        const rgba = renderSpectrogramRgba(h, frames, 3, 'dark');
        expect(rgba).not.toBeNull();
        if (!rgba) return;
        expect(rgba.length).toBe(3 * 4 * 4);
        const lut = spectrogramLut('dark');
        // Column 0 = frames 0..1 → bands [15, 25, 35, 45]; row 0 is band 3 (45), row 3 is band 0 (15).
        for (let row = 0; row < 4; row += 1) {
            const band = 3 - row;
            const expected = Math.round((10 + band * 10 + 10 + band * 10) / 2);
            const source = expected * 4;
            const target = (row * 3 + 0) * 4;
            expect(Array.from(rgba.slice(target, target + 4))).toEqual([lut[source], lut[source + 1], lut[source + 2], 255]);
        }
    });

    it('returns null for a truncated strip and never throws on size 0', () => {
        expect(renderSpectrogramRgba(header(2), new Uint8Array(5), 4, 'dark')).toBeNull();
        expect(renderSpectrogramRgba(header(0), new Uint8Array(0), 4, 'dark')).toBeNull();
        expect(renderSpectrogramRgba(header(2), strip(2, [1, 2, 3, 4]), 0, 'dark')).toBeNull();
    });
});
