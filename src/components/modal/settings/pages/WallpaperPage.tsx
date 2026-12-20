import React from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useDesktopSettingsStore } from '../../../../stores/useDesktopSettingsStore';
import { Group, Row, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import { WallpaperDisplayRow } from './desktop/WallpaperDisplayRow';
import { hasWallpaperDisplayChoice } from './desktop/wallpaperDisplays';
import { RemoteWindowGroup, REMOTE_OPTIONS } from './desktop/RemoteWindowGroup';

// src/components/modal/settings/pages/WallpaperPage.tsx
// 壁纸与桌面 (desktop app only): the wallpaper mode and which display it covers.

const WALLPAPER: SettingsGroupDef = { id: 'wallpaperMode',
    titleKey: 'options.wallpaperHeading', electronOnly: true };
const O = {
    wallpaperMode: option(WALLPAPER, 'wallpaperMode', 'options.wallpaperMode'),
    // Drawn only with more than one display connected, where wallpaper mode can use any of them.
    wallpaperDisplay: option(WALLPAPER, 'wallpaperDisplay', 'options.wallpaperDisplay', { available: hasWallpaperDisplayChoice }),
};

export const OPTIONS: SettingsOptionDef[] = [...Object.values(O), ...REMOTE_OPTIONS];

const WallpaperPage: React.FC = () => {
    const { t } = useTranslation();
    const desktop = useDesktopSettingsStore(useShallow(state => ({
        wallpaperMode: state.wallpaperMode,
        setWallpaperMode: state.handleToggleWallpaperMode,
    })));

    return (
        <>
            <Group def={WALLPAPER}>
                <Row
                    option={O.wallpaperMode}
                    hint={t('options.wallpaperModeDesc')}
                >
                    {/* Turning it on asks first: the store opens the app's confirmation. */}
                    <Toggle checked={desktop.wallpaperMode} onChange={desktop.setWallpaperMode} />
                </Row>
                {/* Not in a Reveal: the choice also holds for the next time wallpaper mode is entered. */}
                <WallpaperDisplayRow option={O.wallpaperDisplay} />
            </Group>
            <RemoteWindowGroup />
        </>
    );
};

export default WallpaperPage;
