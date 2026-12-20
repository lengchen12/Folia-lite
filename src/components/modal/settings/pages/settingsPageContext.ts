import { createContext, useContext } from 'react';
import type React from 'react';
import type { ReplayGainMode, ThemeMode } from '../../../../types';
import type { ThemeColorScheme, ThemeGenerationSource } from '../../../../services/themePreferences';
import type { ConfigThemeControls } from './storage/visualConfigTransfer';

// src/components/modal/settings/pages/settingsPageContext.ts
// What a settings page gets from the dialog. A setting that lives in a store is read from its store
// by the page itself; this carries only what the dialog or the app shell holds: theme state that is
// not in a store, the dialogs a row opens, and the state the dialog keeps while it is open.

/** The kinds of data the app keeps on disk, each of which can be cleared on its own. */
export type CacheCategory = 'playlist' | 'lyrics' | 'cover' | 'media' | 'analysis' | 'volumeBalance';

/** A provider key the desktop app keeps in its main process. */
export type AiApiKeyName = 'GEMINI_API_KEY' | 'OPENAI_API_KEY';

/** The desktop app's settings file, as far as the settings dialog reads and writes it. */
export type ElectronSettingsState = {
    /** Drafts of a replacement key: a saved key never reaches the renderer. */
    GEMINI_API_KEY: string;
    GEMINI_API_MODEL: string;
    AI_PROVIDER_PRESET: string;
    OPENAI_API_KEY: string;
    OPENAI_API_URL: string;
    OPENAI_API_MODEL: string;
    OPENAI_API_TEMPERATURE: string;
    OPENAI_API_STREAM: boolean;
    AI_PROVIDER: string;
    USE_SYSTEM_PROXY_FOR_AI: boolean;
    /** The instructions the user rewrote, by AI task; absent means the built-in text. */
    AI_PROMPT_OVERRIDES?: Record<string, string>;
    STAGE_MODE_SOURCE: string;
};

export type SettingsPageContextValue = {
    /** Running in the desktop app. */
    isElectron: boolean;
    /** Theme state and actions that the app shell owns. */
    themeControls: {
        bgMode: ThemeMode;
        hasCustomTheme: boolean;
        isCustomThemePreferred: boolean;
        songThemeAutoSwitchEnabled: boolean;
        songThemeAutoGenerateEnabled: boolean;
        themeGenerationSource: ThemeGenerationSource;
        themeColorScheme: ThemeColorScheme;
        /** Whether the AI provider has a saved key; without one the AI source cannot be chosen. */
        aiApiKeyStatus: 'loading' | 'configured' | 'missing';
        onApplyDefaultTheme: () => void;
        onApplyCustomTheme: () => void;
        onToggleCustomThemePreferred: (enabled: boolean) => void;
        onToggleSongThemeAutoSwitch: (enabled: boolean) => void;
        onToggleSongThemeAutoGenerate: (enabled: boolean) => void;
        onChangeThemeGenerationSource: (source: ThemeGenerationSource) => void;
        onChangeThemeColorScheme: (scheme: ThemeColorScheme) => void;
    };
    /** Opens the lyric animation workbench over the dialog. */
    onOpenVisPlayground: () => void;
    /** Opens the theme colour editor over the dialog. */
    onOpenThemePark: () => void;
    /** Opens the scene window over the dialog. */
    onOpenSceneWindow: () => void;
    onToggleTransparentPlayerBackground: (enabled: boolean) => void;
    /**
     * State the dialog itself holds (the desktop app's settings file, the Navidrome form, cache
     * sizes) and what the app shell hands it, grouped by the page that first read it. It holds
     * only keys a page reads.
     */
    viewProps: {
        /** The app shell's theme state and actions that a config of the visual settings carries. */
        appearance: ConfigThemeControls;
        /** Playback state the app shell owns, and the two lyric dialogs the dialog opens. */
        playback: {
            onAudioOutputDeviceChange: (deviceId: string) => Promise<boolean> | boolean;
            onOpenGlobalLyricOffsetSettings: () => void;
            onOpenLyricFilterSettings: () => void;
            replayGainMode: ReplayGainMode;
            onReplayGainModeChange: (mode: ReplayGainMode) => void;
        };
        /** What the app keeps on disk: the sizes the dialog measured, and clearing one kind. */
        storage: {
            cacheDirectory: string;
            cacheDirectoryIsDefault: boolean;
            cacheDirectoryStatus: 'idle' | 'choosing';
            cacheSizes: Record<CacheCategory, string>;
            /** The kind being cleared now. */
            isCleaning: CacheCategory | null;
            mediaCount: number;
            onChooseCacheDirectory: () => void;
            onClear: (category: CacheCategory) => void;
            onClearBrowserCache: () => void;
        };
        desktop: {
            /** The desktop app's settings file, as the dialog holds it while it is open. */
            model: {
                electronSaveStatus: 'idle' | 'saving' | 'saved';
                electronSettings: ElectronSettingsState;
                /** Removes a saved key from the main process at once. */
                onClearAiApiKey: (key: AiApiKeyName) => Promise<void> | void;
                onSaveElectronSettings: () => Promise<void> | void;
                /** Which provider keys the main process has saved. */
                savedAiApiKeys: Record<AiApiKeyName, boolean>;
                /** The endpoint the saved OpenAI-compatible key is sent to, and only to. */
                savedOpenAIKeyEndpoint: string | null;
                setElectronSettings: React.Dispatch<React.SetStateAction<ElectronSettingsState>>;
            };
            preferences: {
                openPlayerOnLaunch: boolean;
                onToggleOpenPlayerOnLaunch: (enabled: boolean) => void;
            };
        };
    };
};

export const SettingsPageContext = createContext<SettingsPageContextValue | null>(null);

export const useSettingsPage = (): SettingsPageContextValue => {
    const value = useContext(SettingsPageContext);
    if (!value) {
        throw new Error('[Settings] A settings page was rendered outside the settings dialog.');
    }
    return value;
};
