// src/services/startup/startupLanding.ts
// Pure startup landing rules, read by both `useAppNavigation` (the first history record) and the
// startup splash gate. No React, no store reads — every input is handed in.

import type { AppView, LatticeSource } from '../../stores/useAppViewStore';
import type { PlaybackEntryView } from '../../stores/usePlaybackEntryViewStore';
import { resolvePlaybackSurface } from '../../stores/usePlaybackEntryViewStore';
import type { StartupPage } from '../../stores/useStartupPageStore';

export const OPEN_PLAYER_ON_LAUNCH_KEY = 'open_player_on_launch';

export const resolvePlayerCapsuleNavigationTarget = (
    view: AppView,
    playbackEntryView: PlaybackEntryView,
    isFmMode: boolean,
): 'player' | 'lattice' | null => {
    // 墙上也要能进播放页：胶囊的点击在所有场景里只有一个含义（去可视化页）。
    // 之前这里对 lattice 返回 null，于是探索墙点胶囊什么都不发生。
    if (view === 'lattice') return 'player';
    // fb3：「留在原处」没有自己的视图，显式要求进入播放视图（胶囊、启动、bravais 的「进入」）时去播放页。
    return resolvePlaybackSurface(playbackEntryView) === 'lattice' && !isFmMode ? 'lattice' : 'player';
};

/**
 * Which view a launch lands on. "Open player on launch" means "open the playback surface", so it
 * follows the stored playback entry preference and reuses the capsule's Lattice rule: Lattice only
 * when it can actually show something (non-empty queue, not FM), otherwise the player.
 */
export const resolveStartupView = ({
    openPlayerOnLaunch,
    playbackEntryView,
    isFmMode,
    queueLength,
}: {
    openPlayerOnLaunch: boolean;
    playbackEntryView: PlaybackEntryView;
    isFmMode: boolean;
    queueLength: number;
}): 'home' | 'player' | 'lattice' => {
    if (!openPlayerOnLaunch) return 'home';
    if (queueLength <= 0) return 'player';
    return resolvePlayerCapsuleNavigationTarget('home', playbackEntryView, isFmMode) ?? 'player';
};

/** Whether a launch wanted Lattice but had to start on the player because the queue was not restored yet. */
export const isStartupLatticeDeferred = ({
    openPlayerOnLaunch,
    playbackEntryView,
    isFmMode,
}: {
    openPlayerOnLaunch: boolean;
    playbackEntryView: PlaybackEntryView;
    isFmMode: boolean;
}): boolean => openPlayerOnLaunch && playbackEntryView === 'lattice' && !isFmMode;

export type StartupLanding = { view: AppView; latticeSource: LatticeSource };

/**
 * 一次启动该落在哪个视图（B1）：先看「启动进播放页」（队列恢复完后可能从 player 换成 lattice 队列墙），
 * 否则看「启动页 = 探索/队列」——第一帧直接进 Lattice，不再先画 home 墙等 600ms。
 * FM 里队列墙打不开，退回 home；探索页不是队列，不受影响。
 */
export const resolveStartupLanding = ({
    openPlayerOnLaunch,
    playbackEntryView,
    isFmMode,
    queueLength,
    startupPage,
}: {
    openPlayerOnLaunch: boolean;
    playbackEntryView: PlaybackEntryView;
    isFmMode: boolean;
    queueLength: number;
    startupPage: StartupPage;
}): StartupLanding => {
    const view = resolveStartupView({ openPlayerOnLaunch, playbackEntryView, isFmMode, queueLength });
    if (view !== 'home') return { view, latticeSource: 'queue' };
    if (startupPage === 'explore') return { view: 'lattice', latticeSource: 'discover' };
    if (startupPage === 'queue' && !isFmMode) return { view: 'lattice', latticeSource: 'queue' };
    return { view: 'home', latticeSource: 'queue' };
};
