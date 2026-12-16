// src/hooks/useStartupPageLanding.ts
// One launch, one landing.
//
// 探索 / 队列两个启动页在第一帧就直接落进 Lattice（见 useAppViewStore 的初始状态与
// useAppNavigation 的 resolveStartupLanding），这里只管还落在 home 墙上的那些页：
// 文件夹/专辑/歌手/歌单/历史，首帧后稍等一会儿再让首页切到对应那一行，不与 session restore 抢。

import { useEffect, useRef } from 'react';
import { requestHomeSection, type HomeSectionRow } from '../library/app/homeSectionRequest';
import { startupPageOf, type StartupPage } from '../stores/useStartupPageStore';
import { useAppViewStore } from '../stores/useAppViewStore';
import { markStartupOnce } from '../services/debug/startupTrace';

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

export const useStartupPageLanding = () => {
    const landed = useRef(false);
    useEffect(() => {
        if (landed.current) {
            return undefined;
        }
        landed.current = true;
        const target = startupPageOf();
        const row = HOME_ROW_OF[target];
        if (row === undefined) {
            return undefined;
        }
        const timer = window.setTimeout(() => {
            markStartupOnce('landingTimerFired');
            // 会话已经把人送进播放页（启动时继续播放 / 播放视图入口）就别再挪走。
            if (useAppViewStore.getState().view === 'player') {
                return;
            }
            requestHomeSection(row);
        }, LANDING_DELAY_MS);
        return () => window.clearTimeout(timer);
    }, []);
};
