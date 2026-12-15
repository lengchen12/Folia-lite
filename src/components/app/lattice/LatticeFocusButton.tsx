import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { usePlayingSongLocatorStore } from '../../../stores/usePlayingSongLocatorStore';
import { getPlaybackSongKey } from '../../../utils/appPlaybackGuards';
import WallToolsButton from '../../wall/WallToolsButton';
import { GridLocateButton } from '../playing-song-locator/GridLocateButton';
import { useRegisterWallLocate } from '../playing-song-locator/useRegisterWallLocate';
import type { LatticeTile } from './latticeModel';
import { locatePlayingSongOnWall, useWallPageKey } from './wallLocate';

// src/components/app/lattice/LatticeFocusButton.tsx
// The wall's corner: the shared components/wall/WallToolsButton (bravais uses the same one) plus the
// locate button above it. 工具面板已按 capsule-slot-bar §2.1 删除：按钮只剩一颗「⌘ 命令面板」；
// 灯光与叠色的入口搬成命令 wall-lights-toggle / wall-poster-tint-toggle（commands/wallCommands.ts），
// 「回到主页」本来就有 ⌘ 命令与缝里的返回。这里只给按钮上方的定位按钮（`above`）：一个集合页的定位按钮
// （GridLocateButton），意思和在那里一样——正在播放的歌在这面墙上有封面时亮起，按下是向墙要那张封面（wallLocate.ts）。
// 「聚焦当前歌曲」与「切歌时自动聚焦」两项不在面板里：定位由上方的按钮做，自动聚焦的开关在设置页的播放页（PlayerPage）。
export default function LatticeFocusButton({ isDaylight, tiles }: { isDaylight: boolean; tiles: LatticeTile[]; onGoHome?: () => void }) {
    const { t } = useTranslation();
    // The song the locator asks about (a collection's page reads the same), and this wall's question.
    const playingSongKey = usePlaybackStore(state => (state.currentSong ? getPlaybackSongKey(state.currentSong) : null));
    const pageKey = useWallPageKey();
    const isLocateAsked = usePlayingSongLocatorStore(state => state.request?.collectionKey === pageKey);
    const isPlayingSongHere = useMemo(() => (
        playingSongKey !== null && tiles.some(tile => tile.id === playingSongKey)
    ), [playingSongKey, tiles]);

    // 紧凑档里上方的定位按钮不画，定位由进度条胶囊的封面按（progress-bar v3）。
    useRegisterWallLocate('lattice', playingSongKey !== null ? {
        run: locatePlayingSongOnWall,
        isHere: isPlayingSongHere,
        isSeeking: isLocateAsked,
        title: t('playlist.locatePlaying'),
    } : null, true);

    return (
        <WallToolsButton
            idPrefix="lattice-tools"
            label={t('home.latticeTools')}
            isDaylight={isDaylight}
            above={playingSongKey !== null ? (
                <GridLocateButton
                    isDaylight={isDaylight}
                    accentColor="var(--text-accent)"
                    isHere={isPlayingSongHere}
                    isSeeking={isLocateAsked}
                    title={t('playlist.locatePlaying')}
                    onLocate={locatePlayingSongOnWall}
                />
            ) : undefined}
        />
    );
}
