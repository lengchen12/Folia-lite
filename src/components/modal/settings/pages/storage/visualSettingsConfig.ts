import { collectVisualizerTunings } from '../../../../../components/visualizer/tuningRegistry';
import { readStoredThemeAutoGenerateEnabled, readStoredThemeAutoSwitchEnabled, readStoredThemeGenerationSource } from '../../../../../services/themePreferences';
import { useVisualizerSettingsStore } from '../../../../../stores/useVisualizerSettingsStore';
import { toStoredSmartBeat } from '../../../../../stores/visualizerSettingsPersistence';
import { useTypographySettingsStore } from '../../../../../stores/useTypographySettingsStore';
import { useThemeSettingsStore } from '../../../../../stores/useThemeSettingsStore';
import { useLibraryWallLookStore } from '../../../../../stores/useLibraryWallLookStore';
import { usePlayerChromeSettingsStore } from '../../../../../stores/usePlayerChromeSettingsStore';

// src/components/modal/settings/pages/storage/visualSettingsConfig.ts
// Everything compressConfig serializes except the theme. Reads the live settings store, so the
// import/export "copy config" paths stay in sync from a single field list.

export function buildVisualSettingsConfig(): Record<string, unknown> {
    const storeThemeSettings = useThemeSettingsStore.getState();
    const storeTypographySettings = useTypographySettingsStore.getState();
    const storeVisualizer = useVisualizerSettingsStore.getState();
    // The song-theme automation flags live in theme preferences, not the settings store. A copied
    // config is also a restore payload, so dropping them here would silently lose both toggles on
    // re-import. Auto-generate is ANDed with auto-switch exactly as useThemeController composes it at
    // mount, so a config can never carry the impossible "generate on, switch off" pair.
    const songThemeAutoSwitchEnabled = readStoredThemeAutoSwitchEnabled();
    const songThemeAutoGenerateEnabled = songThemeAutoSwitchEnabled && readStoredThemeAutoGenerateEnabled();
    return {
        songThemeAutoSwitchEnabled,
        songThemeAutoGenerateEnabled,
        themeGenerationSource: readStoredThemeGenerationSource(),
        followSystemTheme: storeThemeSettings.followSystemTheme,
        aiThemeWordColorsEnabled: storeThemeSettings.aiThemeWordColorsEnabled,
        aiThemeLyricsIconsEnabled: storeThemeSettings.aiThemeLyricsIconsEnabled,
        visualizerMode: storeVisualizer.visualizerMode,
        randomVisualizerModePerSong: storeVisualizer.randomVisualizerModePerSong,
        randomVisualizerModes: storeVisualizer.randomVisualizerModes,
        visualizerBackgroundMode: storeVisualizer.visualizerBackgroundMode,
        backgroundOpacity: storeVisualizer.backgroundOpacity,
        // The other three legs of background.common, alongside the opacity above; leaving them out here
        // made the exported config silently lose the cover-color, geometric-background and vignette
        // toggles on re-import.
        useCoverColorBg: storeThemeSettings.useCoverColorBg,
        disableVisualizerGeometricBackground: storeVisualizer.disableVisualizerGeometricBackground,
        disableVisualizerVignette: storeVisualizer.disableVisualizerVignette,
        // Static mode is not merely an audio-reactivity switch: it selects the low-motion branch inside
        // several renderers, so a restored config without it animates differently.
        staticMode: storeThemeSettings.staticMode,
        visualizerOpacity: storeVisualizer.visualizerOpacity,
        // 歌词画布的分辨率与抗锯齿（用户 2026-11-08 定，共享外观时一起带走）。
        lyricRenderQuality: storeVisualizer.lyricRenderQuality,
        // 像素密度上限（docs/plans/idle-memory.md §2.2）：影响观感，跟着配置码走。
        canvasDprCap: storeVisualizer.canvasDprCap,
        hidePlayerTranslationSubtitle: storeTypographySettings.hidePlayerTranslationSubtitle,
        showSubtitleTranslation: storeTypographySettings.showSubtitleTranslation,
        subtitleContentMode: storeTypographySettings.subtitleContentMode,
        subtitleOverlayLayout: storeTypographySettings.subtitleOverlayLayout,
        subtitleOverlayBackground: storeTypographySettings.subtitleOverlayBackground,
        subtitleUpcomingLyricsBlur: storeTypographySettings.subtitleUpcomingLyricsBlur,
        subtitleOverlayOpacity: storeTypographySettings.subtitleOverlayOpacity,
        subtitleSpectrumPosition: storeTypographySettings.subtitleSpectrumPosition,
        subtitleSpectrumStyle: storeTypographySettings.subtitleSpectrumStyle,
        showHarmonySubtitle: storeTypographySettings.showHarmonySubtitle,
        harmonySubtitleBackground: storeTypographySettings.harmonySubtitleBackground,
        lyricsFontStyle: storeTypographySettings.lyricsFontStyle,
        lyricsFontScale: storeTypographySettings.lyricsFontScale,
        // The codec and the import path already handle the custom font weights; this field table is the
        // only place they were missing, so without them a copied config silently falls back to the
        // mode's default weight. null means "use the mode default" and is carried as-is so it round-trips.
        lyricsFontWeight: storeTypographySettings.lyricsFontWeight,
        lyricsFontFallbackFamilies: storeTypographySettings.lyricsFontFallbackFamilies,
        subtitleFontInheritsLyrics: storeTypographySettings.subtitleFontInheritsLyrics,
        subtitleFontScale: storeTypographySettings.subtitleFontScale,
        subtitleFontStyle: storeTypographySettings.subtitleFontStyle,
        subtitleFontWeight: storeTypographySettings.subtitleFontWeight,
        subtitleFontFamily: storeTypographySettings.subtitleFontFamily,
        subtitleFontFallbackFamilies: storeTypographySettings.subtitleFontFallbackFamilies,
        // Only a system font's family name is portable; an uploaded font is a browser-local FontFace
        // (its generated family resolves nowhere else), so it is not carried.
        lyricsCustomFontFamily: storeTypographySettings.lyricsCustomFont?.source === 'system' ? storeTypographySettings.lyricsCustomFont.family : null,
        visualizerTunings: collectVisualizerTunings(storeVisualizer as unknown as Record<string, unknown>),
        // Frozen: the 13 lyric-style tunings below predate the visualizerTunings bundle, which carries any
        // new style. Do not add a lyric style here.
        classicTuning: storeVisualizer.classicTuning,
        cadenzaTuning: storeVisualizer.cadenzaTuning,
        partitaTuning: storeVisualizer.partitaTuning,
        fumeTuning: storeVisualizer.fumeTuning,
        claddaghTuning: storeVisualizer.claddaghTuning,
        cappellaTuning: storeVisualizer.cappellaTuning,
        tiltTuning: storeVisualizer.tiltTuning,
        dioramaTuning: storeVisualizer.dioramaTuning,
        monetBackgroundTuning: storeVisualizer.monetBackgroundTuning,
        nomandBackgroundTuning: storeVisualizer.nomandBackgroundTuning,
        latentBackgroundTuning: storeVisualizer.latentBackgroundTuning,
        soraBackgroundTuning: storeVisualizer.soraBackgroundTuning,
        monetTuning: storeVisualizer.monetTuning,
        pendoloTuning: storeVisualizer.pendoloTuning,
        sonnetTuning: storeVisualizer.sonnetTuning,
        // With the one switch an older build reads (toStoredSmartBeat).
        smartBeat: toStoredSmartBeat(storeVisualizer.smartBeat),
        temperaTuning: storeVisualizer.temperaTuning,
        lumiereTuning: storeVisualizer.lumiereTuning,
        urlBackgroundList: storeVisualizer.urlBackgroundList,
        urlBackgroundSelectedId: storeVisualizer.urlBackgroundSelectedId,
        // The bravais wall's collection stack edges (a tile look, so it travels with a shared look by the
        // settings rule). The wall's transparency and windows per block deliberately stay out — the user
        // decided so; see useLibraryWallLookStore.
        libraryWallStackEdges: useLibraryWallLookStore.getState().collectionStackEdges,
        // The bravais info strip's material (always see-through, or the solid preset) and how the
        // visualizer behind the wall is drawn (lyrics, blur): visual settings with no user exception,
        // so they travel with a shared look as well.
        libraryWallSeamClear: useLibraryWallLookStore.getState().seamClear,
        libraryWallSeamStyle: useLibraryWallLookStore.getState().seamStyle,
        libraryWallBackdropLyrics: useLibraryWallLookStore.getState().backdropLyrics,
        libraryWallBackdropBlur: useLibraryWallLookStore.getState().backdropBlur,
        // Which way the info strip opens (a column split, a row split across the wall, or by the screen's
        // shape): part of the wall's look, no user exception.
        libraryWallSeamDirection: useLibraryWallLookStore.getState().seamDirection,
        // The info strip's glass: how much it blurs what is behind it and how solid it is. Numbers of the
        // material itself, no user exception.
        libraryWallSeamBlur: useLibraryWallLookStore.getState().seamBlurPx,
        libraryWallSeamOpacity: useLibraryWallLookStore.getState().seamOpacity,
        // The frosted bar behind the player page's titlebar: a look of the player page, no user exception.
        playerHeaderBlur: usePlayerChromeSettingsStore.getState().playerHeaderBlur,
    };
}
