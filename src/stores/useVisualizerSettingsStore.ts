// src/stores/useVisualizerSettingsStore.ts
// Visualizer and background settings: the active mode, the background mode and URL background
// list, opacity/frame-rate, and the per-mode tuning objects.
//
// Split out of useSettingsUiStore. Persistence (localStorage reads, clamping, defaults) lives in
// ./visualizerSettingsPersistence; this file owns the state and the actions only.
//
// A lyric style's or a background's tuning has no line here: its tuning.ts says where it is stored
// (its `storage`), its field and its actions are built from that declaration by `tuningFields`,
// and its part of the type comes from VisualizerTuningSettings, which each tuning.ts adds to. A
// background's settings that are no tuning object come whole from its settings.ts.
//
// @note 帧率上限（visualizer_frame_rate）和辉光模糊量化（visualizer_glow_blur_quantize）是用户明确决定「不进外观配置导入导出」的
// 设置（2026-11-08）：配置码也用于 web 版 OBS 链接，只加 OBS 页面看得到的；OBS 的浏览器源按 OBS 自己设的帧率渲染，辉光量化
// 开关看起来几乎一样。同一批里的歌词画布分辨率与抗锯齿（lyricRenderQuality）进了配置码。不要按 settings-feature-integration
// 「视觉设置必须进 buildCurrentConfig / compressConfig / decompressConfig / validKeys / handleImportConfig」的规则把这两个补进去。

import { create } from 'zustand';
import { getVisualizerModeLabel } from '../components/visualizer/registry';
import type { StoredTuning, VisualizerTuningSettings } from '../components/visualizer/tuningDefinition';
import { type CanvasDprCap, type LyricRenderQuality, type SmartBeatSettings, type VisualizerBackgroundMode, type VisualizerFrameRate, type VisualizerMode } from '../types';
import { VISUALIZER_FRAME_RATE_STORAGE_KEY, setGlobalVisualizerFrameRate } from '../utils/frameRateLimiter';
import { CANVAS_DPR_CAP_STORAGE_KEY, LYRIC_RENDER_QUALITY_STORAGE_KEY, normalizeCanvasDprCap, normalizeLyricRenderQuality } from '../utils/lyricRenderQuality';
import { GLOW_BLUR_QUANTIZE_STORAGE_KEY, readStoredGlowBlurQuantize, setGlowBlurQuantized } from '../utils/glowBlurQuantize';
import i18n from '../i18n/config';
import { setStatusMessage } from './useStatusMessageStore';
import { SMART_BEAT_STORAGE_KEY, type SmartBeatPatch, VISUALIZER_OPACITY_STORAGE_KEY, readStoredBackgroundOpacity, readStoredCanvasDprCap, readStoredLyricRenderQuality, readStoredSmartBeatSettings, resolveSmartBeatSettings, readStoredTuning, readStoredVisualizerBackgroundMode, readStoredVisualizerFrameRate, readStoredVisualizerMode, readStoredVisualizerOpacity, toStoredSmartBeat, writeStoredTuning } from './visualizerSettingsPersistence';
import { getStoredBoolean, setStoredBoolean, setStoredString } from './storagePrimitives';
import { RANDOM_BACKGROUND_MODES_STORAGE_KEY, RANDOM_VISUALIZER_MODES_STORAGE_KEY, readStoredRandomBackgroundModes, readStoredRandomVisualizerModes } from './visualizerSettingsPersistence';
import { normalizeRandomVisualizerModes, type RandomVisualizerMode } from '../utils/randomVisualizerModes';
import { normalizeRandomVisualizerBackgroundModes } from '../utils/randomVisualizerBackgrounds';
import { getBackgroundSettingsSlices, getStoredVisualizerTunings } from '../components/visualizer/tuningRegistry';

export type SetVisualizerModeOptions = { notify?: boolean; preserveRandom?: boolean };
export type SetVisualizerBackgroundModeOptions = { preserveRandom?: boolean };

type OwnSettingsState = {
    disableVisualizerVignette: boolean;
    disableVisualizerGeometricBackground: boolean;
    backgroundOpacity: number;
    visualizerOpacity: number;
    visualizerBackgroundMode: VisualizerBackgroundMode | null;
    visualizerFrameRate: VisualizerFrameRate;
    /** 歌词画布的全局分辨率与抗锯齿挡位；样式自己的覆盖在各自的 tuning 里（utils/lyricRenderQuality.ts）。 */
    lyricRenderQuality: LyricRenderQuality;
    /** 歌词画布的像素密度上限：样式自己的 base 乘倍数之前先与它取小（utils/lyricRenderQuality.ts）。 */
    canvasDprCap: CanvasDprCap;
    /** 启动时预热慢样式（雾笺编着色器）：关掉后第一次切过去现编，约 1 秒。 */
    visualizerStartupPrewarm: boolean;
    visualizerMode: VisualizerMode;
    randomVisualizerModePerSong: boolean;
    randomVisualizerModes: RandomVisualizerMode[];
    /** 随机背景：每首歌从 randomBackgroundModes 里抽一个（背景页「随机背景」开关）。 */
    randomBackgroundModePerSong: boolean;
    randomBackgroundModes: VisualizerBackgroundMode[];
    /** Snap animated glow blur radii to a bounded set. See components/visualizer/wordGlow.ts. */
    glowBlurQuantize: boolean;
    /** 智能动感模式, shared by every visualizer and background that draws beat FX: no one style's tuning. */
    smartBeat: SmartBeatSettings;
    handleToggleDisableVisualizerVignette: (disable: boolean) => void;
    handleToggleDisableVisualizerGeometricBackground: (disable: boolean) => void;
    handleSetBackgroundOpacity: (opacity: number) => void;
    handleSetVisualizerOpacity: (opacity: number) => void;
    handleSetVisualizerBackgroundMode: (mode: VisualizerBackgroundMode, options?: SetVisualizerBackgroundModeOptions) => void;
    handleResetVisualizerBackgroundMode: () => void;
    handleSetVisualizerFrameRate: (frameRate: VisualizerFrameRate) => void;
    handleSetLyricRenderQuality: (patch: Partial<LyricRenderQuality>) => void;
    handleSetCanvasDprCap: (cap: CanvasDprCap) => void;
    handleToggleVisualizerStartupPrewarm: (enable: boolean) => void;
    handleSetVisualizerMode: (mode: VisualizerMode, options?: SetVisualizerModeOptions) => void;
    handleToggleRandomVisualizerModePerSong: (enable: boolean, options?: { notify?: boolean }) => void;
    handleSetRandomVisualizerModes: (modes: readonly VisualizerMode[]) => void;
    handleToggleRandomBackgroundModePerSong: (enable: boolean, options?: { notify?: boolean }) => void;
    handleSetRandomBackgroundModes: (modes: readonly VisualizerBackgroundMode[]) => void;
    handleToggleGlowBlurQuantize: (enable: boolean) => void;
    handleSetSmartBeat: (patch: SmartBeatPatch) => void;
};

export type VisualizerSettingsState = OwnSettingsState & VisualizerTuningSettings;

type Fields = Record<string, unknown>;

/** The names of the store fields the styles' and the backgrounds' folders declared: what a caller that edits them all picks up. */
const declaredFieldNames: string[] = [];

/**
 * What the store holds for one stored tuning, built from its declaration: the tuning as it was
 * read at start-up, the action that lays a patch onto it, the action that puts the defaults
 * back, and the tuning's own further actions. They write the whole tuning under the declared key.
 */
const tuningFields = (
    { settingsKey, settingsSetterKey, settingsResetterKey, defaults, storage }: StoredTuning,
    set: (fields: object) => void,
    get: () => Fields,
): Fields => {
    const held = () => get()[settingsKey];
    const hold = (tuning: unknown) => {
        writeStoredTuning(storage.key, tuning);
        set({ [settingsKey]: tuning });
    };
    return {
        [settingsKey]: readStoredTuning({ defaults, storage }),
        [settingsSetterKey]: (patch: object) => {
            storage.onChange?.(patch);
            hold(storage.merge(held(), patch));
        },
        [settingsResetterKey]: () => {
            hold(storage.reset ? storage.reset(held(), defaults) : defaults);
            if (storage.resetNotice) {
                setStatusMessage({ type: 'info', text: i18n.t(storage.resetNotice) });
            }
        },
        ...storage.actions?.({ held, hold }),
    };
};

/** Everything the styles' and the backgrounds' folders declared for the store: the stored tunings, and the backgrounds' other settings. */
const declaredFields = (set: (fields: object) => void, get: () => Fields) => {
    const fields: Fields = Object.assign(
        {},
        ...getStoredVisualizerTunings().map(tuning => tuningFields(tuning, set, get)),
        ...getBackgroundSettingsSlices().map(slice => slice(set, get)),
    );
    declaredFieldNames.push(...Object.keys(fields));
    return fields as unknown as VisualizerTuningSettings;
};

export const useVisualizerSettingsStore = create<VisualizerSettingsState>((set, get) => ({
    ...declaredFields(set as (fields: object) => void, get as unknown as () => Fields),
    disableVisualizerVignette: getStoredBoolean('disable_visualizer_vignette', false),
    disableVisualizerGeometricBackground: getStoredBoolean('disable_visualizer_geometric_background', false),
    backgroundOpacity: readStoredBackgroundOpacity(),
    visualizerOpacity: readStoredVisualizerOpacity(),
    visualizerBackgroundMode: readStoredVisualizerBackgroundMode(),
    visualizerFrameRate: readStoredVisualizerFrameRate(),
    lyricRenderQuality: readStoredLyricRenderQuality(),
    canvasDprCap: readStoredCanvasDprCap(),
    visualizerStartupPrewarm: getStoredBoolean('visualizer_startup_prewarm', true),
    visualizerMode: readStoredVisualizerMode(),
    randomVisualizerModePerSong: getStoredBoolean('random_visualizer_mode_per_song', false),
    randomVisualizerModes: readStoredRandomVisualizerModes(),
    randomBackgroundModePerSong: getStoredBoolean('random_background_mode_per_song', false),
    randomBackgroundModes: readStoredRandomBackgroundModes(),
    glowBlurQuantize: readStoredGlowBlurQuantize(),
    smartBeat: readStoredSmartBeatSettings(),
    handleSetSmartBeat: (patch) => {
        const next = resolveSmartBeatSettings(patch, get().smartBeat);
        if (typeof window !== 'undefined') localStorage.setItem(SMART_BEAT_STORAGE_KEY, JSON.stringify(toStoredSmartBeat(next)));
        set({ smartBeat: next });
    },
    handleToggleDisableVisualizerVignette: (disable) => {
        setStoredBoolean('disable_visualizer_vignette', disable);
        set({ disableVisualizerVignette: disable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (disable ? 'vignetteOff' : 'vignetteOn')),
        });
    },
    handleToggleDisableVisualizerGeometricBackground: (disable) => {
        setStoredBoolean('disable_visualizer_geometric_background', disable);
        set({ disableVisualizerGeometricBackground: disable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (disable ? 'geometricBgHidden' : 'geometricBgShown')),
        });
    },
    handleSetBackgroundOpacity: (opacity) => {
        if (typeof window !== 'undefined') {
            localStorage.setItem('background_opacity', String(opacity));
        }
        set({ backgroundOpacity: opacity });
    },
    handleSetVisualizerOpacity: (opacity) => {
        const next = Math.min(1, Math.max(0.2, opacity));
        if (typeof window !== 'undefined') {
            localStorage.setItem(VISUALIZER_OPACITY_STORAGE_KEY, String(next));
        }
        set({ visualizerOpacity: next });
    },
    handleSetVisualizerBackgroundMode: (mode, options) => {
        if (typeof window !== 'undefined') {
            localStorage.setItem('visualizer_background_mode', mode);
        }
        if (!options?.preserveRandom && get().randomBackgroundModePerSong) {
            setStoredBoolean('random_background_mode_per_song', false);
            set({ visualizerBackgroundMode: mode, randomBackgroundModePerSong: false });
        } else {
            set({ visualizerBackgroundMode: mode });
        }
    },
    handleResetVisualizerBackgroundMode: () => {
        if (typeof window !== 'undefined') {
            localStorage.removeItem('visualizer_background_mode');
        }
        if (get().randomBackgroundModePerSong) {
            setStoredBoolean('random_background_mode_per_song', false);
            set({ visualizerBackgroundMode: null, randomBackgroundModePerSong: false });
        } else {
            set({ visualizerBackgroundMode: null });
        }
    },
    handleSetVisualizerFrameRate: (frameRate) => {
        if (typeof window !== 'undefined') {
            localStorage.setItem(VISUALIZER_FRAME_RATE_STORAGE_KEY, String(frameRate));
        }
        setGlobalVisualizerFrameRate(frameRate);
        set({ visualizerFrameRate: frameRate });
    },
    handleSetLyricRenderQuality: (patch) => {
        const next = normalizeLyricRenderQuality({ ...get().lyricRenderQuality, ...patch });
        const current = get().lyricRenderQuality;
        if (next.scale === current.scale && next.antialias === current.antialias) return;
        setStoredString(LYRIC_RENDER_QUALITY_STORAGE_KEY, JSON.stringify(next));
        set({ lyricRenderQuality: next });
    },
    handleSetCanvasDprCap: (cap) => {
        const next = normalizeCanvasDprCap(cap);
        if (next === get().canvasDprCap) return;
        setStoredString(CANVAS_DPR_CAP_STORAGE_KEY, String(next));
        set({ canvasDprCap: next });
    },
    handleToggleVisualizerStartupPrewarm: (enable) => {
        setStoredBoolean('visualizer_startup_prewarm', enable);
        set({ visualizerStartupPrewarm: enable });
    },
    handleSetVisualizerMode: (mode, options) => {
        if (typeof window !== 'undefined') {
            localStorage.setItem('visualizer_mode', mode);
        }
        if (!options?.preserveRandom && get().randomVisualizerModePerSong) {
            setStoredBoolean('random_visualizer_mode_per_song', false);
            set({ visualizerMode: mode, randomVisualizerModePerSong: false });
        } else {
            set({ visualizerMode: mode });
        }
        if (options?.notify !== false) {
            setStatusMessage({
                type: 'info',
                text: i18n.t('notifications.visualizerSwitched', {
                    mode: getVisualizerModeLabel(mode, key => i18n.t(key)),
                }),
            });
        }
    },
    handleToggleRandomVisualizerModePerSong: (enable, options) => {
        setStoredBoolean('random_visualizer_mode_per_song', enable);
        set({ randomVisualizerModePerSong: enable });
        if (options?.notify !== false) {
            setStatusMessage({
                type: 'info',
                text: i18n.t(`status.randomVisualizerModePerSong${enable ? 'On' : 'Off'}`),
            });
        }
    },
    handleSetRandomVisualizerModes: (modes) => {
        const next = normalizeRandomVisualizerModes(modes);
        setStoredString(RANDOM_VISUALIZER_MODES_STORAGE_KEY, JSON.stringify(next));
        set({ randomVisualizerModes: next });
    },
    handleToggleRandomBackgroundModePerSong: (enable, options) => {
        setStoredBoolean('random_background_mode_per_song', enable);
        set({ randomBackgroundModePerSong: enable });
        if (options?.notify !== false) {
            setStatusMessage({
                type: 'info',
                text: i18n.t(`status.randomBackgroundModePerSong${enable ? 'On' : 'Off'}`),
            });
        }
    },
    handleSetRandomBackgroundModes: (modes) => {
        const next = normalizeRandomVisualizerBackgroundModes(modes);
        setStoredString(RANDOM_BACKGROUND_MODES_STORAGE_KEY, JSON.stringify(next));
        set({ randomBackgroundModes: next });
    },
    handleToggleGlowBlurQuantize: (enable) => {
        if (typeof window !== 'undefined') {
            localStorage.setItem(GLOW_BLUR_QUANTIZE_STORAGE_KEY, String(enable));
        }
        // The renderers read the module flag every frame; the store only persists and drives the UI.
        setGlowBlurQuantized(enable);
        set({ glowBlurQuantize: enable });
    },
}));

/**
 * The visualizer half of what selectSettingsUiSnapshot used to expose, kept as one grouped
 * selector for the settings surfaces that legitimately edit the whole domain at once.
 * Ordinary consumers should select the single field they need instead.
 */
export const selectVisualizerSettingsSnapshot = (state: VisualizerSettingsState) => ({
    ...Object.fromEntries(declaredFieldNames.map(name => [name, (state as unknown as Fields)[name]])) as unknown as VisualizerTuningSettings,
    backgroundOpacity: state.backgroundOpacity,
    canvasDprCap: state.canvasDprCap,
    visualizerStartupPrewarm: state.visualizerStartupPrewarm,
    disableVisualizerGeometricBackground: state.disableVisualizerGeometricBackground,
    disableVisualizerVignette: state.disableVisualizerVignette,
    handleResetVisualizerBackgroundMode: state.handleResetVisualizerBackgroundMode,
    handleSetBackgroundOpacity: state.handleSetBackgroundOpacity,
    handleSetVisualizerBackgroundMode: state.handleSetVisualizerBackgroundMode,
    handleSetVisualizerFrameRate: state.handleSetVisualizerFrameRate,
    handleSetVisualizerMode: state.handleSetVisualizerMode,
    handleSetVisualizerOpacity: state.handleSetVisualizerOpacity,
    handleSetSmartBeat: state.handleSetSmartBeat,
    handleToggleDisableVisualizerGeometricBackground: state.handleToggleDisableVisualizerGeometricBackground,
    handleToggleDisableVisualizerVignette: state.handleToggleDisableVisualizerVignette,
    handleToggleRandomVisualizerModePerSong: state.handleToggleRandomVisualizerModePerSong,
    randomVisualizerModePerSong: state.randomVisualizerModePerSong,
    randomVisualizerModes: state.randomVisualizerModes,
    handleSetRandomVisualizerModes: state.handleSetRandomVisualizerModes,
    handleToggleRandomBackgroundModePerSong: state.handleToggleRandomBackgroundModePerSong,
    handleSetRandomBackgroundModes: state.handleSetRandomBackgroundModes,
    randomBackgroundModePerSong: state.randomBackgroundModePerSong,
    randomBackgroundModes: state.randomBackgroundModes,
    smartBeat: state.smartBeat,
    visualizerBackgroundMode: state.visualizerBackgroundMode,
    visualizerFrameRate: state.visualizerFrameRate,
    visualizerMode: state.visualizerMode,
    visualizerOpacity: state.visualizerOpacity,
});

// Module-level handle for the assembly layer; an action needs no subscription.
export const handleSetVisualizerMode = (mode: VisualizerMode, options?: SetVisualizerModeOptions) => (
    useVisualizerSettingsStore.getState().handleSetVisualizerMode(mode, options)
);
