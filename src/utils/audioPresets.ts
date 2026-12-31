import {type AudioEffectSettings, DEFAULT_AUDIO_EFFECT_SETTINGS} from './audioEffects';

// src/utils/audioPresets.ts
// Defines built-in sound presets: each one carries both an EQ curve and a full effect chain state.

// These six ids are promised to mods through FoliumEqualizerPresetId: in all of Folium 1.x
// `folium.equalizer.setMode` must keep taking them. To retire a preset, point its old id at the closest
// one left in the map of src/mods/runtime/equalizer/hostEqualizer.ts; "the contract's ids stay usable in
// 1.x" in test/unit/mod-system/foliumEqualizer.test.ts holds it there.
export type AudioSoundPresetId = 'flat' | 'lofi' | 'radio' | 'hall' | 'vocal' | 'bass' | 'loudness' | 'harman' | 'deharsh' | 'gentle' | 'live' | 'classical' | 'electronic';

export type AudioSoundPreset = {
    gains: readonly number[];
    effects: AudioEffectSettings;
    /** Auto preamp for this curve, precomputed by the 0.5 dB headroom rule. */
    preampDb: number;
};

const withEffects = (overrides: Partial<AudioEffectSettings>): AudioEffectSettings => ({
    ...DEFAULT_AUDIO_EFFECT_SETTINGS,
    ...overrides,
});

export const AUDIO_SOUND_PRESETS: Record<AudioSoundPresetId, AudioSoundPreset> = {
    flat: {
        gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        effects: withEffects({}),
        preampDb: 0,
    },
    lofi: {
        gains: [-4, -2, 0, 2, 3, 2, 0, -3, -7, -10],
        preampDb: -4.2,
        effects: withEffects({
            highpass: 90,
            lowpass: 6000,
            drive: 0.28,
            crush: 0.45,
            wow: 0.32,
            noise: 0.22,
            width: 0.7,
            space: 0.16,
            punch: 0.4,
        }),
    },
    radio: {
        gains: [-12, -8, -3, 2, 4, 4, 2, -3, -8, -12],
        preampDb: -5.6,
        effects: withEffects({
            highpass: 420,
            lowpass: 3800,
            drive: 0.42,
            crush: 0.3,
            wow: 0.1,
            noise: 0.2,
            width: 0.12,
            punch: 0.6,
        }),
    },
    hall: {
        gains: [1, 1, 0, 0, 0, 0, 1, 1, 1, 0],
        preampDb: -1.9,
        effects: withEffects({
            lowpass: 16000,
            width: 1.3,
            space: 0.55,
            punch: 0.15,
        }),
    },
    vocal: {
        gains: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1],
        preampDb: -6,
        effects: withEffects({
            highpass: 110,
            width: 0.9,
            space: 0.08,
            punch: 0.35,
        }),
    },
    bass: {
        gains: [6, 5, 3, 1, 0, -1, -1, 0, 1, 2],
        preampDb: -6.6,
        effects: withEffects({
            drive: 0.1,
            width: 1.15,
            punch: 0.45,
        }),
    },
    // Pure EQ curves (neutral effect chain): they mean the same on Web and HiFi.
    // ISO 226:2003 60−80 phon difference; the 16 kHz band is extrapolated beyond the standard's 12.5 kHz limit.
    loudness: {
        gains: [12, 7.6, 3.9, 2.4, 0.7, -0.2, -0.5, -0.9, 0.5, 12],
        effects: withEffects({}),
        preampDb: -12.6,
    },
    // Harman-style headphone target: bass shelf and a gentle ear-gain presence lift.
    harman: {
        gains: [8.3, 5.6, 1.1, -0.3, 0, 0, 0, 0, 0, 0],
        effects: withEffects({}),
        preampDb: -8.9,
    },
    // Soften sibilance and harshness around the 4–8 kHz band.
    deharsh: {
        gains: [0, 0, 0, 0, 0, -0.5, -1.5, -3, -2.5, -1],
        effects: withEffects({}),
        preampDb: 0,
    },
    // Scene presets: pure EQ curves so they sound the same on Web and HiFi.
    gentle: {
        gains: [-7.5, -4.8, -0.6, 0.7, 0, 0, 0.1, -0.1, -1.2, 0.9],
        effects: withEffects({}),
        preampDb: -1.4,
    },
    live: {
        gains: [0.2, 0.4, -0.2, -0.6, 0.1, -0.3, 1.9, -1.2, 0.9, 12],
        effects: withEffects({}),
        preampDb: -12.6,
    },
    classical: {
        gains: [-8.3, -5.6, -1.1, 0.3, 0, 0, 0, 0, 0, 0],
        effects: withEffects({}),
        preampDb: 0,
    },
    electronic: {
        gains: [12, 8.4, 1.7, -0.5, 0, 0, 0, 0, 0, 0],
        effects: withEffects({}),
        preampDb: -12.6,
    },
};

export const AUDIO_SOUND_PRESET_IDS = Object.keys(AUDIO_SOUND_PRESETS) as AudioSoundPresetId[];

/** Built-ins offered in the UI; `flat` stays in the model as the neutral default and reset value. */
export const AUDIO_UI_SOUND_PRESET_IDS = AUDIO_SOUND_PRESET_IDS.filter(id => id !== 'flat');

export const isAudioSoundPresetId = (value: unknown): value is AudioSoundPresetId => (
    typeof value === 'string' && Object.hasOwn(AUDIO_SOUND_PRESETS, value)
);
