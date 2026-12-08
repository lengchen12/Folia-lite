import React from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useDesktopSettingsStore } from '../../../../stores/useDesktopSettingsStore';
import { Group, Row, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import { WallpaperDisplayRow } from './desktop/WallpaperDisplayRow';
import { DesktopLyricModeRow } from './desktop/DesktopLyricModeRow';
import { hasWallpaperDisplayChoice } from './desktop/wallpaperDisplays';

// src/components/modal/settings/pages/WallpaperPage.tsx
// 壁纸与桌面 (desktop app only): the wallpaper mode and which display it covers, and the desktop
// lyric overlay — the thing the window does when the app is not the window you are looking at.

const WALLPAPER: SettingsGroupDef = { id: 'wallpaperMode',
    titleKey: 'options.wallpaperHeading', electronOnly: true };
const DESKTOP: SettingsGroupDef = { id: 'desktopLyrics',
    titleKey: 'options.desktopLyrics', electronOnly: true };

const O = {
    wallpaperMode: option(WALLPAPER, 'wallpaperMode', 'options.wallpaperMode'),
    // Drawn only with more than one display connected, where wallpaper mode can use any of them.
    wallpaperDisplay: option(WALLPAPER, 'wallpaperDisplay', 'options.wallpaperDisplay', { available: hasWallpaperDisplayChoice }),
    wallpaperDock: option(WALLPAPER, 'wallpaperMacAutohideDock', 'options.wallpaperMacAutohideDock'),
    // 四个窗口开关同时为真的那一种组合，不是独立开关（见 electron/main.cjs）。
    desktopLyricMode: option(DESKTOP, 'desktopLyricMode', 'options.desktopLyricMode'),
};

const PLATFORM = typeof window === 'undefined' ? undefined : window.electron?.platform;
const IS_MAC = PLATFORM === 'darwin';
const HAS_WALLPAPER_MODE = IS_MAC || PLATFORM === 'win32' || PLATFORM === 'linux';
const MAC_ONLY: SettingsOptionDef[] = [O.wallpaperDock];

// The search lists the macOS row only on macOS.
export const OPTIONS: SettingsOptionDef[] = Object.values(O).filter(row => IS_MAC || !MAC_ONLY.includes(row));

const WallpaperPage: React.FC = () => {
    const { t } = useTranslation();
    const desktop = useDesktopSettingsStore(useShallow(state => ({
        wallpaperMode: state.wallpaperMode,
        wallpaperDock: state.wallpaperMacAutohideDock,
        setWallpaperMode: state.handleToggleWallpaperMode,
        setWallpaperDock: state.handleToggleWallpaperMacAutohideDock,
    })));

    return (
        <>
            {HAS_WALLPAPER_MODE && (
                <Group def={WALLPAPER}>
                    <Row
                        option={O.wallpaperMode}
                        hint={t('options.wallpaperModeDesc')}
                        note={IS_MAC ? t('options.wallpaperModeMacPermissionHint') : undefined}
                    >
                        {/* Turning it on asks first: the store opens the app's confirmation. */}
                        <Toggle checked={desktop.wallpaperMode} onChange={desktop.setWallpaperMode} />
                    </Row>
                    {/* Not in a Reveal: the choice also holds for the next time wallpaper mode is entered. */}
                    <WallpaperDisplayRow option={O.wallpaperDisplay} />
                    {IS_MAC && (
                        // Not in a Reveal: it also holds for the next time wallpaper mode is entered.
                        <Row sub option={O.wallpaperDock}>
                            <Toggle checked={desktop.wallpaperDock} onChange={desktop.setWallpaperDock} />
                        </Row>
                    )}
                </Group>
            )}

            <Group def={DESKTOP}>
                <DesktopLyricModeRow option={O.desktopLyricMode} />
            </Group>
        </>
    );
};

export default WallpaperPage;
