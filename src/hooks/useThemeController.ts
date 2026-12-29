import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { generateThemeFromLyrics, isMissingAiApiKeyError } from '../services/aiText';
import { saveToCache } from '../services/db';
import { DualTheme, LyricData, SongResult, StatusMessage, Theme, ThemeMode } from '../types';
import { getCachedThemeState, getCachedThemeStateForSong, getLastDualTheme, getLastLegacyTheme, type ThemeCacheSongKey } from '../services/themeCache';
import {
    applyStoredAnimationIntensityToDualTheme,
    applyStoredAnimationIntensityToTheme,
    isThemeAnimationIntensity,
    readStoredLastAppliedThemePointer,
    readStoredThemeColorScheme,
    isCoverDerivedDualTheme,
    resolveThemeColorScheme,
    resolveThemeColorSchemeFlags,
    resolveThemeGenerationSourceForScheme,
    saveStoredAnimationIntensity,
    saveStoredLastAppliedThemePointer,
    saveStoredThemeAutoGenerateEnabled,
    saveStoredThemeAutoSwitchEnabled,
    saveStoredThemeColorScheme,
    saveStoredThemeGenerationSource,
    type ThemeColorScheme,
    type ThemeGenerationSource,
} from '../services/themePreferences';
import { FALLBACK_AI_DUAL_THEME, sanitizeDualTheme, sanitizeTheme } from '../services/themeSanitizer';
import { extractColors } from '../utils/colorExtractor';
import { isPureMusicLyricText } from '../utils/lyrics/pureMusic';
import {
    applyAnimationIntensityChange,
    buildThemeSourceModel,
    buildBuiltinDualTheme,
    buildDefaultCustomDualTheme,
    getBaseThemeForMode,
    resolveBgModeTheme,
} from './themeControllerState';
import { getPlaybackSongKey } from '../utils/appPlaybackGuards';
import { usePlaybackStore } from '../stores/usePlaybackStore';
import { useThemeSettingsStore } from '../stores/useThemeSettingsStore';
import { setStatusMessage as setStatusMsg } from '../stores/useStatusMessageStore';
import { applyAiThemeDecorationPreference } from '../utils/aiThemeDecorations';
import { useStableCallbacks } from './useStableCallbacks';

type StatusSetter = Dispatch<SetStateAction<StatusMessage | null>>;
export type GenerateAIThemeOptions = {
    source?: 'manual' | 'auto';
    shouldApply?: () => boolean;
};

export type GenerateAIThemeResult =
    | { status: 'generated'; applied: boolean }
    | { status: 'skipped'; reason: 'in-flight' | 'empty-prompt' }
    | { status: 'failed' };

const CUSTOM_DUAL_THEME_KEY = 'custom_dual_theme';

const sanitizeCustomTheme = (
    theme: Theme,
    fallbackName: string,
    fallbackTheme: Theme,
): Theme => {
    const sanitized = sanitizeTheme(theme, {
        ...fallbackTheme,
        name: fallbackName,
        description: '',
        wordColors: [],
        lyricsIcons: [],
        provider: 'Custom',
    });

    return {
        ...sanitized,
        name: sanitized.name?.trim() || fallbackName,
        description: sanitized.description || '',
        provider: sanitized.provider || 'Custom',
    };
};

const sanitizeCustomDualTheme = (dualTheme: DualTheme): DualTheme => ({
    light: sanitizeCustomTheme(dualTheme.light, 'Theme Park Light', FALLBACK_AI_DUAL_THEME.light),
    dark: sanitizeCustomTheme(dualTheme.dark, 'Theme Park Dark', FALLBACK_AI_DUAL_THEME.dark),
});

const isValidTheme = (value: unknown): value is Theme => {
    if (!value || typeof value !== 'object') {
        return false;
    }

    const candidate = value as Partial<Theme>;
    return typeof candidate.name === 'string'
        && typeof candidate.backgroundColor === 'string'
        && typeof candidate.primaryColor === 'string'
        && typeof candidate.accentColor === 'string'
        && typeof candidate.secondaryColor === 'string'
        && (candidate.fontStyle === 'sans' || candidate.fontStyle === 'serif' || candidate.fontStyle === 'mono')
        && (candidate.animationIntensity === 'calm' || candidate.animationIntensity === 'normal' || candidate.animationIntensity === 'chaotic');
};

const readStoredCustomTheme = (): DualTheme | null => {
    const saved = localStorage.getItem(CUSTOM_DUAL_THEME_KEY);
    if (!saved) {
        return null;
    }

    try {
        const parsed = JSON.parse(saved) as Partial<DualTheme>;
        if (!isValidTheme(parsed.light) || !isValidTheme(parsed.dark)) {
            return null;
        }

        return applyStoredAnimationIntensityToDualTheme(sanitizeCustomDualTheme({
            light: parsed.light,
            dark: parsed.dark,
        }));
    } catch {
        return null;
    }
};

const getSelectedDualTheme = (dualTheme: DualTheme, isDaylight: boolean) => (
    isDaylight ? dualTheme.light : dualTheme.dark
);

/** The theme the app shows in a mode (`isDaylight`), from the song's theme sources. */
export const resolveControllerTheme = ({
    bgMode,
    aiTheme,
    legacyTheme,
    customTheme,
    isDaylight,
    defaultTheme,
    daylightTheme,
    previousTheme,
    aiThemeWordColorsEnabled = true,
    aiThemeLyricsIconsEnabled = true,
}: {
    bgMode: ThemeMode;
    aiTheme: DualTheme | null;
    legacyTheme: Theme | null;
    customTheme: DualTheme | null;
    isDaylight: boolean;
    defaultTheme: Theme;
    daylightTheme: Theme;
    previousTheme: Theme;
    aiThemeWordColorsEnabled?: boolean;
    aiThemeLyricsIconsEnabled?: boolean;
}): Theme => {
    const decorate = (nextTheme: Theme) => applyAiThemeDecorationPreference(
        nextTheme,
        aiThemeWordColorsEnabled,
        aiThemeLyricsIconsEnabled,
    );
    const normalizeTheme = (nextTheme: Theme) => applyStoredAnimationIntensityToTheme(decorate(nextTheme));

    if (bgMode === 'custom' && customTheme) {
        return normalizeTheme(getSelectedDualTheme(customTheme, isDaylight));
    }

    if (bgMode === 'ai') {
        if (aiTheme) {
            return normalizeTheme(getSelectedDualTheme(aiTheme, isDaylight));
        }

        if (legacyTheme) {
            return normalizeTheme(legacyTheme);
        }
    }

    // The default source is the built-in theme itself: an AI or legacy theme stays loaded so the
    // user can switch back to it, but lends none of its colors here (#947).
    return normalizeTheme(resolveBgModeTheme({
        mode: bgMode === 'custom' ? 'default' : bgMode,
        aiTheme,
        isDaylight,
        defaultTheme,
        daylightTheme,
        previousTheme,
    }));
};

export function useThemeController({
    defaultTheme,
    daylightTheme,
    isDaylight,
    setDaylightPreference,
    coverUrl,
    t,
}: {
    defaultTheme: Theme;
    daylightTheme: Theme;
    isDaylight: boolean;
    setDaylightPreference: (enabled: boolean) => void;
    coverUrl?: string | null;
    t: (key: string, options?: Record<string, unknown>) => string;
}) {
    const getBaseTheme = () => getBaseThemeForMode({ defaultTheme, daylightTheme, isDaylight });
    const storedCustomTheme = useMemo(readStoredCustomTheme, []);
    const initialCustomTheme = useMemo(() => (
        storedCustomTheme ?? buildDefaultCustomDualTheme({ defaultTheme, daylightTheme })
    ), [daylightTheme, defaultTheme, storedCustomTheme]);
    const initialThemeColorScheme = useMemo<ThemeColorScheme>(() => readStoredThemeColorScheme(), []);

    const [theme, setTheme] = useState<Theme>(() => applyStoredAnimationIntensityToTheme(getBaseTheme()));
    const aiThemeWordColorsEnabled = useThemeSettingsStore(state => state.aiThemeWordColorsEnabled);
    const aiThemeLyricsIconsEnabled = useThemeSettingsStore(state => state.aiThemeLyricsIconsEnabled);
    const [aiTheme, setAiTheme] = useState<DualTheme | null>(null);
    const [legacyTheme, setLegacyTheme] = useState<Theme | null>(null);
    const [customTheme, setCustomTheme] = useState<DualTheme | null>(initialCustomTheme);
    const [themeColorScheme, setThemeColorScheme] = useState<ThemeColorScheme>(initialThemeColorScheme);
    const schemeFlags = resolveThemeColorSchemeFlags(themeColorScheme);
    const isCustomThemePreferred = schemeFlags.isCustomThemePreferred;
    const songThemeAutoSwitchEnabled = schemeFlags.songThemeAutoSwitchEnabled;
    const songThemeAutoGenerateEnabled = schemeFlags.songThemeAutoGenerateEnabled;
    const themeGenerationSource = resolveThemeGenerationSourceForScheme(themeColorScheme);
    const [bgMode, setBgMode] = useState<ThemeMode>('default');
    const [currentSongHasLocalAiTheme, setCurrentSongHasLocalAiTheme] = useState(false);
    const [isGeneratingTheme, setIsGeneratingTheme] = useState(false);
    const activeThemeGenerationCountRef = useRef(0);
    const themeGenerationSongKeysRef = useRef(new Set<string>());

    const themeSourceModel = useMemo(() => buildThemeSourceModel({
        bgMode,
        aiTheme,
        legacyTheme,
        customTheme,
        isDaylight,
        defaultTheme,
        daylightTheme,
        currentSongHasLocalAiTheme,
    }), [aiTheme, bgMode, customTheme, daylightTheme, defaultTheme, isDaylight, legacyTheme, currentSongHasLocalAiTheme]);

    // Scheme edits can arrive back-to-back (legacy config import applies several old flags in one
    // tick), so handlers resolve from this mirror rather than from the render-scoped value.
    const themeColorSchemeRef = useRef<ThemeColorScheme>(initialThemeColorScheme);

    const applyThemeColorScheme = (scheme: ThemeColorScheme) => {
        themeColorSchemeRef.current = scheme;
        setThemeColorScheme(scheme);
    };

    const beginThemeGeneration = () => {
        activeThemeGenerationCountRef.current += 1;
        setIsGeneratingTheme(true);
    };

    const endThemeGeneration = () => {
        activeThemeGenerationCountRef.current = Math.max(0, activeThemeGenerationCountRef.current - 1);
        setIsGeneratingTheme(activeThemeGenerationCountRef.current > 0);
    };

    useEffect(() => {
        if (customTheme) {
            localStorage.setItem(CUSTOM_DUAL_THEME_KEY, JSON.stringify(customTheme));
        } else {
            localStorage.removeItem(CUSTOM_DUAL_THEME_KEY);
        }
    }, [customTheme]);

    useEffect(() => {
        saveStoredAnimationIntensity(theme.animationIntensity);
    }, [theme.animationIntensity]);

    useEffect(() => {
        saveStoredThemeColorScheme(themeColorScheme);
        // Keep the old independent flags in sync for older builds and for legacy config readers.
        saveStoredThemeAutoSwitchEnabled(songThemeAutoSwitchEnabled);
        saveStoredThemeAutoGenerateEnabled(songThemeAutoGenerateEnabled);
        saveStoredThemeGenerationSource(themeGenerationSource);
    }, [songThemeAutoGenerateEnabled, songThemeAutoSwitchEnabled, themeColorScheme, themeGenerationSource]);

    useEffect(() => {
        const pointer = bgMode === 'custom' && customTheme
            ? 'custom'
            : bgMode === 'ai' && (aiTheme || legacyTheme)
                ? 'ai'
                : 'default';
        saveStoredLastAppliedThemePointer(pointer);
    }, [aiTheme, bgMode, customTheme, legacyTheme]);

    useEffect(() => {
        setTheme(previousTheme => resolveControllerTheme({
            bgMode, aiTheme, legacyTheme, customTheme, isDaylight, defaultTheme, daylightTheme, previousTheme,
        }));
    }, [aiTheme, bgMode, customTheme, daylightTheme, defaultTheme, isDaylight, legacyTheme]);

    // What the page paints: the stored theme itself stays intact, so turning a switch back on
    // restores its keyword colours and icons without regenerating or editing it.
    const visibleTheme = useMemo(() => resolveControllerTheme({
        bgMode,
        aiTheme,
        legacyTheme,
        customTheme,
        isDaylight,
        defaultTheme,
        daylightTheme,
        previousTheme: theme,
        aiThemeWordColorsEnabled,
        aiThemeLyricsIconsEnabled,
    }), [
        aiTheme,
        aiThemeLyricsIconsEnabled,
        aiThemeWordColorsEnabled,
        bgMode,
        customTheme,
        daylightTheme,
        defaultTheme,
        isDaylight,
        legacyTheme,
        theme,
    ]);

    // The song's light and dark themes: the pair `theme` is picked from by the app's mode (a scene takes
    // the one that fits its own picture, whatever that mode).
    const songThemePair = useMemo((): DualTheme => {
        const sources = {
            bgMode,
            aiTheme,
            legacyTheme,
            customTheme,
            defaultTheme,
            daylightTheme,
            previousTheme: theme,
            aiThemeWordColorsEnabled,
            aiThemeLyricsIconsEnabled,
        };
        return {
            light: resolveControllerTheme({ ...sources, isDaylight: true }),
            dark: resolveControllerTheme({ ...sources, isDaylight: false }),
        };
    }, [
        aiTheme,
        aiThemeLyricsIconsEnabled,
        aiThemeWordColorsEnabled,
        bgMode,
        customTheme,
        daylightTheme,
        defaultTheme,
        legacyTheme,
        theme,
    ]);

    const handleToggleDaylight = (isLight: boolean) => {
        setDaylightPreference(isLight);
    };

    const handleBgModeChange = (mode: ThemeMode) => {
        if (mode === 'custom' && !customTheme) {
            return;
        }

        setBgMode(mode);
    };

    const handleResetTheme = () => {
        setAiTheme(null);
        setLegacyTheme(null);
        setBgMode('default');
    };

    const applyDefaultTheme = () => {
        setAiTheme(null);
        setLegacyTheme(null);
        setBgMode('default');
        setStatusMsg({
            type: 'success',
            text: t('notifications.appliedDefaultTheme', { themeName: isDaylight ? 'Daylight Default' : 'Midnight Default' }),
        });
    };

    const applyDualTheme = (
        dualTheme: DualTheme,
        options?: { respectCustomPreference?: boolean }
    ) => {
        const normalizedDualTheme = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(dualTheme));
        setLegacyTheme(null);
        setAiTheme(normalizedDualTheme);
        void saveToCache('last_dual_theme', normalizedDualTheme);
        const respectCustomPreference = options?.respectCustomPreference ?? true;
        if (!respectCustomPreference || !isCustomThemePreferred) {
            setBgMode('ai');
        }
    };

    const applyLegacyTheme = (
        nextLegacyTheme: Theme,
        options?: { respectCustomPreference?: boolean }
    ) => {
        const normalizedLegacyTheme = applyStoredAnimationIntensityToTheme(
            sanitizeTheme(nextLegacyTheme, FALLBACK_AI_DUAL_THEME.dark),
        );
        setAiTheme(null);
        setLegacyTheme(normalizedLegacyTheme);
        void saveToCache('last_theme', normalizedLegacyTheme);
        const respectCustomPreference = options?.respectCustomPreference ?? true;
        if (!respectCustomPreference || !isCustomThemePreferred) {
            setBgMode('ai');
        }
    };

    const applyThemeFallback = () => {
        setAiTheme(null);
        setLegacyTheme(null);
        if (bgMode !== 'custom') {
            setBgMode('default');
        }
    };

    const getThemeParkSeedTheme = (): DualTheme => {
        if (bgMode === 'custom' && customTheme) {
            return customTheme;
        }

        if (aiTheme) {
            return aiTheme;
        }

        const baseDualTheme = applyStoredAnimationIntensityToDualTheme({
            light: {
                ...daylightTheme,
                wordColors: [],
                lyricsIcons: [],
            },
            dark: {
                ...defaultTheme,
                wordColors: [],
                lyricsIcons: [],
            },
        });

        if (legacyTheme) {
            if (isDaylight) {
                baseDualTheme.light = sanitizeCustomTheme({ ...legacyTheme }, legacyTheme.name || 'Theme Park Light', FALLBACK_AI_DUAL_THEME.light);
            } else {
                baseDualTheme.dark = sanitizeCustomTheme({ ...legacyTheme }, legacyTheme.name || 'Theme Park Dark', FALLBACK_AI_DUAL_THEME.dark);
            }
            return baseDualTheme;
        }

        if (isDaylight) {
            baseDualTheme.light = sanitizeCustomTheme({ ...theme }, theme.name || 'Theme Park Light', FALLBACK_AI_DUAL_THEME.light);
        } else {
            baseDualTheme.dark = sanitizeCustomTheme({ ...theme }, theme.name || 'Theme Park Dark', FALLBACK_AI_DUAL_THEME.dark);
        }

        return baseDualTheme;
    };

    const saveCustomDualTheme = (dualTheme: DualTheme) => {
        const sanitized = applyStoredAnimationIntensityToDualTheme(sanitizeCustomDualTheme(dualTheme));
        setCustomTheme(sanitized);
        setBgMode('custom');
        setStatusMsg({
            type: 'success',
            text: t('notifications.savedCustomTheme', { themeName: getSelectedDualTheme(sanitized, isDaylight).name }),
        });
        return sanitized;
    };

    const saveEditedAiDualTheme = (
        dualTheme: DualTheme,
        songOrKey?: SongResult | ThemeCacheSongKey | null,
    ) => {
        const sanitized = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(dualTheme));
        setLegacyTheme(null);
        setAiTheme(sanitized);
        setBgMode('ai');
        void saveToCache('last_dual_theme', sanitized);
        const syncSong = songOrKey && typeof songOrKey === 'object' ? songOrKey : null;
        const songKey = syncSong ? getPlaybackSongKey(syncSong) : songOrKey;
        if (songKey != null) {
            void saveToCache(`dual_theme_${songKey}`, sanitized);
        }
        setStatusMsg({
            type: 'success',
            text: t('status.aiThemeUpdated', { themeName: getSelectedDualTheme(sanitized, isDaylight).name }),
        });
        return sanitized;
    };

    const applyCustomTheme = () => {
        if (!customTheme) {
            return;
        }

        setBgMode('custom');
        setStatusMsg({
            type: 'success',
            text: t('notifications.appliedCustomTheme', { themeName: getSelectedDualTheme(customTheme, isDaylight).name }),
        });
    };

    const handleCustomThemePreferenceChange = (enabled: boolean) => {
        if (!customTheme && enabled) {
            return;
        }

        if (enabled && customTheme) {
            setBgMode('custom');
        }

        setStatusMsg({
            type: 'info',
            text: t('notifications.' + (enabled ? 'customThemePreferredOn' : 'customThemePreferredOff')),
        });
    };

    const handleSongThemeAutoSwitchChange = (enabled: boolean) => {
        const current = resolveThemeColorSchemeFlags(themeColorSchemeRef.current);
        applyThemeColorScheme(resolveThemeColorScheme(
            resolveThemeGenerationSourceForScheme(themeColorSchemeRef.current),
            enabled && current.songThemeAutoGenerateEnabled,
        ));
        setStatusMsg({
            type: 'info',
            text: t('notifications.' + (enabled ? 'autoSwitchThemeOn' : 'autoSwitchThemeOff')),
        });
    };

    const handleSongThemeAutoGenerateChange = (enabled: boolean) => {
        applyThemeColorScheme(resolveThemeColorScheme(
            resolveThemeGenerationSourceForScheme(themeColorSchemeRef.current),
            enabled,
        ));
        setStatusMsg({
            type: 'info',
            text: t('notifications.' + (enabled ? 'autoGenerateThemeOn' : 'autoGenerateThemeOff')),
        });
    };

    const handleThemeGenerationSourceChange = (source: ThemeGenerationSource) => {
        const current = resolveThemeColorSchemeFlags(themeColorSchemeRef.current);
        applyThemeColorScheme(resolveThemeColorScheme(source, current.songThemeAutoGenerateEnabled));
        setStatusMsg({
            type: 'info',
            text: t(source === 'cover' ? 'notifications.themeSourceCover' : 'notifications.themeSourceAi'),
        });
    };

    const handleThemeColorSchemeChange = (scheme: ThemeColorScheme) => {
        if (scheme === themeColorSchemeRef.current) {
            return;
        }
        applyThemeColorScheme(scheme);
        setStatusMsg({
            type: 'success',
            text: t(scheme === 'always-ai'
                ? 'options.themeColorSchemeAlwaysAi'
                : scheme === 'prefer-ai'
                    ? 'options.themeColorSchemePreferAi'
                    : scheme === 'prefer-cover'
                        ? 'options.themeColorSchemePreferCover'
                        : 'options.themeColorSchemeAlwaysCover'),
        });
    };

    const restoreThemeFromLastAppliedPointer = async () => {
        const pointer = readStoredLastAppliedThemePointer();

        if (pointer === 'custom' && customTheme) {
            setBgMode('custom');
            return 'restored' as const;
        }

        if (pointer === 'ai') {
            const lastDualTheme = await getLastDualTheme();
            if (lastDualTheme) {
                applyDualTheme(lastDualTheme, { respectCustomPreference: false });
                return 'fallback-dual' as const;
            }

            const lastLegacyTheme = await getLastLegacyTheme();
            if (lastLegacyTheme) {
                applyLegacyTheme(lastLegacyTheme, { respectCustomPreference: false });
                return 'legacy' as const;
            }
        }

        setAiTheme(null);
        setLegacyTheme(null);
        setBgMode('default');
        return 'restored' as const;
    };

    const restoreCachedThemeForSong = async (
        songOrId: ThemeCacheSongKey | SongResult,
        options?: { allowLastUsedFallback?: boolean; preserveCurrentOnMiss?: boolean }
    ) => {
        if (!songThemeAutoSwitchEnabled) {
            if (options?.allowLastUsedFallback) {
                return restoreThemeFromLastAppliedPointer();
            }
            return 'restored' as const;
        }

        const cachedTheme = typeof songOrId === 'object'
            ? await getCachedThemeStateForSong(songOrId)
            : await getCachedThemeState(songOrId);
        const scheme = themeColorSchemeRef.current;
        const targetSong = typeof songOrId === 'object' ? songOrId : null;
        const targetKey = targetSong ? getPlaybackSongKey(targetSong) : songOrId;
        const shouldApply = () => {
            const latestSong = usePlaybackStore.getState().currentSong;
            const latestKey = latestSong ? getPlaybackSongKey(latestSong) : '__no_song__';
            return latestKey === targetKey;
        };
        const applyFallbackCover = async () => {
            const coverSong = targetSong ?? (shouldApply() ? usePlaybackStore.getState().currentSong : null);
            await applyCoverDerivedTheme(coverSong, shouldApply, 'fallback', false);
        };

        if (scheme === 'always-cover' || scheme === 'prefer-cover') {
            const cachedIsCover = cachedTheme.kind === 'dual' && isCoverDerivedDualTheme(cachedTheme.theme);
            if (cachedIsCover) {
                setCurrentSongHasLocalAiTheme(true);
                applyDualTheme(cachedTheme.theme, { respectCustomPreference: false });
                return 'dual' as const;
            }
            // Preferring the artwork uses it whenever there is one (or always, for the always-cover
            // scheme); with no artwork the prefer-cover scheme keeps an AI palette if one exists.
            if (coverUrl || scheme === 'always-cover') {
                await applyFallbackCover();
                return 'dual' as const;
            }
        }

        if (cachedTheme.kind === 'dual') {
            setCurrentSongHasLocalAiTheme(true);
            applyDualTheme(cachedTheme.theme, { respectCustomPreference: false });
            return 'dual' as const;
        }

        if (cachedTheme.kind === 'legacy') {
            setCurrentSongHasLocalAiTheme(true);
            applyLegacyTheme(cachedTheme.theme, { respectCustomPreference: false });
            return 'legacy' as const;
        }

        setCurrentSongHasLocalAiTheme(false);

        // AI-first (not always-AI) falls back to the artwork when the song has no AI palette yet.
        if (scheme === 'prefer-ai' && coverUrl) {
            await applyFallbackCover();
            return 'dual' as const;
        }

        if (options?.allowLastUsedFallback) {
            const lastDualTheme = await getLastDualTheme();
            if (lastDualTheme) {
                applyDualTheme(lastDualTheme, { respectCustomPreference: false });
                return 'fallback-dual' as const;
            }

            const lastLegacyTheme = await getLastLegacyTheme();
            if (lastLegacyTheme) {
                applyLegacyTheme(lastLegacyTheme, { respectCustomPreference: false });
                return 'legacy' as const;
            }
        }

        if (options?.preserveCurrentOnMiss ?? true) {
            return 'none' as const;
        }

        applyThemeFallback();
        return 'none' as const;
    };

    // Cover-derived theme: the no-AI path. Shared by the "cover" generation source the user can
    // pick and by the fallback taken when the AI call fails for a missing API key.
    const applyCoverDerivedTheme = async (
        currentSong: SongResult | null,
        shouldApply: () => boolean,
        origin: 'chosen' | 'fallback',
        notify: boolean,
    ): Promise<GenerateAIThemeResult> => {
        const coverColors = coverUrl ? await extractColors(coverUrl, 5) : [];
        const coverTheme = applyStoredAnimationIntensityToDualTheme(buildBuiltinDualTheme({ coverColors }));

        if (currentSong) {
            await saveToCache(`dual_theme_${getPlaybackSongKey(currentSong)}`, coverTheme);
        }

        if (!shouldApply()) {
            return { status: 'generated', applied: false };
        }

        if (currentSong) {
            setCurrentSongHasLocalAiTheme(true);
        }
        applyDualTheme(coverTheme);
        if (notify) {
            const customPreferred = bgMode === 'custom' && customTheme;
            setStatusMsg(origin === 'fallback'
                ? {
                    type: 'info',
                    text: customPreferred
                        ? t('notifications.aiThemeGeneratedCustomPreferred')
                        : t('status.aiFallbackThemeUsed'),
                }
                : {
                    type: 'success',
                    text: customPreferred
                        ? t('notifications.aiThemeUpdatedCustomPreferred')
                        : t('status.coverThemeApplied', {
                            themeName: getSelectedDualTheme(coverTheme, isDaylight).name,
                        }),
                });
        }

        return { status: 'generated', applied: true };
    };

    const generateAITheme = async (
        lyrics: LyricData | null,
        currentSong: SongResult | null,
        options: GenerateAIThemeOptions = {},
    ): Promise<GenerateAIThemeResult> => {
        const source = options.source ?? 'manual';
        const songKey = currentSong ? getPlaybackSongKey(currentSong) : '__no_song__';
        // Read playback at completion time, even before React has rendered the next song.
        // A late result may populate its own cache, but must not update another song's UI.
        const shouldApply = () => {
            const latestSong = usePlaybackStore.getState().currentSong;
            const latestSongKey = latestSong ? getPlaybackSongKey(latestSong) : '__no_song__';
            return latestSongKey === songKey && (options.shouldApply?.() ?? true);
        };
        if (themeGenerationSongKeysRef.current.has(songKey)) {
            return { status: 'skipped', reason: 'in-flight' };
        }

        themeGenerationSongKeysRef.current.add(songKey);
        beginThemeGeneration();
        // 自动生成不弹「正在生成」：它跟着歌曲在后台跑，用户没按任何按钮。
        if (options.source !== 'auto') setStatusMsg({ type: 'info', text: t('status.generatingTheme') });
        try {
            // The cover source never touches the model, so it also never needs a lyric prompt:
            // an instrumental with no title still gets a theme from its artwork.
            if (themeGenerationSource === 'cover') {
                return await applyCoverDerivedTheme(
                    currentSong,
                    shouldApply,
                    'chosen',
                    source !== 'auto',
                );
            }

            const allText = lyrics?.lines.map(line => line.fullText).join('\n').trim() || '';
            const songTitle = currentSong?.name?.trim() || lyrics?.title?.trim() || '';
            const isPureMusic = Boolean(currentSong?.isPureMusic) || isPureMusicLyricText(allText);
            const promptText = (isPureMusic ? songTitle : allText) || allText;

            if (!promptText) {
                if (source === 'manual') {
                    setStatusMsg({ type: 'error', text: t('status.themeGenerationFailed') });
                }
                return { status: 'skipped', reason: 'empty-prompt' };
            }

            const dualTheme = await generateThemeFromLyrics(promptText, {
                isPureMusic,
                songTitle: songTitle || undefined,
            });
            const normalizedDualTheme = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(dualTheme));
            if (currentSong) {
                await saveToCache(`dual_theme_${getPlaybackSongKey(currentSong)}`, normalizedDualTheme);
            }

            if (!shouldApply()) {
                return { status: 'generated', applied: false };
            }

            if (currentSong) {
                setCurrentSongHasLocalAiTheme(true);
            }
            applyDualTheme(normalizedDualTheme);

            const selectedTheme = getSelectedDualTheme(normalizedDualTheme, isDaylight);
            // 自动生成同样不弹成功提示：主题已经生效，用户会在画面上看到，不需要一条叠加的通知。
            if (options.source !== 'auto') {
                setStatusMsg({
                    type: 'success',
                    text: bgMode === 'custom' && customTheme
                        ? t('notifications.aiThemeUpdatedCustomPreferred')
                        : t('status.themeApplied', { themeName: selectedTheme.name }),
                });
            }

            return { status: 'generated', applied: true };
        } catch (error: unknown) {
            console.error(error);
            if (isMissingAiApiKeyError(error) || themeColorSchemeRef.current === 'always-ai') {
                return await applyCoverDerivedTheme(
                    currentSong,
                    shouldApply,
                    'fallback',
                    source !== 'auto',
                );
            }

            if (shouldApply()) {
                setStatusMsg({ type: 'error', text: t('status.themeGenerationFailed') });
            }
            return { status: 'failed' };
        } finally {
            themeGenerationSongKeysRef.current.delete(songKey);
            endThemeGeneration();
        }
    };

    const setThemeWithStoredIntensity = (nextTheme: Theme) => {
        if (isThemeAnimationIntensity(nextTheme.animationIntensity)) {
            saveStoredAnimationIntensity(nextTheme.animationIntensity);
        }
        setTheme(currentTheme => applyStoredAnimationIntensityToTheme(
            applyAnimationIntensityChange(currentTheme, nextTheme),
        ));
    };

    // Every one of these is invoked from an event, an effect or async work - never read during
    // render for its identity - so a permanent identity is safe here and is what lets the five
    // build*Model memos in App.tsx hold. Before this they changed on every render of this hook,
    // which cascaded into playSong and from there into all four view models.
    const actions = useStableCallbacks({
        setTheme: setThemeWithStoredIntensity,
        setAiTheme,
        setBgMode,
        handleToggleDaylight,
        handleBgModeChange,
        handleResetTheme,
        applyDefaultTheme,
        applyDualTheme,
        applyLegacyTheme,
        applyThemeFallback,
        restoreCachedThemeForSong,
        generateAITheme,
        getThemeParkSeedTheme,
        saveCustomDualTheme,
        saveEditedAiDualTheme,
        applyCustomTheme,
        handleCustomThemePreferenceChange,
        handleSongThemeAutoSwitchChange,
        handleSongThemeAutoGenerateChange,
        handleThemeGenerationSourceChange,
        handleThemeColorSchemeChange,
    });

    return {
        theme: visibleTheme,
        songThemePair,
        aiTheme,
        customTheme,
        hasCustomTheme: Boolean(customTheme),
        themeSourceModel,
        isCustomThemePreferred,
        songThemeAutoSwitchEnabled,
        songThemeAutoGenerateEnabled,
        themeGenerationSource,
        themeColorScheme,
        bgMode,
        isGeneratingTheme,
        ...actions,
    };
}
