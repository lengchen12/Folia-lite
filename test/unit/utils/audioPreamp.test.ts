import { describe, expect, it } from 'vitest';
import {
    AUDIO_PREAMP_MAX_DB,
    AUDIO_PREAMP_MIN_DB,
    autoAudioPreampDb,
    audioEqualizerCurvePeakDb,
    normalizeAudioPreampDb,
} from '@/utils/audioPreamp';
import { AUDIO_SOUND_PRESETS, AUDIO_SOUND_PRESET_IDS } from '@/utils/audioPresets';
import { AUDIO_EQUALIZER_BANDS, audioEqualizerBandShape } from '@/utils/audioEqualizer';

// test/unit/utils/audioPreamp.test.ts
// Locks the static preamp formula and the authoritative scene-preset table from
// docs/plans/equalizer-preamp-presets.md §3.2 / §4.1.

const EXPECTED_PREAMP: Record<string, number> = {
    flat: 0,
    lofi: -4.2,
    radio: -5.6,
    hall: -1.9,
    vocal: -6,
    bass: -6.6,
    loudness: -12.6,
    harman: -8.9,
    deharsh: 0,
    gentle: -1.4,
    live: -12.6,
    classical: 0,
    electronic: -12.6,
};

const EXPECTED_PEAK: Record<string, number> = {
    flat: 0,
    lofi: 3.69,
    radio: 5,
    hall: 1.37,
    vocal: 5.42,
    bass: 6.02,
    loudness: 12.02,
    harman: 8.32,
    deharsh: 0,
    gentle: 0.9,
    live: 12,
    classical: 0,
    electronic: 12.03,
};

describe('static equalizer preamp', () => {
    it('uses the documented bounds', () => {
        expect(AUDIO_PREAMP_MIN_DB).toBe(-24);
        expect(AUDIO_PREAMP_MAX_DB).toBe(0);
    });

    it('keeps the preamp bands and shapes identical to the ten-band equalizer', () => {
        expect(AUDIO_EQUALIZER_BANDS.map(band => band.frequency)).toEqual([
            31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
        ]);
        expect(AUDIO_EQUALIZER_BANDS.map((_, index) => audioEqualizerBandShape(index))).toEqual([
            'lowshelf',
            'peaking', 'peaking', 'peaking', 'peaking', 'peaking', 'peaking', 'peaking', 'peaking',
            'highshelf',
        ]);
    });

    it('matches every built-in preset literal and its documented peak', () => {
        expect([...AUDIO_SOUND_PRESET_IDS].sort()).toEqual(Object.keys(EXPECTED_PREAMP).sort());
        for (const presetId of AUDIO_SOUND_PRESET_IDS) {
            const preset = AUDIO_SOUND_PRESETS[presetId];
            expect(autoAudioPreampDb(preset.gains), presetId).toBe(EXPECTED_PREAMP[presetId]);
            expect(preset.preampDb, presetId).toBe(EXPECTED_PREAMP[presetId]);
            const peak = audioEqualizerCurvePeakDb(preset.gains);
            if (EXPECTED_PEAK[presetId] === 0) {
                expect(peak, presetId).toBeLessThanOrEqual(0);
            } else {
                expect(peak, presetId).toBeCloseTo(EXPECTED_PEAK[presetId], 1);
            }
        }
    });

    it('pins the all-boost self-check value', () => {
        const gains = Array(10).fill(12);
        expect(audioEqualizerCurvePeakDb(gains)).toBeCloseTo(18.49, 1);
        expect(autoAudioPreampDb(gains)).toBe(-19);
    });

    it('leaves flat and cut-only curves at zero', () => {
        expect(autoAudioPreampDb(Array(10).fill(0))).toBe(0);
        expect(autoAudioPreampDb([-3, -2, -1, 0, 0, 0, 0, 0, 0, -2])).toBe(0);
        expect(autoAudioPreampDb([0, 0, 0, 0, 0, 0, 0, 0, 0, 6])).toBeLessThan(0);
    });

    it('always returns a finite tenth-of-a-dB value in range', () => {
        const cases: number[][] = [
            Array(10).fill(-12),
            Array(10).fill(12),
            [12, -12, 12, -12, 12, -12, 12, -12, 12, -12],
            [12, 0, 0, 0, 0, 0, 0, 0, 0, 12],
            [12, 11.8, 11.6, 11.4, 11.2, 11, 10.8, 10.6, 10.4, 10.2],
        ];
        let seed = 0x1234567;
        const random = () => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 0x100000000;
        };
        for (let run = 0; run < 80; run += 1) {
            cases.push(Array.from({ length: 10 }, () => Math.round((random() * 24 - 12) * 10) / 10));
        }
        for (const gains of cases) {
            const value = autoAudioPreampDb(gains);
            expect(Number.isFinite(value), JSON.stringify(gains)).toBe(true);
            expect(value, JSON.stringify(gains)).toBeGreaterThanOrEqual(AUDIO_PREAMP_MIN_DB);
            expect(value, JSON.stringify(gains)).toBeLessThanOrEqual(AUDIO_PREAMP_MAX_DB);
            expect(Math.abs(value * 10 - Math.round(value * 10)), JSON.stringify(gains)).toBeLessThan(1e-6);
        }
    });

    it('normalizes manual input like stored data', () => {
        expect(normalizeAudioPreampDb(-3.24)).toBe(-3.2);
        expect(normalizeAudioPreampDb(-3.26)).toBe(-3.3);
        expect(normalizeAudioPreampDb(-40)).toBe(-24);
        expect(normalizeAudioPreampDb(6)).toBe(0);
        expect(normalizeAudioPreampDb(Number.NaN, -7)).toBe(-7);
        expect(normalizeAudioPreampDb('x', -7)).toBe(-7);
        expect(normalizeAudioPreampDb(-0)).toBe(0);
    });
});
