// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Stores read localStorage at import time; see foliumUiRegistries.test.ts.
const storage = vi.hoisted(() => {
    const items = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
            getItem: (key: string) => items.get(key) ?? null,
            setItem: (key: string, value: string) => { items.set(key, String(value)); },
            removeItem: (key: string) => { items.delete(key); },
            clear: () => items.clear(),
            key: (index: number) => Array.from(items.keys())[index] ?? null,
            get length() { return items.size; },
        },
    });
    return items;
});

vi.mock('@/components/shared/Sheet', () => ({
    default: ({ headerActions, children }: { headerActions?: React.ReactNode; children?: React.ReactNode }) => (
        React.createElement('div', null, headerActions, children)
    ),
}));

// The device probe needs WebGPU + the app preload; the section's own logic is what these tests draw.
vi.mock('@/services/stemMixer/stemMixerAvailability', () => ({
    stemMixerBlock: (args: { automix: boolean; hifi: boolean; external: boolean }) => (
        args.hifi ? 'hifi' : args.external ? 'external' : args.automix ? 'automix' : null
    ),
    stemMixerVocalBlock: (args: { external: boolean }) => (args.external ? 'external' : null),
}));

// EffectsPanel's glass and its other panels are not what these tests assert.
vi.mock('@/components/glass/useGlassSurface', () => ({
    useGlassSurface: () => ({ on: false, style: {}, defs: null }),
}));
vi.mock('@/components/panelTab/controls/AppearanceSection', () => ({ default: () => null }));
vi.mock('@/components/panelTab/controls/ThemeNameRow', () => ({ default: () => null }));
vi.mock('@/components/panelTab/controls/ThemeSourceRow', () => ({ default: () => null }));
vi.mock('@/components/panelTab/controls/SoundTiles', () => ({ default: () => null }));
vi.mock('@/components/panelTab/shell/panelTheme', () => ({ panelTokens: () => ({}) }));
vi.mock('@/components/floating-base/useFloatingPanelHost', () => ({ useFloatingPanelHost: () => undefined }));
vi.mock('@/hooks/usePlayerBottomBarBottomPx', () => ({ usePlayerBottomBarBottomPx: () => 0 }));
vi.mock('@/components/modal/settings/kit/motion', async (importOriginal) => {
    const actual = (await importOriginal()) as Record<string, unknown>;
    return { ...actual, useKitReducedMotion: () => false };
});
vi.mock('@/components/visualizer/SmartBeatSettingsCard', async () => {
    const RealReact = await import('react');
    return { default: () => RealReact.createElement('div', { 'data-smart-beat-card': '' }) };
});
vi.mock('@/components/panelTab/AudioEqualizerDialog', async () => {
    const RealReact = await import('react');
    return { default: () => RealReact.createElement('div', { 'data-audio-equalizer-dialog': '' }) };
});

import i18n from '@/i18n/config';
import EffectsPanel from '@/components/effects-panel/EffectsPanel';
import InspectSection from '@/components/audio-workspace/sections/InspectSection';
import ListeningSection from '@/components/audio-workspace/sections/ListeningSection';
import OutputSection from '@/components/audio-workspace/sections/OutputSection';
import RemixSection from '@/components/audio-workspace/sections/RemixSection';
import StemMixerSection from '@/components/panelTab/equalizer/StemMixerSection';
import { useAudioSettingsStore } from '@/stores/useAudioSettingsStore';
import { useAudioWorkspaceStore } from '@/stores/useAudioWorkspaceStore';
import { useAutomixSettingsStore } from '@/stores/useAutomixSettingsStore';
import { useEffectsPanelStore } from '@/stores/useEffectsPanelStore';
import { useHifiSettingsStore } from '@/stores/useHifiSettingsStore';
import { useHifiTrackStore } from '@/services/hifi/hifiTrackStore';
import { useLyricSegmentationStore } from '@/stores/useLyricSegmentationStore';
import { setPlaybackRoute, usePlaybackStore } from '@/stores/usePlaybackStore';
import { useStemExportStore } from '@/stores/useStemExportStore';
import { useStemMixerStore } from '@/stores/useStemMixerStore';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { VISUALIZER_SETTINGS_SECTIONS } from '@/stores/useSettingsModalStore';

// test/unit/audio-workspace/audioWorkspaceSections.test.ts
// m16273: the audio-workbench sections now follow the settings kit's shared state instead of keeping
// their own copies. HiFi keeps the equalizer visible but locked and offers the way back to Web; the
// remix section is only the stem mixer; export is enabled whenever Web forces stems on; the output
// section is the settings output group itself; smart beat lives in the Lyric visualization panel.

const initialAudio = useAudioSettingsStore.getState();
const initialHifi = useHifiSettingsStore.getState();
const initialAutomix = useAutomixSettingsStore.getState();
const initialStemMixer = useStemMixerStore.getState();
const initialStemExport = useStemExportStore.getState();
const initialVisualizer = useVisualizerSettingsStore.getState();

const SONG = { id: 42, name: 'Song', durationMs: 120000 };

describe('the audio-workbench sections', () => {
    let root: Root;
    let place: HTMLElement;
    const draw = (element: React.ReactElement) => {
        act(() => root.render(element));
    };
    const press = (element: Element) => act(() => {
        element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const buttonNamed = (text: string): HTMLButtonElement => {
        const found = Array.from(place.querySelectorAll('button')).find((button) => button.textContent === text);
        if (!found) throw new Error(`no button "${text}"`);
        return found;
    };

    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await i18n.changeLanguage('zh-CN');
        storage.clear();
        useAudioSettingsStore.setState(initialAudio, true);
        useHifiSettingsStore.setState(initialHifi, true);
        useHifiTrackStore.setState({ current: null });
        useAutomixSettingsStore.setState({ ...initialAutomix, automixEnabled: false });
        useStemMixerStore.setState({ ...initialStemMixer, stemMixerEnabled: false, stemMixerStatus: { phase: 'off' } });
        useStemExportStore.setState({ ...initialStemExport, phase: 'idle', songId: null, coveredSamples: 0, durationSamples: 0, filePath: null, failure: null });
        useVisualizerSettingsStore.setState(initialVisualizer, true);
        useEffectsPanelStore.setState({ open: false });
        useLyricSegmentationStore.setState({ record: null, songKey: null });
        useAudioWorkspaceStore.setState({ open: false, section: 'listening' });
        usePlaybackStore.setState({ currentSong: null });
        setPlaybackRoute('web');
        place = document.body.appendChild(document.createElement('div'));
        root = createRoot(place);
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        setPlaybackRoute('web');
    });

    it('keeps the equalizer switch, presets, bands and supported effects editable on HiFi, locks Web-only effects, and the switch button goes back to Web', () => {
        act(() => {
            useHifiSettingsStore.setState({ enabled: true });
            useHifiTrackStore.setState({ current: { sourceChannels: 2 } as never });
            setPlaybackRoute('hifi');
        });
        draw(React.createElement(ListeningSection, { active: true }));

        expect(place.querySelector('[data-audio-workspace-listening]')).not.toBeNull();
        const switchToggle = place.querySelector<HTMLButtonElement>('[role="switch"]')!;
        expect(switchToggle).not.toBeNull();
        expect(switchToggle.disabled).toBe(false);

        const presets = Array.from(place.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'));
        expect(presets.length).toBeGreaterThan(0);
        presets.forEach((preset) => expect(preset.disabled).toBe(false));
        const sliders = Array.from(place.querySelectorAll<HTMLElement>('[role="slider"]'));
        expect(sliders.length).toBeGreaterThan(0);
        const inReach = sliders.filter((slider) => slider.closest('[inert]') === null);
        const outOfReach = sliders.filter((slider) => slider.closest('[inert]') !== null);
        // Ten equalizer bands plus the four native HiFi effects; the five Web-only effects are locked.
        expect(inReach.length).toBe(14);
        expect(outOfReach.length).toBe(5);

        press(buttonNamed(i18n.t('audioWorkspace.switchToWeb')));
        expect(useHifiSettingsStore.getState().enabled).toBe(false);
    });

    it('shows only the stem mixer in the remix section, without sound tracing or smart beat', () => {
        draw(React.createElement(RemixSection, { active: true }));
        expect(place.querySelector('[data-stem-export]')).not.toBeNull();
        expect(place.querySelectorAll('[role="group"]')).toHaveLength(0);
        expect(place.textContent).not.toContain('声线追踪');
        expect(place.textContent).not.toContain('智能动感');
        expect(place.textContent).not.toContain('audioWorkspace.remixScene');
        expect(place.textContent).not.toContain('audioWorkspace.remixBeat');
    });

    it('enables export only while the stem mixer is live, and explains why it is disabled otherwise', () => {
        const start = vi.fn();
        act(() => {
            useHifiSettingsStore.setState({ enabled: false });
            useStemMixerStore.setState({ stemMixerEnabled: false, stemMixerStatus: { phase: 'ready' } });
            usePlaybackStore.setState({ currentSong: SONG as never });
            useStemExportStore.setState({ start });
        });
        draw(React.createElement(StemMixerSection, { isHifiRoute: false, isExternalRoute: false }));

        const offButton = buttonNamed(i18n.t('ui.stemMixer.export.start'));
        expect(offButton.disabled).toBe(true);
        expect(place.textContent).toContain(i18n.t('ui.stemMixer.export.needsLive'));

        act(() => useStemMixerStore.setState({ stemMixerEnabled: true }));
        draw(React.createElement(StemMixerSection, { isHifiRoute: false, isExternalRoute: false }));

        const exportButton = buttonNamed(i18n.t('ui.stemMixer.export.start'));
        expect(exportButton.disabled).toBe(false);
        press(exportButton);
        expect(start).toHaveBeenCalledWith('42', 'Song', Math.round((SONG.durationMs / 1000) * 44100), '', 0);

        act(() => useStemMixerStore.setState({ stemMixerStatus: { phase: 'waiting' } }));
        const waitingButton = buttonNamed(i18n.t('ui.stemMixer.export.start'));
        expect(waitingButton.disabled).toBe(true);
        expect(place.textContent).toContain(i18n.t('ui.stemMixer.export.waiting'));

        act(() => {
            useHifiSettingsStore.setState({ enabled: true });
            useStemMixerStore.setState({ stemMixerStatus: { phase: 'ready' } });
        });
        draw(React.createElement(StemMixerSection, { isHifiRoute: true, isExternalRoute: false }));
        const blockedButton = buttonNamed(i18n.t('ui.stemMixer.export.start'));
        expect(blockedButton.disabled).toBe(true);
        expect(place.textContent).toContain(i18n.t('ui.stemMixer.export.needsLive'));
    });

    it('passes the chosen export vocal-retention chip into the instrumental without moving the live vocal fader', () => {
        const start = vi.fn();
        act(() => {
            useHifiSettingsStore.setState({ enabled: false });
            useStemMixerStore.setState({ stemMixerEnabled: true, stemMixerStatus: { phase: 'ready' }, stemMixerGains: [1, 1, 1, 1] });
            usePlaybackStore.setState({ currentSong: SONG as never });
            useStemExportStore.setState({ start });
        });
        draw(React.createElement(StemMixerSection, { isHifiRoute: false, isExternalRoute: false }));

        expect(buttonNamed(i18n.t('ui.stemMixer.vocalPercent', { percent: 0 })).getAttribute('aria-pressed')).toBe('true');
        expect(Array.from(place.querySelectorAll('button')).some(button => button.textContent === i18n.t('ui.stemMixer.vocalPercent', { percent: 100 }))).toBe(false);
        const chip = buttonNamed(i18n.t('ui.stemMixer.vocalPercent', { percent: 25 }));
        press(chip);
        expect(chip.getAttribute('aria-pressed')).toBe('true');
        expect(useStemMixerStore.getState().stemMixerGains[3]).toBe(1);

        press(buttonNamed(i18n.t('ui.stemMixer.export.start')));
        expect(start).toHaveBeenCalledWith('42', 'Song', Math.round((SONG.durationMs / 1000) * 44100), '', 25);
    });

    it('renders the settings output group in the output section and follows the shared HiFi switch', () => {
        act(() => useHifiSettingsStore.setState({ enabled: true }));
        draw(React.createElement(OutputSection, { active: true }));
        expect(place.querySelector('[data-audio-workspace-output]')).not.toBeNull();
        expect(place.querySelector('[data-audio-workspace-output-off]')).toBeNull();
        expect(place.querySelector('[data-settings-anchor="hifiOutput"]')).not.toBeNull();
        // The device list has not been read yet, so it must not claim that no device exists.
        expect(place.textContent).not.toContain(i18n.t('hifi.settings.devicesEmpty'));

        act(() => useHifiSettingsStore.setState({ enabled: false }));
        expect(place.querySelector('[data-audio-workspace-output-off]')).not.toBeNull();
        expect(place.textContent).toContain(i18n.t('audioWorkspace.outputHifiOff'));

        act(() => useHifiSettingsStore.setState({ enabled: true }));
        expect(place.querySelector('[data-audio-workspace-output-off]')).toBeNull();
        expect(place.querySelector('[data-settings-anchor="hifiOutput"]')).not.toBeNull();
    });

    it('reports the saved lyric alignment once instead of a hardcoded ai/0 line beside it', () => {
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
        act(() => useLyricSegmentationStore.setState({
            songKey: '42',
            record: { source: 'ai', lines: { 0: { startMs: 0, endMs: 500, text: 'a' }, 1: { startMs: 500, endMs: 900, text: 'b' } } } as never,
        }));
        draw(React.createElement(InspectSection, { active: false }));
        expect(place.textContent).toContain(i18n.t('audioWorkspace.inspectLyricReady', { source: 'ai', lines: 2 }));
        expect(place.textContent).not.toContain(i18n.t('audioWorkspace.inspectLyricReady', { source: 'ai', lines: 0 }));
    });

    it('puts smart beat in the Lyric visualization panel and drops the Global visualizer tab', () => {
        expect(VISUALIZER_SETTINGS_SECTIONS).not.toContain('global');
        expect(i18n.t('options.smartBeat')).toBe('智能动感');
        act(() => useEffectsPanelStore.setState({ open: true }));
        const dummyTheme = { id: 't', name: 't', mode: 'dark', primaryColor: '#fff', secondaryColor: '#000', accentColor: '#f00' } as never;
        draw(React.createElement(EffectsPanel, {
            theme: dummyTheme,
            isDaylight: false,
            onThemeChange: () => undefined,
            themeSourceModel: {} as never,
            onBgModeChange: () => undefined,
            hasCustomTheme: false,
            defaultTheme: dummyTheme,
            daylightTheme: dummyTheme,
            onToggleDaylight: () => undefined,
            onGenerateAITheme: () => undefined,
            isGeneratingTheme: false,
            canGenerateAITheme: false,
        }));
        expect(place.querySelector('[data-smart-beat-card]')).not.toBeNull();
        const panel = place.querySelector<HTMLElement>('.effects-panel');
        expect(panel).not.toBeNull();
        expect(panel?.style.getPropertyValue('--st-card')).toBe('var(--st-fill)');
    });
});
