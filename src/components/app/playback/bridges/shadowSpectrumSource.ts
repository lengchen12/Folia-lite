import type { SpectrumFramesHeader } from '../../../../services/spectrum/spectrumClient';

// src/components/app/playback/bridges/shadowSpectrumSource.ts
//
// The renderer's half of the HiFi shadow spectrum: one song's strip, held in a module-level ref and
// sampled at the playhead.
//
// Why a module and not a store: the sampler is called from inside the visualizer's rAF loop sixty
// times a second. A store write per frame would re-render the tree (see AI-CODE-CONTRACT.md
// guardrails); a plain ref costs one property read and one interpolation.
//
// Why it does not own the fetch: useShadowSpectrumSync does that on the song's change, and hands the
// bytes here. This file stays pure enough to unit-test without Electron.

/** 64 log bands, then the five aggregates, then Monet's 72 bars. Must match electron/spectrum/analysis.cjs. */
export const SHADOW_BAND_COUNT = 64;
export const SHADOW_AGGREGATE_COUNT = 5;
export const SHADOW_BAR_COUNT = 72;
export const SHADOW_FRAME_BYTES = SHADOW_BAND_COUNT + SHADOW_AGGREGATE_COUNT + SHADOW_BAR_COUNT;

/** The Web route's analyser: 2048-point FFT at 44.1 kHz => 21.5 Hz per bin. */
const WEB_BIN_HZ = 44100 / 2048;
const WEB_BIN_COUNT = 1024;
const BAND_MIN_HZ = 20;
const BAND_MAX_HZ = 16000;
const LOG_BAND_SPAN = Math.log(BAND_MAX_HZ / BAND_MIN_HZ);

export type ShadowSpectrumSample = {
    bands: Uint8Array<ArrayBuffer>;
    aggregates: Uint8Array<ArrayBuffer>;
    bars: Uint8Array<ArrayBuffer>;
};

type ShadowSpectrumState = {
    key: string | null;
    header: SpectrumFramesHeader | null;
    frames: Uint8Array | null;
};

let state: ShadowSpectrumState = { key: null, header: null, frames: null };

/** Install a strip. `frames` is the payload without the 26-byte header (as spectrum-load returns it). */
export function setShadowSpectrum(key: string, header: SpectrumFramesHeader, frames: Uint8Array): void {
    if (frames.length < header.frameCount * SHADOW_FRAME_BYTES) {
        state = { key: null, header: null, frames: null };
        return;
    }
    state = { key, header, frames };
}

export function clearShadowSpectrum(): void {
    state = { key: null, header: null, frames: null };
}

export function shadowSpectrumKey(): string | null {
    return state.key;
}

export function shadowSpectrumReady(): boolean {
    return state.frames !== null && state.header !== null && state.header.frameCount > 0;
}

const frameOffset = (header: SpectrumFramesHeader, index: number): number => index * (header.bandCount + header.aggregateCount + header.barCount);

/**
 * Sample the strip at `seconds`. Two neighbouring frames are interpolated the way a resampler would:
 * the playhead almost never lands on a frame boundary, and stepping instead of interpolating makes
 * the bars twitch at 60 Hz.
 */
export function sampleShadowSpectrum(seconds: number): ShadowSpectrumSample | null {
    if (!state.frames || !state.header) return null;
    const { header, frames } = state;
    const perFrame = header.bandCount + header.aggregateCount + header.barCount;
    if (perFrame !== SHADOW_FRAME_BYTES && perFrame <= 0) return null;
    const position = Math.max(0, seconds) * header.frameRate;
    const index = Math.min(header.frameCount - 1, Math.floor(position));
    const next = Math.min(header.frameCount - 1, index + 1);
    const fraction = Math.min(1, Math.max(0, position - index));
    const from = frameOffset(header, index);
    const to = frameOffset(header, next);
    const bands = new Uint8Array(header.bandCount);
    const aggregates = new Uint8Array(header.aggregateCount);
    const bars = new Uint8Array(header.barCount);
    for (let i = 0; i < bands.length; i += 1) {
        bands[i] = Math.round(frames[from + i] + (frames[to + i] - frames[from + i]) * fraction);
    }
    for (let i = 0; i < aggregates.length; i += 1) {
        const offset = header.bandCount + i;
        aggregates[i] = Math.round(frames[from + offset] + (frames[to + offset] - frames[from + offset]) * fraction);
    }
    for (let i = 0; i < bars.length; i += 1) {
        const offset = header.bandCount + header.aggregateCount + i;
        bars[i] = Math.round(frames[from + offset] + (frames[to + offset] - frames[from + offset]) * fraction);
    }
    return { bands, aggregates, bars };
}

/**
 * A 1024-bin array that looks like the Web route's analyser output, for the consumers that sample
 * bins linearly (the audio workspace's inspect view). The cached 64 bands are log-spaced, so each
 * linear bin takes the band whose range contains it; that keeps the picture continuous.
 */
export function shadowSpectrumLinear(seconds: number): Uint8Array<ArrayBuffer> {
    const sample = sampleShadowSpectrum(seconds);
    const linear = new Uint8Array(WEB_BIN_COUNT);
    if (!sample) return linear;
    for (let bin = 0; bin < WEB_BIN_COUNT; bin += 1) {
        const hz = bin * WEB_BIN_HZ;
        if (hz < BAND_MIN_HZ) {
            linear[bin] = sample.bands[0];
            continue;
        }
        const position = Math.log(hz / BAND_MIN_HZ) / LOG_BAND_SPAN;
        const band = Math.min(sample.bands.length - 1, Math.max(0, Math.floor(position * sample.bands.length)));
        linear[bin] = sample.bands[band];
    }
    return linear;
}
