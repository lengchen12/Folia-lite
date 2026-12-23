// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => { values.set(key, String(value)); },
            removeItem: (key: string) => { values.delete(key); },
            clear: () => values.clear(),
            key: (index: number) => [...values.keys()][index] ?? null,
            get length() { return values.size; },
        },
    });
});
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { collectVisualizerTunings } from '@/components/visualizer/tuningRegistry';
import { RANDOM_BACKGROUND_MODES_STORAGE_KEY } from '@/stores/visualizerSettingsPersistence';
import { applyImportedConfig, type ConfigThemeControls } from '@/components/modal/settings/pages/storage/visualConfigTransfer';

// test/unit/visualizer/randomBackgroundMode.test.ts
// A manual background choice must win over the per-song random background, without clearing the pool or tunings.
const state = () => useVisualizerSettingsStore.getState();
const controls: ConfigThemeControls = {
    bgMode: 'default',
    isCustomThemePreferred: false,
    songThemeAutoSwitchEnabled: false,
    songThemeAutoGenerateEnabled: false,
    onSaveCustomTheme: () => {},
    onApplyCustomTheme: () => {},
    onToggleSongThemeAutoSwitch: () => {},
    onToggleSongThemeAutoGenerate: () => {},
    onChangeThemeGenerationSource: () => {},
};

describe('per-song random backgrounds', () => {
    beforeEach(() => {
        localStorage.clear();
        useVisualizerSettingsStore.setState(useVisualizerSettingsStore.getInitialState(), true);
    });

    it('manual selection exits random and leaves the pool and tunings intact', () => {
        state().handleSetClassicTuning({ wordSpacing: 1.3, enableWordRotation: false });
        const tunings = collectVisualizerTunings(state() as unknown as Record<string, unknown>);
        state().handleSetRandomBackgroundModes(['latent', 'monet']);
        state().handleToggleRandomBackgroundModePerSong(true, { notify: false });

        state().handleSetVisualizerBackgroundMode('nomand');

        expect(state().visualizerBackgroundMode).toBe('nomand');
        expect(state().randomBackgroundModePerSong).toBe(false);
        expect(localStorage.getItem('visualizer_background_mode')).toBe('nomand');
        expect(localStorage.getItem('random_background_mode_per_song')).toBe('false');
        expect(state().randomBackgroundModes).toEqual(['latent', 'monet']);
        expect(JSON.parse(localStorage.getItem(RANDOM_BACKGROUND_MODES_STORAGE_KEY) ?? 'null')).toEqual(['latent', 'monet']);
        expect(collectVisualizerTunings(state() as unknown as Record<string, unknown>)).toEqual(tunings);
    });

    it('preserveRandom keeps random on for config imports', () => {
        state().handleSetRandomBackgroundModes(['latent', 'monet']);
        state().handleToggleRandomBackgroundModePerSong(true, { notify: false });

        applyImportedConfig({ visualizerBackgroundMode: 'nomand' }, ['visualizerBackgroundMode'], controls);

        expect(state().visualizerBackgroundMode).toBe('nomand');
        expect(state().randomBackgroundModePerSong).toBe(true);
        expect(localStorage.getItem('random_background_mode_per_song')).toBe('true');
    });

    it('reset exits random and clears the stored background', () => {
        state().handleSetRandomBackgroundModes(['latent']);
        state().handleToggleRandomBackgroundModePerSong(true, { notify: false });

        state().handleResetVisualizerBackgroundMode();

        expect(state().visualizerBackgroundMode).toBeNull();
        expect(state().randomBackgroundModePerSong).toBe(false);
        expect(localStorage.getItem('visualizer_background_mode')).toBeNull();
        expect(localStorage.getItem('random_background_mode_per_song')).toBe('false');
        expect(state().randomBackgroundModes).toEqual(['latent']);
    });
});
