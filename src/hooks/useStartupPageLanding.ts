// src/hooks/useStartupPageLanding.ts
// One launch, one landing.
//
// The app always boots into the home wall; this hook moves it to the surface the listener picked in
// 设置 › 主页视图 › 启动, once, shortly after the first paint so it does not race the session restore.
// 文件夹 is the default and needs no work; the rest reuse the same entry points the middle bar uses
// (`requestHomeSection` for the home sections, `navigateToLattice` for the queue wall,
// `requestDiscoverOpen` for the explore page), so nothing here invents a second navigation path.

import { useEffect, useRef } from 'react';
import { requestHomeSection, type HomeSectionRow } from '../library/app/homeSectionRequest';
import { requestDiscoverOpen } from '../stores/discoverRequest';
import { defaultSmartPlaylist } from '../stores/useSmartPlaylistSettingsStore';
import { startupPageOf, type StartupPage } from '../stores/useStartupPageStore';
import { useAppViewStore } from '../stores/useAppViewStore';

/** The home wall's rows, in the order the seam lists them. */
const HOME_ROW_OF: Partial<Record<StartupPage, HomeSectionRow>> = {
    folders: 0,
    albums: 1,
    artists: 2,
    playlists: 3,
    history: 4,
};

/** Late enough that the home surface is mounted (it consumes a pending row request on mount). */
const LANDING_DELAY_MS = 600;

export const useStartupPageLanding = (navigateToLattice: (source?: 'queue' | 'discover') => void) => {
    const landed = useRef(false);
    useEffect(() => {
        if (landed.current) {
            return undefined;
        }
        landed.current = true;
        const target = startupPageOf();
        const row = HOME_ROW_OF[target];
        if (row === undefined && target !== 'queue' && target !== 'explore') {
            return undefined;
        }
        const timer = window.setTimeout(() => {
            // 会话已经把人送进播放页（启动时继续播放 / 播放视图入口）就别再挪走。
            if (useAppViewStore.getState().view === 'player') {
                return;
            }
            if (row !== undefined) {
                requestHomeSection(row);
                return;
            }
            if (target === 'queue') {
                navigateToLattice('queue');
                return;
            }
            requestDiscoverOpen(defaultSmartPlaylist());
        }, LANDING_DELAY_MS);
        return () => window.clearTimeout(timer);
    }, [navigateToLattice]);
};
