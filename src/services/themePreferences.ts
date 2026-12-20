import { DualTheme, Theme } from '../types';
import { readStoredString, setStoredString } from '../stores/storagePrimitives';

// Shared helpers for persisted theme preferences and applied theme selection.

export type ThemeAnimationIntensity = Theme['animationIntensity'];
// Where a song theme comes from: the AI model reading the lyrics, or the cover's own palette.
export type ThemeGenerationSource = 'ai' | 'cover';
export type ThemeColorScheme = 'always-ai' | 'prefer-ai' | 'prefer-cover' | 'always-cover';
export type LastAppliedThemePointer = 'default' | 'ai' | 'custom';
export type ThemePreferenceSwitchState = {
    isCustomThemePreferred: boolean;
    songThemeAutoSwitchEnabled: boolean;
    songThemeAutoGenerateEnabled: boolean;
};

const THEME_ANIMATION_INTENSITY_KEY = 'theme_animation_intensity';
const THEME_GENERATION_SOURCE_KEY = 'theme_generation_source';
const THEME_AUTO_SWITCH_KEY = 'theme_auto_switch_enabled';
const THEME_AUTO_GENERATE_KEY = 'theme_auto_generate_enabled';
const LAST_APPLIED_THEME_POINTER_KEY = 'last_applied_theme_pointer';
const THEME_COLOR_SCHEME_KEY = 'theme_color_scheme';

const isBrowser = () => typeof window !== 'undefined';

export const isThemeAnimationIntensity = (value: unknown): value is ThemeAnimationIntensity => (
    value === 'calm' || value === 'normal' || value === 'chaotic'
);

const isLastAppliedThemePointer = (value: unknown): value is LastAppliedThemePointer => (
    value === 'default' || value === 'ai' || value === 'custom'
);

export const isThemeGenerationSource = (value: unknown): value is ThemeGenerationSource => (
    value === 'ai' || value === 'cover'
);

export const isThemeColorScheme = (value: unknown): value is ThemeColorScheme => (
    value === 'always-ai' || value === 'prefer-ai' || value === 'prefer-cover' || value === 'always-cover'
);

export const readStoredThemeGenerationSource = (): ThemeGenerationSource => {
    if (!isBrowser()) {
        return 'ai';
    }

    const storedValue = window.localStorage.getItem(THEME_GENERATION_SOURCE_KEY);
    return isThemeGenerationSource(storedValue) ? storedValue : 'ai';
};

export const saveStoredThemeGenerationSource = (value: ThemeGenerationSource) => {
    if (!isBrowser()) {
        return;
    }

    window.localStorage.setItem(THEME_GENERATION_SOURCE_KEY, value);
};

export const resolveThemeColorSchemeFlags = (scheme: ThemeColorScheme): ThemePreferenceSwitchState => ({
    isCustomThemePreferred: false,
    songThemeAutoSwitchEnabled: true,
    songThemeAutoGenerateEnabled: scheme === 'always-ai' || scheme === 'always-cover',
});

export const resolveThemeGenerationSourceForScheme = (scheme: ThemeColorScheme): ThemeGenerationSource => (
    scheme === 'always-ai' || scheme === 'prefer-ai' ? 'ai' : 'cover'
);

export const resolveThemeColorScheme = (
    source: ThemeGenerationSource,
    autoGenerate: boolean,
): ThemeColorScheme => {
    if (autoGenerate) {
        return source === 'cover' ? 'always-cover' : 'always-ai';
    }
    return source === 'cover' ? 'prefer-cover' : 'prefer-ai';
};

export const readStoredThemeColorScheme = (): ThemeColorScheme => {
    if (!isBrowser()) {
        return 'prefer-ai';
    }
    const stored = readStoredString(THEME_COLOR_SCHEME_KEY);
    if (isThemeColorScheme(stored)) {
        return stored;
    }
    return resolveThemeColorScheme(
        readStoredThemeGenerationSource(),
        readStoredThemeAutoSwitchEnabled() && readStoredThemeAutoGenerateEnabled(),
    );
};

export const saveStoredThemeColorScheme = (scheme: ThemeColorScheme) => {
    if (!isBrowser()) {
        return;
    }
    setStoredString(THEME_COLOR_SCHEME_KEY, scheme);
};

export const isCoverDerivedDualTheme = (dualTheme: Pick<DualTheme, 'light' | 'dark'> | null | undefined): boolean => {
    if (!dualTheme) {
        return false;
    }
    return dualTheme.light.provider === 'Built-in' || dualTheme.dark.provider === 'Built-in';
};

export const readStoredAnimationIntensity = (): ThemeAnimationIntensity => {
    if (!isBrowser()) {
        return 'normal';
    }

    const storedValue = window.localStorage.getItem(THEME_ANIMATION_INTENSITY_KEY);
    return isThemeAnimationIntensity(storedValue) ? storedValue : 'normal';
};

export const saveStoredAnimationIntensity = (value: ThemeAnimationIntensity) => {
    if (!isBrowser()) {
        return;
    }

    window.localStorage.setItem(THEME_ANIMATION_INTENSITY_KEY, value);
};

export const applyStoredAnimationIntensityToTheme = (theme: Theme): Theme => ({
    ...theme,
    animationIntensity: readStoredAnimationIntensity(),
});

export const applyStoredAnimationIntensityToDualTheme = (dualTheme: DualTheme): DualTheme => ({
    light: applyStoredAnimationIntensityToTheme(dualTheme.light),
    dark: applyStoredAnimationIntensityToTheme(dualTheme.dark),
});

export const readStoredThemeAutoSwitchEnabled = () => {
    if (!isBrowser()) {
        return true;
    }

    return window.localStorage.getItem(THEME_AUTO_SWITCH_KEY) !== 'false';
};

export const saveStoredThemeAutoSwitchEnabled = (enabled: boolean) => {
    if (!isBrowser()) {
        return;
    }

    window.localStorage.setItem(THEME_AUTO_SWITCH_KEY, String(enabled));
};

export const readStoredThemeAutoGenerateEnabled = () => {
    if (!isBrowser()) {
        return false;
    }

    return window.localStorage.getItem(THEME_AUTO_GENERATE_KEY) === 'true';
};

export const saveStoredThemeAutoGenerateEnabled = (enabled: boolean) => {
    if (!isBrowser()) {
        return;
    }

    window.localStorage.setItem(THEME_AUTO_GENERATE_KEY, String(enabled));
};

export const resolveCustomThemePreferenceChange = (
    state: ThemePreferenceSwitchState,
    enabled: boolean,
): ThemePreferenceSwitchState => (
    enabled
        ? {
            isCustomThemePreferred: true,
            songThemeAutoSwitchEnabled: false,
            songThemeAutoGenerateEnabled: false,
        }
        : {
            ...state,
            isCustomThemePreferred: false,
        }
);

export const resolveSongThemeAutoSwitchChange = (
    state: ThemePreferenceSwitchState,
    enabled: boolean,
): ThemePreferenceSwitchState => (
    enabled
        ? {
            ...state,
            isCustomThemePreferred: false,
            songThemeAutoSwitchEnabled: true,
        }
        : {
            ...state,
            songThemeAutoSwitchEnabled: false,
            songThemeAutoGenerateEnabled: false,
        }
);

export const resolveSongThemeAutoGenerateChange = (
    state: ThemePreferenceSwitchState,
    enabled: boolean,
): ThemePreferenceSwitchState => (
    enabled
        ? {
            ...state,
            isCustomThemePreferred: false,
            songThemeAutoSwitchEnabled: true,
            songThemeAutoGenerateEnabled: true,
        }
        : {
            ...state,
            songThemeAutoGenerateEnabled: false,
        }
);

export const readStoredLastAppliedThemePointer = (): LastAppliedThemePointer => {
    if (!isBrowser()) {
        return 'default';
    }

    const storedValue = window.localStorage.getItem(LAST_APPLIED_THEME_POINTER_KEY);
    return isLastAppliedThemePointer(storedValue) ? storedValue : 'default';
};

export const saveStoredLastAppliedThemePointer = (pointer: LastAppliedThemePointer) => {
    if (!isBrowser()) {
        return;
    }

    window.localStorage.setItem(LAST_APPLIED_THEME_POINTER_KEY, pointer);
};
