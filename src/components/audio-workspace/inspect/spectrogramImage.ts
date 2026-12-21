import type { SpectrumFramesHeader } from '../../../services/spectrum/spectrumClient';

// src/components/audio-workspace/inspect/spectrogramImage.ts
//
// Pure pixels for the whole-song spectrogram card: frame bytes → RGBA rows, no canvas, no DOM.
// The card builds an offscreen ImageData once per strip / palette / width and then only blits it.
//
// Columns are time: column x covers [x/width, (x+1)/width) of the song and averages every frame
// whose index falls in that span (the strip is 60 fps, so a 1000-px canvas holds ~0.2 frames per
// column on a 3-minute song — most columns read the nearest frame). Rows are the 64 log bands of
// the shadow spectrum, highest frequency on top, matching the axis labels on the card.
//
// Byte values are the analysis.cjs scale (0 = -100 dB, 255 = 0 dB); the LUT maps them to colour.

export const SPECTROGRAM_LUT_SIZE = 256;

export type SpectrogramPalette = 'dark' | 'light';

/** 6 colour stops per palette, low dB → high dB. First stop is the floor, last is the peak. */
export const SPECTROGRAM_PALETTE_STOPS: Record<SpectrogramPalette, readonly string[]> = {
    dark: ['#070b14', '#0d1a2e', '#10243a', '#1f5f6b', '#c9963a', '#fff1c4'],
    light: ['#f2f4f7', '#dbe6ef', '#a9c8dc', '#4f93ac', '#b96a1f', '#5c2c0c'],
};

const hexToRgb = (hex: string): [number, number, number] => {
    const value = Number.parseInt(hex.slice(1), 16);
    return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
};

const buildLut = (palette: SpectrogramPalette): Uint8Array<ArrayBuffer> => {
    const stops = SPECTROGRAM_PALETTE_STOPS[palette].map(hexToRgb);
    const lut = new Uint8Array(new ArrayBuffer(SPECTROGRAM_LUT_SIZE * 4));
    for (let index = 0; index < SPECTROGRAM_LUT_SIZE; index += 1) {
        const position = (index / (SPECTROGRAM_LUT_SIZE - 1)) * (stops.length - 1);
        const lower = Math.min(stops.length - 2, Math.floor(position));
        const fraction = position - lower;
        const a = stops[lower];
        const b = stops[lower + 1];
        lut[index * 4] = Math.round(a[0] + (b[0] - a[0]) * fraction);
        lut[index * 4 + 1] = Math.round(a[1] + (b[1] - a[1]) * fraction);
        lut[index * 4 + 2] = Math.round(a[2] + (b[2] - a[2]) * fraction);
        lut[index * 4 + 3] = 255;
    }
    return lut;
};

const LUTS: Record<SpectrogramPalette, Uint8Array<ArrayBuffer>> = {
    dark: buildLut('dark'),
    light: buildLut('light'),
};

/** RGB (0–255) for a dB byte in the given palette. Exported for the colour legend. */
export function spectrogramRgb(palette: SpectrogramPalette, byte: number): [number, number, number] {
    const lut = LUTS[palette];
    const index = Math.max(0, Math.min(SPECTROGRAM_LUT_SIZE - 1, Math.round(byte))) * 4;
    return [lut[index], lut[index + 1], lut[index + 2]];
}

/** The 256-entry RGBA LUT (row-major r,g,b,a). Tests read this directly. */
export function spectrogramLut(palette: SpectrogramPalette): Uint8Array<ArrayBuffer> {
    return LUTS[palette];
}

/**
 * Average the band bytes of the frames covering `column` of `width` into one RGBA column.
 * Returns the band values indexed low→high (band 0 = 20 Hz).
 */
export function spectrogramColumnBytes(
    header: SpectrumFramesHeader,
    frames: Uint8Array,
    width: number,
    column: number,
): Uint8Array | null {
    const bandCount = header.bandCount;
    const stride = bandCount + header.aggregateCount + header.barCount;
    if (bandCount <= 0 || stride <= 0 || header.frameCount <= 0 || width <= 0 || column < 0 || column >= width) return null;
    if (frames.length < header.frameCount * stride) return null;
    const startTime = (column / width) * header.frameCount;
    const endTime = ((column + 1) / width) * header.frameCount;
    let start = Math.floor(startTime);
    let end = Math.floor(endTime);
    if (end <= start) end = start + 1;
    if (start >= header.frameCount) start = header.frameCount - 1;
    if (end > header.frameCount) end = header.frameCount;
    const count = Math.max(1, end - start);
    const out = new Uint8Array(bandCount);
    for (let band = 0; band < bandCount; band += 1) {
        let sum = 0;
        for (let frame = start; frame < end; frame += 1) sum += frames[frame * stride + band];
        out[band] = Math.round(sum / count);
    }
    return out;
}

/**
 * Whole-strip RGBA image, `width × bandCount`, row 0 = highest band. Returns null when the header
 * and the payload do not agree (a truncated strip must not throw on the card).
 */
export function renderSpectrogramRgba(
    header: SpectrumFramesHeader,
    frames: Uint8Array,
    width: number,
    palette: SpectrogramPalette,
): Uint8ClampedArray<ArrayBuffer> | null {
    const bandCount = header.bandCount;
    const stride = bandCount + header.aggregateCount + header.barCount;
    if (bandCount <= 0 || stride <= 0 || header.frameCount < 1 || width < 1) return null;
    if (frames.length < header.frameCount * stride) return null;
    const lut = LUTS[palette];
    const rgba = new Uint8ClampedArray(new ArrayBuffer(width * bandCount * 4));
    for (let x = 0; x < width; x += 1) {
        const column = spectrogramColumnBytes(header, frames, width, x);
        if (!column) continue;
        for (let band = 0; band < bandCount; band += 1) {
            const row = bandCount - 1 - band;
            const source = Math.max(0, Math.min(SPECTROGRAM_LUT_SIZE - 1, column[band])) * 4;
            const target = (row * width + x) * 4;
            rgba[target] = lut[source];
            rgba[target + 1] = lut[source + 1];
            rgba[target + 2] = lut[source + 2];
            rgba[target + 3] = 255;
        }
    }
    return rgba;
}
