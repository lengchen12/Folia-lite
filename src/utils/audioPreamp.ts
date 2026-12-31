// src/utils/audioPreamp.ts
// Static preamp headroom for the ten-band equalizer, shared by Web Audio and the HiFi lavfi chain.
// The band shapes intentionally mirror audioEqualizer.ts (RW 2026-12-31); a test keeps them in sync.

export const AUDIO_PREAMP_MIN_DB = -24;
export const AUDIO_PREAMP_MAX_DB = 0;
export const AUDIO_PREAMP_STEP_DB = 0.1;
export const AUDIO_PREAMP_HEADROOM_DB = 0.5;

const PREAMP_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
const PREAMP_SAMPLE_RATES = [44100, 48000, 88200, 96000, 176400, 192000] as const;
const PREAMP_POINTS_PER_DECADE = 4096;
const PREAMP_LOWEST_HZ = 5;
const PREAMP_PEAK_Q = 1.4;

type Biquad = { b0: number; b1: number; b2: number; a0: number; a1: number; a2: number };

const bandBiquad = (sampleRate: number, frequency: number, gainDb: number, index: number): Biquad => {
    const w0 = (2 * Math.PI * frequency) / sampleRate;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const a = Math.pow(10, gainDb / 40);

    if (index > 0 && index < PREAMP_BANDS.length - 1) {
        const alpha = sin / (2 * PREAMP_PEAK_Q);
        return {
            b0: 1 + alpha * a,
            b1: -2 * cos,
            b2: 1 - alpha * a,
            a0: 1 + alpha / a,
            a1: -2 * cos,
            a2: 1 - alpha / a,
        };
    }

    // Web Audio's shelves use S = 1 (the RBJ cookbook slope gets sqrt(2)).
    const alpha = (sin / 2) * Math.SQRT2;
    const sqrtA = Math.sqrt(a);
    if (index === 0) {
        return {
            b0: a * ((a + 1) - (a - 1) * cos + 2 * sqrtA * alpha),
            b1: 2 * a * ((a - 1) - (a + 1) * cos),
            b2: a * ((a + 1) - (a - 1) * cos - 2 * sqrtA * alpha),
            a0: (a + 1) + (a - 1) * cos + 2 * sqrtA * alpha,
            a1: -2 * ((a - 1) + (a + 1) * cos),
            a2: (a + 1) + (a - 1) * cos - 2 * sqrtA * alpha,
        };
    }
    return {
        b0: a * ((a + 1) + (a - 1) * cos + 2 * sqrtA * alpha),
        b1: -2 * a * ((a - 1) + (a + 1) * cos),
        b2: a * ((a + 1) + (a - 1) * cos - 2 * sqrtA * alpha),
        a0: (a + 1) - (a - 1) * cos + 2 * sqrtA * alpha,
        a1: 2 * ((a - 1) - (a + 1) * cos),
        a2: (a + 1) - (a - 1) * cos - 2 * sqrtA * alpha,
    };
};

const magnitudeDb = (filters: Biquad[], sampleRate: number, frequency: number): number => {
    const angle = (2 * Math.PI * frequency) / sampleRate;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const cos2 = Math.cos(2 * angle);
    const sin2 = Math.sin(2 * angle);
    let real = 1;
    let imag = 0;

    for (const filter of filters) {
        const numeratorReal = filter.b0 + filter.b1 * cos + filter.b2 * cos2;
        const numeratorImag = -(filter.b1 * sin + filter.b2 * sin2);
        const denominatorReal = filter.a0 + filter.a1 * cos + filter.a2 * cos2;
        const denominatorImag = -(filter.a1 * sin + filter.a2 * sin2);
        const denominatorPower = denominatorReal * denominatorReal + denominatorImag * denominatorImag;
        const responseReal = (numeratorReal * denominatorReal + numeratorImag * denominatorImag) / denominatorPower;
        const responseImag = (numeratorImag * denominatorReal - numeratorReal * denominatorImag) / denominatorPower;
        const nextReal = real * responseReal - imag * responseImag;
        const nextImag = real * responseImag + imag * responseReal;
        real = nextReal;
        imag = nextImag;
    }

    return 20 * Math.log10(Math.hypot(real, imag));
};

const roundTenth = (value: number): number => (
    Number((Math.round(value * 10) / 10).toFixed(1))
);

/** Peak gain (dB) of the ten-band curve across the auto-preamp sample-rate grid, before preamp. */
export const audioEqualizerCurvePeakDb = (gains: readonly number[]): number => {
    let peak = 0;
    for (const sampleRate of PREAMP_SAMPLE_RATES) {
        const filters = PREAMP_BANDS.map((frequency, index) => (
            bandBiquad(sampleRate, frequency, gains[index] ?? 0, index)
        ));
        const highest = sampleRate * 0.49;
        const points = Math.ceil(Math.log10(highest / PREAMP_LOWEST_HZ) * PREAMP_POINTS_PER_DECADE);
        for (let point = 0; point <= points; point += 1) {
            const frequency = PREAMP_LOWEST_HZ * Math.pow(10, point / PREAMP_POINTS_PER_DECADE);
            if (frequency > highest) {
                break;
            }
            const level = magnitudeDb(filters, sampleRate, frequency);
            if (level > peak) {
                peak = level;
            }
        }
    }
    return peak;
};

const AUTO_PREAMP_CACHE_LIMIT = 64;
const autoPreampCache = new Map<string, number>();

/**
 * Preamp needed so the boosted curve peaks 0.5 dB below 0 dBFS, rounded down to 0.1 dB.
 * Bounded to [-24, 0]: flat, cut-only curves and curves that only need more than 24 dB all clamp cleanly.
 * Results are cached by gains so a live drag computes the peak once per band change, not once per consumer.
 */
export const autoAudioPreampDb = (gains: readonly number[]): number => {
    const cacheKey = gains.join(',');
    const cached = autoPreampCache.get(cacheKey);
    if (cached !== undefined) {
        return cached;
    }
    const peak = audioEqualizerCurvePeakDb(gains);
    let needed = 0;
    if (peak > 0) {
        const rounded = -Math.ceil((peak + AUDIO_PREAMP_HEADROOM_DB) * 10 - 1e-9) / 10;
        needed = Math.max(
            AUDIO_PREAMP_MIN_DB,
            Math.min(AUDIO_PREAMP_MAX_DB, Number(rounded.toFixed(1))),
        );
    }
    if (autoPreampCache.size >= AUTO_PREAMP_CACHE_LIMIT) {
        const oldestKey = autoPreampCache.keys().next().value;
        if (oldestKey !== undefined) {
            autoPreampCache.delete(oldestKey);
        }
    }
    autoPreampCache.set(cacheKey, needed);
    return needed;
};

/** Normalizes a manual preamp like stored input: non-finite reads 0, clamps [-24,0], keeps 0.1 dB precision. */
export const normalizeAudioPreampDb = (value: unknown, fallback = 0): number => {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(parsed)) {
        return fallback;
    }
    return roundTenth(Math.max(AUDIO_PREAMP_MIN_DB, Math.min(AUDIO_PREAMP_MAX_DB, parsed)));
};
