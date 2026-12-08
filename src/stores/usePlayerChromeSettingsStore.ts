// src/stores/usePlayerChromeSettingsStore.ts
// What the player page shows around the lyrics: the progress bar, the back and track-switch
// buttons, the titlebar, the transparent background and the auto-hide behaviour.
//
// Split out of useSettingsUiStore.
//
// @note 这里除 player_header_blur 以外的设置（播放页控件、标题栏、鼠标指针、透明背景、系统材质）是用户明确决定
// 「不进外观配置导入导出」的（2026-11-08）：配置码也用于 web 版 OBS 链接，只加 OBS 页面看得到的，
// OBS 页面隐藏了这些控件。不要按 settings-feature-integration「视觉设置必须进
// buildCurrentConfig / compressConfig / decompressConfig / validKeys / handleImportConfig」的规则把它们补进短码或 JSON。

import { create } from 'zustand';
import i18n from '../i18n/config';
import {
    DEFAULT_PLAYER_CONTROL_SLOTS,
    PLAYER_CONTROL_SLOT_COUNT,
    isPlayerControlSlotActionId,
    isPlayerControlSlots,
    normalizePlayerControlSlots,
    normalizePlayerControlTitleSlots,
    DEFAULT_PLAYER_CONTROL_TITLE_SLOTS,
    PLAYER_CONTROL_TITLE_SLOT_COUNT,
    type PlayerControlTitleSlots,
    type PlayerControlSlotActionId,
    type PlayerControlSlots,
} from '../types/playerControlSlots';
import { PLAYER_BOTTOM_BAR_BASE_OFFSET_PX } from '../utils/playerBottomBarLayout';
import { getStoredBoolean, setStoredBoolean, getStoredString, setStoredString } from './storagePrimitives';
import { setStatusMessage } from './useStatusMessageStore';

const PLAYER_BOTTOM_BAR_OFFSET_STORAGE_KEY = 'player_bottom_bar_offset';
/** 6 个槽位的顺序，一个 JSON 数组。发布后不要改名。 */
const PLAYER_CONTROL_SLOTS_STORAGE_KEY = 'player_control_slots_v2';
/** 旧合同：两个可换槽位，只在迁移时读一次。 */
const LEGACY_PLAYER_CONTROL_SLOT_PRIMARY_KEY = 'player_control_slot_primary';
const LEGACY_PLAYER_CONTROL_SLOT_SECONDARY_KEY = 'player_control_slot_secondary';
/** 标题旁那 4 颗的顺序，一个 JSON 数组。发布后不要改名。 */
const PLAYER_CONTROL_TITLE_SLOTS_STORAGE_KEY = 'player_control_title_slots_v2';
/** 上一版标题槽位存档（只有 2 颗）：读出来补成 4 颗，不再写入。 */
const LEGACY_PLAYER_CONTROL_TITLE_SLOTS_STORAGE_KEY = 'player_control_title_slots_v1';
/** 悬浮胶囊的液态玻璃开关，默认开。发布后不要改名。 */

/** All platforms default to the right; explicit choices are kept and malformed values ignored. */
const readTitlebarSide = (): 'left' | 'right' => {
    const fallback = 'right';
    const value = getStoredString('window_titlebar_side', fallback);
    return value === 'left' || value === 'right' ? value : fallback;
};

/** Reads the persisted lower-bounded offset; the viewport-dependent upper bound is applied by consumers. */
const readStoredPlayerBottomBarOffset = (): number => {
    if (typeof window === 'undefined') {
        return PLAYER_BOTTOM_BAR_BASE_OFFSET_PX;
    }

    const parsed = parseFloat(getStoredString(PLAYER_BOTTOM_BAR_OFFSET_STORAGE_KEY, ''));
    if (!Number.isFinite(parsed)) {
        return PLAYER_BOTTOM_BAR_BASE_OFFSET_PX;
    }

    return Math.max(PLAYER_BOTTOM_BAR_BASE_OFFSET_PX, Math.round(parsed));
};

const readLegacyPlayerControlSlot = (key: string): PlayerControlSlotActionId | null => {
    if (typeof window === 'undefined') {
        return null;
    }

    const saved = getStoredString(key, '');
    return isPlayerControlSlotActionId(saved) ? saved : null;
};

/**
 * 读那八格。旧合同的两颗按钮（primary/secondary）现在归标题旁那两颗，
 * 不再往八格里塞——两套位置各管各的，默认值也不重复。
 * 早先存的是六格（同一个 v2 键）：补上新增的两格默认值，别整份丢掉。
 */
const readPlayerControlSlots = (): PlayerControlSlots => {
    if (typeof window === 'undefined') {
        return DEFAULT_PLAYER_CONTROL_SLOTS;
    }

    const saved = getStoredString(PLAYER_CONTROL_SLOTS_STORAGE_KEY, '');
    if (saved !== '') {
        try {
            const parsed: unknown = JSON.parse(saved);
            if (isPlayerControlSlots(parsed)) {
                return parsed;
            }
            if (Array.isArray(parsed)) {
                return normalizePlayerControlSlots(parsed);
            }
        } catch {
            // 坏存档按没有存档处理：宁可回到默认，也不要让播放条整条渲染不出来。
        }
    }

    return DEFAULT_PLAYER_CONTROL_SLOTS;
};

/**
 * 读标题旁那 4 颗：先看 v2 键，再搬 v1 键里的 2 颗，最后才搬旧合同的 primary/secondary。
 *
 * 迁移只读不写：没动过设置就一直用旧选择，动了以后写 v2 键，旧键不再被读。
 * v1 的 2 颗会按默认池补成 4 颗（补上来的是「点赞 / 点踩」），不整份丢掉。
 */
const readPlayerControlTitleSlots = (): PlayerControlTitleSlots => {
    if (typeof window === 'undefined') {
        return DEFAULT_PLAYER_CONTROL_TITLE_SLOTS;
    }

    for (const key of [PLAYER_CONTROL_TITLE_SLOTS_STORAGE_KEY, LEGACY_PLAYER_CONTROL_TITLE_SLOTS_STORAGE_KEY]) {
        const saved = getStoredString(key, '');
        if (saved === '') {
            continue;
        }
        try {
            const parsed: unknown = JSON.parse(saved);
            if (Array.isArray(parsed)) {
                return normalizePlayerControlTitleSlots(parsed);
            }
        } catch {
            // 坏存档按没有存档处理：宁可回到默认，也不要让标题旁那几颗画不出来。
        }
    }

    const slots = [...DEFAULT_PLAYER_CONTROL_TITLE_SLOTS] as PlayerControlSlotActionId[];
    const legacyPrimary = readLegacyPlayerControlSlot(LEGACY_PLAYER_CONTROL_SLOT_PRIMARY_KEY);
    const legacySecondary = readLegacyPlayerControlSlot(LEGACY_PLAYER_CONTROL_SLOT_SECONDARY_KEY);
    if (legacyPrimary !== null) {
        slots[0] = legacyPrimary;
    }
    if (legacySecondary !== null) {
        slots[1] = legacySecondary;
    }
    return slots as unknown as PlayerControlTitleSlots;
};

const writePlayerControlTitleSlots = (slots: PlayerControlTitleSlots) => {
    if (typeof window === 'undefined') {
        return;
    }

    setStoredString(PLAYER_CONTROL_TITLE_SLOTS_STORAGE_KEY, JSON.stringify(slots));
};

const writePlayerControlSlots = (slots: PlayerControlSlots) => {
    if (typeof window === 'undefined') {
        return;
    }

    setStoredString(PLAYER_CONTROL_SLOTS_STORAGE_KEY, JSON.stringify(slots));
};

export type PlayerChromeSettingsState = {
    hidePlayerProgressBar: boolean;
    /** A small notch in the progress bar where the chorus starts, for lyrics whose source marked it. */
    progressBarChorusMarker: boolean;
    playerBottomBarOffset: number;
    playerControlSlots: PlayerControlSlots;
    /** 标题右侧那两颗。 */
    playerControlTitleSlots: PlayerControlTitleSlots;
    hidePlayerRightPanelButton: boolean;
    alwaysShowPlayerBackButton: boolean;
    alwaysShowTrackSwitchButtons: boolean;
    alwaysShowMainWindowTitlebar: boolean;
    /** A frosted bar behind the window titlebar on the player page, so its buttons read over any picture. */
    playerHeaderBlur: boolean;
    /** 「上一首」是否沿用「过 3 秒回本曲开头」的老手感（默认关）。 */
    prevRestartsTrack: boolean;
    titlebarSide: 'left' | 'right';
    handleSetTitlebarSide: (side: 'left' | 'right') => void;
    hideFullscreenButton: boolean;
    useNativeMacFullscreenButton: boolean;
    useNativeMacTrafficLights: boolean;
    transparentPlayerBackground: boolean;
    enablePlayerPageNativeBlur: boolean;
    autoHidePlayerChrome: boolean;
    /** 悬浮胶囊的液态玻璃（折射）；关掉退回普通模糊。 */
    autoHideCursorWithPlayerChrome: boolean;
    hideCursorWhenIdle: boolean;
    setTransparentPlayerBackgroundFromSystem: (enabled: boolean) => void;
    handleTogglePlayerPageNativeBlur: (enable: boolean) => void;
    handleToggleHidePlayerProgressBar: (enable: boolean) => void;
    handleToggleProgressBarChorusMarker: (enable: boolean) => void;
    handleSetPlayerBottomBarOffset: (offsetPx: number) => void;
    /** 把第 index 格换成 actionId；该动作已在别的格子时两格互换（同一动作只放一颗）。 */
    handleSetPlayerControlSlot: (index: number, actionId: PlayerControlSlotActionId) => void;
    handleResetPlayerControlSlots: () => void;
    handleSetPlayerControlTitleSlot: (index: number, actionId: PlayerControlSlotActionId) => void;
    handleResetPlayerControlTitleSlots: () => void;
    handleToggleHidePlayerRightPanelButton: (enable: boolean) => void;
    handleToggleAlwaysShowPlayerBackButton: (enable: boolean) => void;
    handleToggleAlwaysShowTrackSwitchButtons: (enable: boolean) => void;
    handleToggleAlwaysShowMainWindowTitlebar: (enable: boolean) => void;
    handleTogglePlayerHeaderBlur: (enable: boolean) => void;
    handleTogglePrevRestartsTrack: (enable: boolean) => void;
    handleToggleHideFullscreenButton: (enable: boolean) => void;
    handleToggleNativeMacFullscreenButton: (enable: boolean) => void;
    handleToggleNativeMacTrafficLights: (enable: boolean) => void;
    handleToggleTransparentPlayerBackground: (enable: boolean) => void;
    handleWallpaperTransparentRefused: () => void;
    handleToggleAutoHidePlayerChrome: (enable: boolean) => void;
    handleToggleAutoHideCursorWithPlayerChrome: (enable: boolean) => void;
    handleToggleHideCursorWhenIdle: (enable: boolean) => void;
};

export const usePlayerChromeSettingsStore = create<PlayerChromeSettingsState>((set, get) => ({
    hidePlayerProgressBar: getStoredBoolean('hide_player_progress_bar', false),
    progressBarChorusMarker: getStoredBoolean('progress_bar_chorus_marker', true),
    playerBottomBarOffset: readStoredPlayerBottomBarOffset(),
    playerControlSlots: readPlayerControlSlots(),
    playerControlTitleSlots: readPlayerControlTitleSlots(),
    hidePlayerRightPanelButton: getStoredBoolean('hide_player_right_panel_button', false),
    alwaysShowPlayerBackButton: getStoredBoolean('always_show_player_back_button', false),
    alwaysShowTrackSwitchButtons: getStoredBoolean('always_show_track_switch_buttons', false),
    alwaysShowMainWindowTitlebar: getStoredBoolean('always_show_main_window_titlebar', false),
    playerHeaderBlur: getStoredBoolean('player_header_blur', false),
    prevRestartsTrack: getStoredBoolean('prev_restarts_track', false),
    titlebarSide: readTitlebarSide(),
    handleSetTitlebarSide: (side) => {
        setStoredString('window_titlebar_side', side);
        set({ titlebarSide: side });
    },
    hideFullscreenButton: getStoredBoolean('hide_fullscreen_button', false),
    useNativeMacFullscreenButton: getStoredBoolean('use_native_mac_fullscreen_button', false),
    useNativeMacTrafficLights: getStoredBoolean('use_native_mac_traffic_lights', false),
    transparentPlayerBackground: getStoredBoolean('transparent_player_background', false),
    enablePlayerPageNativeBlur: getStoredBoolean('enable_player_page_native_blur', false),
    autoHidePlayerChrome: getStoredBoolean('auto_hide_player_chrome', false),
    // Rides the chrome auto-hide clock rather than owning one: the cursor goes away with the
    // controls it would have clicked. Opt-out, so auto-hide can keep the pointer if wanted.
    autoHideCursorWithPlayerChrome: getStoredBoolean('auto_hide_cursor_with_player_chrome', true),
    hideCursorWhenIdle: getStoredBoolean('hide_cursor_when_idle', false),
    setTransparentPlayerBackgroundFromSystem: (enabled) => {
        setStoredBoolean('transparent_player_background', enabled);
        set({ transparentPlayerBackground: enabled });
    },
    handleTogglePlayerPageNativeBlur: (enable) => {
        setStoredBoolean('enable_player_page_native_blur', enable);
        set({ enablePlayerPageNativeBlur: enable });
        if (window.electron?.saveSettings) {
            void window.electron.saveSettings('enable_player_page_native_blur', enable);
        }
    },
    handleToggleAutoHidePlayerChrome: (enabled: boolean) => {
        setStoredBoolean('auto_hide_player_chrome', enabled);
        set({ autoHidePlayerChrome: enabled });
    },
    handleToggleAutoHideCursorWithPlayerChrome: (enable) => {
        setStoredBoolean('auto_hide_cursor_with_player_chrome', enable);
        set({ autoHideCursorWithPlayerChrome: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'cursorAutoHideOn' : 'cursorAutoHideOff')),
        });
    },
    handleToggleHideCursorWhenIdle: (enable) => {
        setStoredBoolean('hide_cursor_when_idle', enable);
        set({ hideCursorWhenIdle: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'cursorIdleHideOn' : 'cursorIdleHideOff')),
        });
    },
    handleToggleHidePlayerProgressBar: (enable) => {
        setStoredBoolean('hide_player_progress_bar', enable);
        set({ hidePlayerProgressBar: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'progressBarHidden' : 'progressBarShown')),
        });
    },
    handleToggleProgressBarChorusMarker: (enable) => {
        setStoredBoolean('progress_bar_chorus_marker', enable);
        set({ progressBarChorusMarker: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'progressBarChorusMarkerOn' : 'progressBarChorusMarkerOff')),
        });
    },
    handleSetPlayerBottomBarOffset: (offsetPx) => {
        const next = Number.isFinite(offsetPx)
            ? Math.max(PLAYER_BOTTOM_BAR_BASE_OFFSET_PX, Math.round(offsetPx))
            : PLAYER_BOTTOM_BAR_BASE_OFFSET_PX;
        if (typeof window !== 'undefined') {
            setStoredString(PLAYER_BOTTOM_BAR_OFFSET_STORAGE_KEY, String(next));
        }
        set({ playerBottomBarOffset: next });
    },
    handleSetPlayerControlSlot: (index, actionId) => {
        if (!isPlayerControlSlotActionId(actionId)) {
            return;
        }
        if (!Number.isInteger(index) || index < 0 || index >= PLAYER_CONTROL_SLOT_COUNT) {
            return;
        }
        const current = get().playerControlSlots;
        if (current[index] === actionId) {
            return;
        }
        const next = [...current] as PlayerControlSlotActionId[];
        const heldAt = next.indexOf(actionId);
        if (heldAt >= 0) {
            // 换进来的动作已经在另一格：两格互换位置，而不是留下两颗一样的按钮。
            next[heldAt] = current[index];
        }
        next[index] = actionId;
        const slots = next as unknown as PlayerControlSlots;
        writePlayerControlSlots(slots);
        set({ playerControlSlots: slots });
    },
    handleResetPlayerControlSlots: () => {
        writePlayerControlSlots(DEFAULT_PLAYER_CONTROL_SLOTS);
        set({ playerControlSlots: DEFAULT_PLAYER_CONTROL_SLOTS });
    },
    handleSetPlayerControlTitleSlot: (index, actionId) => {
        if (!Number.isInteger(index) || index < 0 || index >= PLAYER_CONTROL_TITLE_SLOT_COUNT) {
            return;
        }

        const current = get().playerControlTitleSlots;
        if (current[index] === actionId) {
            return;
        }

        const next = [...current];
        // 两格之间是一次互换：选中另一格已经在用的动作，两格交换，不留重复。
        const heldAt = next.indexOf(actionId);
        if (heldAt >= 0) {
            next[heldAt] = current[index];
        }
        next[index] = actionId;
        const slots = next as unknown as PlayerControlTitleSlots;
        writePlayerControlTitleSlots(slots);
        set({ playerControlTitleSlots: slots });
    },
    handleResetPlayerControlTitleSlots: () => {
        writePlayerControlTitleSlots(DEFAULT_PLAYER_CONTROL_TITLE_SLOTS);
        set({ playerControlTitleSlots: DEFAULT_PLAYER_CONTROL_TITLE_SLOTS });
    },
    handleToggleAlwaysShowPlayerBackButton: (enable) => {
        setStoredBoolean('always_show_player_back_button', enable);
        set({ alwaysShowPlayerBackButton: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'playerBackButtonAlwaysShown' : 'playerBackButtonAutoHidden')),
        });
    },
    handleToggleAlwaysShowTrackSwitchButtons: (enable) => {
        setStoredBoolean('always_show_track_switch_buttons', enable);
        set({ alwaysShowTrackSwitchButtons: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'trackSwitchButtonsAlwaysShown' : 'trackSwitchButtonsAutoHidden')),
        });
    },
    handleToggleAlwaysShowMainWindowTitlebar: (enable) => {
        setStoredBoolean('always_show_main_window_titlebar', enable);
        set({ alwaysShowMainWindowTitlebar: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'mainWindowTitlebarAlwaysShown' : 'mainWindowTitlebarAutoHidden')),
        });
    },
    handleTogglePrevRestartsTrack: (enable) => {
        setStoredBoolean('prev_restarts_track', enable);
        set({ prevRestartsTrack: enable });
    },
    handleTogglePlayerHeaderBlur: (enable) => {
        setStoredBoolean('player_header_blur', enable);
        set({ playerHeaderBlur: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'playerHeaderBlurOn' : 'playerHeaderBlurOff')),
        });
    },
    handleToggleHideFullscreenButton: (enable) => {
        setStoredBoolean('hide_fullscreen_button', enable);
        set({ hideFullscreenButton: enable });
    },
    handleToggleNativeMacFullscreenButton: (enable) => {
        setStoredBoolean('use_native_mac_fullscreen_button', enable);
        set({ useNativeMacFullscreenButton: enable });
    },
    handleToggleNativeMacTrafficLights: (enable) => {
        setStoredBoolean('use_native_mac_traffic_lights', enable);
        set({ useNativeMacTrafficLights: enable });
        // The titlebar style is a window-creation option: the switch lands in the main process
        // store and the new value is read the next time the main window is built.
        if (window.electron?.saveSettings) {
            void window.electron.saveSettings('USE_NATIVE_MAC_TRAFFIC_LIGHTS', enable);
        }
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.restartToApplyWindowChrome'),
        });
    },
    handleToggleHidePlayerRightPanelButton: (enable) => {
        setStoredBoolean('hide_player_right_panel_button', enable);
        set({ hidePlayerRightPanelButton: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'rightBtnHidden' : 'rightBtnShown')),
        });
    },
    handleToggleTransparentPlayerBackground: (enable) => {
        setStoredBoolean('transparent_player_background', enable);
        set({ transparentPlayerBackground: enable });
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.' + (enable ? 'transparentBgOn' : 'transparentBgOff')),
        });
    },
    // Main-process guard fired the refusal (classic Windows wallpaper mode cannot present a
    // transparent wallpaper window): surface why the toggle did not take effect.
    handleWallpaperTransparentRefused: () => {
        setStatusMessage({
            type: 'info',
            text: i18n.t('notifications.transparentBgWallpaperUnsupported'),
        });
    },
}));

/**
 * The PlayerChromeSettings half of the former settings snapshot, for the surfaces that
 * legitimately edit this whole domain at once. Ordinary consumers select one field instead.
 */
export const selectPlayerChromeSettingsSnapshot = (state: PlayerChromeSettingsState) => ({
    hidePlayerProgressBar: state.hidePlayerProgressBar,
    progressBarChorusMarker: state.progressBarChorusMarker,
    playerBottomBarOffset: state.playerBottomBarOffset,
    playerControlSlots: state.playerControlSlots,
    playerControlTitleSlots: state.playerControlTitleSlots,
    hidePlayerRightPanelButton: state.hidePlayerRightPanelButton,
    alwaysShowPlayerBackButton: state.alwaysShowPlayerBackButton,
    alwaysShowTrackSwitchButtons: state.alwaysShowTrackSwitchButtons,
    alwaysShowMainWindowTitlebar: state.alwaysShowMainWindowTitlebar,
    playerHeaderBlur: state.playerHeaderBlur,
    titlebarSide: state.titlebarSide,
    handleSetTitlebarSide: state.handleSetTitlebarSide,
    hideFullscreenButton: state.hideFullscreenButton,
    useNativeMacFullscreenButton: state.useNativeMacFullscreenButton,
    useNativeMacTrafficLights: state.useNativeMacTrafficLights,
    handleToggleNativeMacTrafficLights: state.handleToggleNativeMacTrafficLights,
    transparentPlayerBackground: state.transparentPlayerBackground,
    enablePlayerPageNativeBlur: state.enablePlayerPageNativeBlur,
    autoHidePlayerChrome: state.autoHidePlayerChrome,
    autoHideCursorWithPlayerChrome: state.autoHideCursorWithPlayerChrome,
    hideCursorWhenIdle: state.hideCursorWhenIdle,
    handleToggleHidePlayerProgressBar: state.handleToggleHidePlayerProgressBar,
    handleToggleProgressBarChorusMarker: state.handleToggleProgressBarChorusMarker,
    handleSetPlayerBottomBarOffset: state.handleSetPlayerBottomBarOffset,
    handleSetPlayerControlSlot: state.handleSetPlayerControlSlot,
    handleResetPlayerControlSlots: state.handleResetPlayerControlSlots,
    handleSetPlayerControlTitleSlot: state.handleSetPlayerControlTitleSlot,
    handleResetPlayerControlTitleSlots: state.handleResetPlayerControlTitleSlots,
    handleToggleHidePlayerRightPanelButton: state.handleToggleHidePlayerRightPanelButton,
    handleToggleAlwaysShowPlayerBackButton: state.handleToggleAlwaysShowPlayerBackButton,
    handleToggleAlwaysShowTrackSwitchButtons: state.handleToggleAlwaysShowTrackSwitchButtons,
    handleToggleAlwaysShowMainWindowTitlebar: state.handleToggleAlwaysShowMainWindowTitlebar,
    handleTogglePlayerHeaderBlur: state.handleTogglePlayerHeaderBlur,
    handleToggleHideFullscreenButton: state.handleToggleHideFullscreenButton,
    handleToggleNativeMacFullscreenButton: state.handleToggleNativeMacFullscreenButton,
    handleToggleTransparentPlayerBackground: state.handleToggleTransparentPlayerBackground,
    setTransparentPlayerBackgroundFromSystem: state.setTransparentPlayerBackgroundFromSystem,
    handleTogglePlayerPageNativeBlur: state.handleTogglePlayerPageNativeBlur,
    handleToggleAutoHidePlayerChrome: state.handleToggleAutoHidePlayerChrome,
    handleToggleAutoHideCursorWithPlayerChrome: state.handleToggleAutoHideCursorWithPlayerChrome,
    handleToggleHideCursorWhenIdle: state.handleToggleHideCursorWhenIdle,
    handleWallpaperTransparentRefused: state.handleWallpaperTransparentRefused,
});
