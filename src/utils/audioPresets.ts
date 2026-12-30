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
};

const withEffects = (overrides: Partial<AudioEffectSettings>): AudioEffectSettings => ({
    ...DEFAULT_AUDIO_EFFECT_SETTINGS,
    ...overrides,
});

export const AUDIO_SOUND_PRESETS: Record<AudioSoundPresetId, AudioSoundPreset> = {
    flat: {
        gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        effects: withEffects({}),
    },
    lofi: {
        gains: [-4, -2, 0, 2, 3, 2, 0, -3, -7, -10],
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
        effects: withEffects({
            lowpass: 16000,
            width: 1.3,
            space: 0.55,
            punch: 0.15,
        }),
    },
    vocal: {
        gains: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1],
        effects: withEffects({
            highpass: 110,
            width: 0.9,
            space: 0.08,
            punch: 0.35,
        }),
    },
    bass: {
        gains: [6, 5, 3, 1, 0, -1, -1, 0, 1, 2],
        effects: withEffects({
            drive: 0.1,
            width: 1.15,
            punch: 0.45,
        }),
    },
    // Pure EQ curves (neutral effect chain): they mean the same on Web and HiFi.
    // Equal-loudness compensation: lift the extremes where hearing is least sensitive at low levels.
    loudness: {
        gains: [5, 4.5, 3, 1, 0, 0, 0.5, 1.5, 2.5, 3],
        effects: withEffects({}),
    },
    // Harman-style headphone target: bass shelf and a gentle ear-gain presence lift.
    harman: {
        gains: [4, 3.5, 2, 0.5, 0, 0, 0.5, 1.5, 1, 0],
        effects: withEffects({}),
    },
    // Soften sibilance and harshness around the 4–8 kHz band.
    deharsh: {
        gains: [0, 0, 0, 0, 0, -0.5, -1.5, -3, -2.5, -1],
        effects: withEffects({}),
    },
    // Scene presets: pure EQ curves so they sound the same on Web and HiFi.
    gentle: {
        gains: [-1, 0, 0, 1, 1, 0, 0, -1, -2, -2],
        effects: withEffects({}),
    },
    live: {
        gains: [2, 2, 1, 0, 0, 0, 1, 2, 2, 1],
        effects: withEffects({}),
    },
    classical: {
        gains: [0, 0, 0, 0, 0, 0, 1, 1, 1, 0],
        effects: withEffects({}),
    },
    electronic: {
        gains: [3, 4, 2, 0, -1, 0, 1, 2, 2, 1],
        effects: withEffects({}),
    },
};

export const AUDIO_SOUND_PRESET_IDS = Object.keys(AUDIO_SOUND_PRESETS) as AudioSoundPresetId[];

/** Built-ins offered in the UI; `flat` stays in the model as the neutral default and reset value. */
export const AUDIO_UI_SOUND_PRESET_IDS = AUDIO_SOUND_PRESET_IDS.filter(id => id !== 'flat');

export const isAudioSoundPresetId = (value: unknown): value is AudioSoundPresetId => (
    typeof value === 'string' && Object.hasOwn(AUDIO_SOUND_PRESETS, value)
);
