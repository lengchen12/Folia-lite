import type React from 'react';
import type { MotionValue } from 'framer-motion';
import type SettingsModal from '../../modal/SettingsModal';
import type { DualTheme, LyricData, ReplayGainMode } from '../../../types';
import type { useThemeController } from '../../../hooks/useThemeController';
import type { SettingsModalState } from '../../../stores/useSettingsModalStore';
import type { LyricApiStatus } from '../../../types/lyricApi';
import { closeSettings } from '../../../stores/useSettingsModalStore';

// src/components/app/dialogs/buildSettingsDialogModel.ts

type SettingsDialogProps = React.ComponentProps<typeof SettingsModal>;
type ThemeController = ReturnType<typeof useThemeController>;

// What this file can read for itself, so the caller never names it. See useSettingsDialogModel.
type SettingsDialogAmbient = {
    state: SettingsModalState;
    currentSongTitle?: string | null;
    currentLyrics: LyricData | null;
    lyricCurrentTime: MotionValue<number>;
    activePlaybackContext: 'main' | 'stage';
    replayGainMode: ReplayGainMode;
};

export type SettingsDialogDeps = {
    themeController: ThemeController;
    themeParkInitialTheme: DualTheme;
    loadLyricFilterPreview: () => Promise<LyricData | null>;
    onSaveLyricFilterPattern: SettingsDialogProps['onSaveLyricFilterPattern'];
    onAudioOutputDeviceChange: (deviceId: string) => Promise<boolean> | boolean;
    onReplayGainModeChange: (mode: ReplayGainMode) => void;
    onToggleTransparentPlayerBackground: (enabled: boolean) => Promise<void> | void;
    lyricApiStatus?: LyricApiStatus | null;
    setLyricApiEnabled?: (enabled: boolean) => Promise<LyricApiStatus>;
};

type BuildSettingsDialogModelParams = SettingsDialogAmbient & SettingsDialogDeps;

// Builds the global settings dialog props without tying the modal to Home.
export const buildSettingsDialogModel = ({
    state,
    themeController,
    themeParkInitialTheme,
    currentSongTitle,
    loadLyricFilterPreview,
    onSaveLyricFilterPattern,
    currentLyrics,
    lyricCurrentTime,
    onAudioOutputDeviceChange,
    replayGainMode,
    onReplayGainModeChange,
    onToggleTransparentPlayerBackground,
}: BuildSettingsDialogModelParams): SettingsDialogProps | null => {
    if (!state.isOpen) {
        return null;
    }

    return {
        theme: themeController.theme,
        bgMode: themeController.bgMode,
        onApplyDefaultTheme: themeController.applyDefaultTheme,
        hasCustomTheme: themeController.hasCustomTheme,
        themeParkInitialTheme,
        isCustomThemePreferred: themeController.isCustomThemePreferred,
        songThemeAutoSwitchEnabled: themeController.songThemeAutoSwitchEnabled,
        songThemeAutoGenerateEnabled: themeController.songThemeAutoGenerateEnabled,
        onSaveCustomTheme: themeController.saveCustomDualTheme,
        onSaveAiTheme: themeController.saveEditedAiDualTheme,
        onApplyCustomTheme: themeController.applyCustomTheme,
        onToggleCustomThemePreferred: themeController.handleCustomThemePreferenceChange,
        onToggleSongThemeAutoSwitch: themeController.handleSongThemeAutoSwitchChange,
        onToggleSongThemeAutoGenerate: themeController.handleSongThemeAutoGenerateChange,
        themeGenerationSource: themeController.themeGenerationSource,
        onChangeThemeGenerationSource: themeController.handleThemeGenerationSourceChange,
        themeColorScheme: themeController.themeColorScheme,
        onChangeThemeColorScheme: themeController.handleThemeColorSchemeChange,
        currentSongTitle,
        loadLyricFilterPreview,
        onSaveLyricFilterPattern,
        currentLyrics,
        lyricCurrentTime,
        onAudioOutputDeviceChange,
        replayGainMode,
        onReplayGainModeChange,
        onToggleTransparentPlayerBackground,
        initialTab: state.initialTab,
        initialSubview: state.initialSubview ?? null,
        initialVisualizerSection: state.initialVisualizerSection ?? null,
        initialAnchor: state.initialAnchor ?? null,
        onClose: closeSettings,
        aiTheme: themeController.aiTheme,
        customTheme: themeController.customTheme,
    };
};
