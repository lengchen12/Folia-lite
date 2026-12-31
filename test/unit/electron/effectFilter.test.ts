import { createRequire } from 'module';
import { describe, expect, it } from 'vitest';

// 钉住 HiFi 效果链的纯函数：配置校验/归一化、活跃判定、声道门槛与 lavfi 串生成，不启动 mpv。

const require = createRequire(import.meta.url);
const {
    EFFECTS_RANGES,
    validateEffectsConfig,
    normalizeEffectsConfig,
    isEffectsActive,
    buildEffectsAf,
    buildNativeAf,
} = require('../../../electron/hifi/effectFilter.cjs') as {
    EFFECTS_RANGES: Record<string, { min: number; max: number }>;
    validateEffectsConfig: (value: unknown) => Record<string, unknown> | null;
    normalizeEffectsConfig: (value: unknown, previous?: unknown) => Record<string, unknown>;
    isEffectsActive: (effects: unknown, channels?: number) => boolean;
    buildEffectsAf: (effects: unknown, channels?: number) => string;
    buildNativeAf: (equalizer: unknown, effects: unknown, channels?: number, audioGain?: unknown) => string;
};
const {
    validateEqualizerConfig,
    normalizeEqualizerConfig,
    isEqualizerActive,
    buildEqualizerAf,
} = require('../../../electron/hifi/equalizerFilter.cjs') as {
    validateEqualizerConfig: (value: unknown) => Record<string, unknown> | null;
    normalizeEqualizerConfig: (value: unknown, previous?: unknown) => Record<string, unknown>;
    isEqualizerActive: (value: unknown) => boolean;
    buildEqualizerAf: (equalizer: unknown) => string;
};
const {
    validateAudioGainConfig,
    normalizeAudioGainConfig,
    isAudioGainActive,
    buildAudioGainAf,
} = require('../../../electron/hifi/audioGainFilter.cjs') as {
    validateAudioGainConfig: (value: unknown) => { enabled: boolean; gainDb: number } | null;
    normalizeAudioGainConfig: (value: unknown, previous?: unknown) => { enabled: boolean; gainDb: number };
    isAudioGainActive: (value: unknown) => boolean;
    buildAudioGainAf: (value: unknown) => string;
};

const neutral = { enabled: true, highpass: 20, lowpass: 20000, width: 1, punch: 0 };
const valid = { enabled: true, highpass: 80, lowpass: 12000, width: 1.5, punch: 0.5 };

describe('validateEffectsConfig', () => {
    it('accepts every boundary and copies only known fields', () => {
        expect(validateEffectsConfig({
            enabled: true,
            highpass: EFFECTS_RANGES.highpass.min,
            lowpass: EFFECTS_RANGES.lowpass.max,
            width: EFFECTS_RANGES.width.min,
            punch: EFFECTS_RANGES.punch.max,
            extra: 'ignored',
        })).toEqual({
            enabled: true,
            highpass: 20,
            lowpass: 20000,
            width: 0,
            punch: 1,
        });
        expect(validateEffectsConfig({
            enabled: false,
            highpass: EFFECTS_RANGES.highpass.max,
            lowpass: EFFECTS_RANGES.lowpass.min,
            width: EFFECTS_RANGES.width.max,
            punch: EFFECTS_RANGES.punch.min,
        })).toEqual({ enabled: false, highpass: 2000, lowpass: 500, width: 2, punch: 0 });
    });

    it('rejects malformed and out-of-range values', () => {
        expect(validateEffectsConfig(null)).toBeNull();
        expect(validateEffectsConfig([])).toBeNull();
        expect(validateEffectsConfig({ ...neutral, enabled: 'true' })).toBeNull();
        expect(validateEffectsConfig({ ...neutral, highpass: 19.99 })).toBeNull();
        expect(validateEffectsConfig({ ...neutral, lowpass: 20000.01 })).toBeNull();
        expect(validateEffectsConfig({ ...neutral, width: -0.01 })).toBeNull();
        expect(validateEffectsConfig({ ...neutral, punch: 1.01 })).toBeNull();
        expect(validateEffectsConfig({ ...neutral, punch: Number.NaN })).toBeNull();
        expect(validateEffectsConfig({ ...neutral, highpass: Number.POSITIVE_INFINITY })).toBeNull();
        expect(validateEffectsConfig({ ...neutral, width: '1.2' })).toBeNull();
        expect(validateEffectsConfig({ ...neutral, highpass: undefined })).toBeNull();
    });
});

describe('normalizeEffectsConfig', () => {
    it('keeps the previous valid config for missing or invalid input', () => {
        for (const value of [undefined, null, { ...neutral, highpass: 1 }]) {
            const normalized = normalizeEffectsConfig(value, valid);
            expect(normalized).toEqual(valid);
            expect(normalized).not.toBe(valid);
        }
    });

    it('falls back to neutral off when there is no valid previous value', () => {
        const expected = { enabled: false, highpass: 20, lowpass: 20000, width: 1, punch: 0 };
        expect(normalizeEffectsConfig(undefined, null)).toEqual(expected);
        expect(normalizeEffectsConfig({ ...neutral, width: 3 }, { ...neutral, punch: 2 })).toEqual(expected);
    });

    it('ignores invalid previous values when the new value is valid', () => {
        expect(normalizeEffectsConfig(valid, null)).toEqual(valid);
        expect(normalizeEffectsConfig(valid, { ...neutral, punch: 2 })).toEqual(valid);
    });
});

describe('isEffectsActive', () => {
    it('is false when disabled or neutral', () => {
        expect(isEffectsActive({ ...neutral, enabled: false }, 2)).toBe(false);
        expect(isEffectsActive(neutral, 2)).toBe(false);
        expect(isEffectsActive(null, 2)).toBe(false);
    });

    it('honours the active thresholds for highpass, lowpass and punch', () => {
        expect(isEffectsActive({ ...neutral, highpass: 20.001 }, 2)).toBe(true);
        expect(isEffectsActive({ ...neutral, highpass: 20.0004 }, 2)).toBe(false);
        expect(isEffectsActive({ ...neutral, lowpass: 19999.999 }, 2)).toBe(true);
        expect(isEffectsActive({ ...neutral, lowpass: 19999.9996 }, 2)).toBe(false);
        expect(isEffectsActive({ ...neutral, punch: 0.001 }, 2)).toBe(true);
    });

    it('only counts width for stereo sources', () => {
        const widthOnly = { ...neutral, width: 1.4 };
        expect(isEffectsActive(widthOnly, 2)).toBe(true);
        expect(isEffectsActive(widthOnly, 1)).toBe(false);
        expect(isEffectsActive(widthOnly, 6)).toBe(false);
        expect(isEffectsActive(widthOnly, undefined)).toBe(false);
    });
});

describe('buildEffectsAf', () => {
    it('returns an empty string unless there is an active segment', () => {
        expect(buildEffectsAf(neutral, 2)).toBe('');
        expect(buildEffectsAf({ ...valid, enabled: false }, 2)).toBe('');
        expect(buildEffectsAf({ ...neutral, width: 1.5 }, 1)).toBe('');
        expect(buildEffectsAf(null, 2)).toBe('');
    });

    it('skips width for non-stereo but keeps the other effects', () => {
        const mono = buildEffectsAf({ ...valid, highpass: 80, width: 1.5, punch: 0 }, 6);
        expect(mono).toContain('highpass=f=80');
        expect(mono).not.toContain('pan=stereo');
    });

    it('builds width with mid/side pan coefficients only for stereo', () => {
        expect(buildEffectsAf({ ...neutral, width: 1.5 }, 2))
            .toBe('lavfi=[pan=stereo|c0=1.25*c0+-0.25*c1|c1=-0.25*c0+1.25*c1]');
        expect(buildEffectsAf({ ...neutral, width: 0 }, 2))
            .toBe('lavfi=[pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1]');
    });

    it('orders highpass, lowpass, width and punch and keeps the lavfi wrapper valid', () => {
        const af = buildEffectsAf(valid, 2);
        expect(af.startsWith('lavfi=[')).toBe(true);
        expect(af.endsWith(']')).toBe(true);
        expect(af).not.toContain('[]');
        expect(af).toContain('highpass=f=80:t=q:w=1.083926914:precision=f64');
        expect(af).toContain('lowpass=f=12000:t=q:w=1.083926914:precision=f64');
        expect(af).toContain('pan=stereo|c0=1.25*c0+-0.25*c1|c1=-0.25*c0+1.25*c1');
        expect(af).toContain('acompressor=threshold=');
        expect(af).toContain(':ratio=4.5:attack=2:release=145:knee=8:');
        expect(af).toContain(':detection=rms:link=maximum');
        expect(af.indexOf('highpass=')).toBeLessThan(af.indexOf('lowpass='));
        expect(af.indexOf('lowpass=')).toBeLessThan(af.indexOf('pan=stereo'));
        expect(af.indexOf('pan=stereo')).toBeLessThan(af.indexOf('acompressor='));
    });
});

describe('buildNativeAf', () => {
    const eq = { enabled: true, gains: [3, 0, 0, 0, 0, 0, 0, 0, 0, -2] };

    it('returns an empty string when neither chain has an active segment', () => {
        expect(buildNativeAf({ enabled: false, gains: new Array(10).fill(0) }, neutral, 2)).toBe('');
        expect(buildNativeAf(null, null, 2)).toBe('');
    });

    it('merges the equalizer and effects segments into one lavfi filter', () => {
        const eqAf = buildEqualizerAf(eq);
        const effectsAf = buildEffectsAf({ ...neutral, highpass: 80 }, 2);
        expect(buildNativeAf(eq, neutral, 2)).toBe(eqAf);
        expect(buildNativeAf({ enabled: false, gains: new Array(10).fill(0) }, { ...neutral, highpass: 80 }, 2))
            .toBe(effectsAf);
        expect(buildNativeAf(eq, { ...neutral, highpass: 80 }, 2))
            .toBe(`lavfi=[${eqAf.slice(7, -1)},${effectsAf.slice(7, -1)}]`);
    });

    it('puts audio gain first and omits it when off or silent', () => {
        const gain = { enabled: true, gainDb: -6 };
        expect(buildNativeAf(eq, neutral, 2, gain))
            .toBe(`lavfi=[volume=0.501187233627,${buildEqualizerAf(eq).slice(7)}`);
        expect(buildNativeAf(null, neutral, 2, { enabled: true, gainDb: 0 })).toBe('');
        expect(buildNativeAf(null, neutral, 2, { enabled: false, gainDb: -6 })).toBe('');
    });

    it('puts the equalizer preamp before the bands and after audio gain', () => {
        const eqWithPreamp = { ...eq, preampDb: -6 };
        expect(buildEqualizerAf(eqWithPreamp))
            .toBe(`lavfi=[volume=-6dB:precision=double,${buildEqualizerAf(eq).slice(7)}`);
        expect(buildEqualizerAf({ ...eq, preampDb: 0 })).toBe(buildEqualizerAf(eq));
        expect(buildEqualizerAf({ enabled: true, gains: new Array(10).fill(0), preampDb: -3 }))
            .toBe('lavfi=[volume=-3dB:precision=double]');
        expect(buildNativeAf(eqWithPreamp, { ...neutral, highpass: 80 }, 2))
            .toBe(`lavfi=[volume=-6dB:precision=double,${buildEqualizerAf(eq).slice(7, -1)},${buildEffectsAf({ ...neutral, highpass: 80 }, 2).slice(7, -1)}]`);
        expect(buildNativeAf(eqWithPreamp, neutral, 2, { enabled: true, gainDb: -6 }))
            .toBe(`lavfi=[volume=0.501187233627,volume=-6dB:precision=double,${buildEqualizerAf(eq).slice(7)}`);
    });

    it('validates, normalizes and detects a preamp-only equalizer', () => {
        const flat = new Array(10).fill(0);
        expect(validateEqualizerConfig({ enabled: true, gains: flat, preampDb: -3.24 }))
            .toEqual({ enabled: true, gains: flat, preampDb: -3.2 });
        expect(validateEqualizerConfig({ enabled: true, gains: flat, preampDb: -99 }))
            .toEqual({ enabled: true, gains: flat, preampDb: -24 });
        expect(validateEqualizerConfig({ enabled: true, gains: flat }))
            .toEqual({ enabled: true, gains: flat, preampDb: 0 });
        expect(validateEqualizerConfig({ enabled: true, gains: flat, preampDb: Number.NaN })).toBeNull();
        expect(validateEqualizerConfig({ enabled: true, gains: flat, preampDb: Infinity })).toBeNull();
        expect(validateEqualizerConfig({ enabled: true, gains: flat, preampDb: 'loud' })).toBeNull();
        expect(normalizeEqualizerConfig({ enabled: true, gains: flat, preampDb: -3 }))
            .toEqual({ enabled: true, gains: flat, preampDb: -3 });
        expect(normalizeEqualizerConfig({ enabled: true, gains: flat, preampDb: Number.NaN },
            { enabled: true, gains: flat, preampDb: -6 }))
            .toEqual({ enabled: true, gains: flat, preampDb: -6 });
        expect(isEqualizerActive({ enabled: true, gains: flat, preampDb: -3 })).toBe(true);
        expect(isEqualizerActive({ enabled: true, gains: flat, preampDb: -0.05 })).toBe(false);
        expect(isEqualizerActive({ enabled: false, gains: flat, preampDb: -3 })).toBe(false);
    });
});

describe('audio gain filter', () => {
    it('validates range and enabled, copies only known fields', () => {
        expect(validateAudioGainConfig({ enabled: true, gainDb: -60, extra: 1 })).toEqual({ enabled: true, gainDb: -60 });
        expect(validateAudioGainConfig({ enabled: true, gainDb: 24 })).toEqual({ enabled: true, gainDb: 24 });
        for (const bad of [null, {}, { enabled: true, gainDb: -60.01 }, { enabled: true, gainDb: 24.01 }, { enabled: true, gainDb: Number.NaN }, { enabled: 'yes', gainDb: 0 }]) {
            expect(validateAudioGainConfig(bad), JSON.stringify(bad)).toBeNull();
        }
    });

    it('normalizes invalid or missing values to the previous gain, then to neutral off', () => {
        expect(normalizeAudioGainConfig(undefined, { enabled: true, gainDb: -3 })).toEqual({ enabled: true, gainDb: -3 });
        expect(normalizeAudioGainConfig({ enabled: true, gainDb: 999 }, { enabled: true, gainDb: -3 })).toEqual({ enabled: true, gainDb: -3 });
        expect(normalizeAudioGainConfig(null, null)).toEqual({ enabled: false, gainDb: 0 });
    });

    it('builds volume with 12 decimal precision and treats inaudible gains as inactive', () => {
        expect(buildAudioGainAf({ enabled: true, gainDb: 6 })).toBe('volume=1.995262314969');
        expect(buildAudioGainAf({ enabled: true, gainDb: 0 })).toBe('');
        expect(buildAudioGainAf({ enabled: false, gainDb: -6 })).toBe('');
        expect(isAudioGainActive({ enabled: true, gainDb: 0.0004 })).toBe(false);
        expect(isAudioGainActive({ enabled: true, gainDb: 0.001 })).toBe(true);
    });
});
