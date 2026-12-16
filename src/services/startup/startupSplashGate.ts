// src/services/startup/startupSplashGate.ts
// 启动门纯函数（启动遮罩方案 §2.2）：由启动门自己判断落地面与「已就绪」；
// 与 App 的落地面同源（复用 startupLanding 的规则），不碰 DOM/React。

import type { AppView } from '../../stores/useAppViewStore';
import type { PlaybackEntryView } from '../../stores/usePlaybackEntryViewStore';
import type { StartupPage } from '../../stores/useStartupPageStore';
import { isStartupLatticeDeferred, resolveStartupLanding } from './startupLanding';
import type { StartupReadinessSnapshot, StartupSurface } from './startupReadiness';

export type StartupSplashInputs = {
    openPlayerOnLaunch: boolean;
    playbackEntryView: PlaybackEntryView;
    isFmMode: boolean;
    startupPage: StartupPage;
    hasSearchRoute: boolean;
    restoreQueueKnown: boolean;
    restoreHasQueue: boolean;
    currentView: AppView;
};

/** null 表示「等会话恢复给出队列结论」，门此期间不放行。 */
export const resolveStartupSplashTarget = (inputs: StartupSplashInputs): StartupSurface | null => {
    if (inputs.hasSearchRoute) return 'home';
    if (isStartupLatticeDeferred({
        openPlayerOnLaunch: inputs.openPlayerOnLaunch,
        playbackEntryView: inputs.playbackEntryView,
        isFmMode: inputs.isFmMode,
    })) {
        if (!inputs.restoreQueueKnown) return null;
        if (inputs.restoreHasQueue || inputs.currentView === 'lattice') return 'queue';
        return 'player';
    }
    const landing = resolveStartupLanding({
        openPlayerOnLaunch: inputs.openPlayerOnLaunch,
        playbackEntryView: inputs.playbackEntryView,
        isFmMode: inputs.isFmMode,
        queueLength: 0,
        startupPage: inputs.startupPage,
    });
    if (landing.view === 'player') return 'player';
    if (landing.view === 'lattice') return landing.latticeSource === 'discover' ? 'discover' : 'queue';
    return 'home';
};

export const isStartupSplashTargetReady = (
    target: StartupSurface,
    readiness: StartupReadinessSnapshot,
): boolean => {
    if (target === 'home') {
        return readiness.libraryLoaded && readiness.homeRowApplied && readiness.surfaces.home;
    }
    if (target === 'discover') return readiness.surfaces.discover;
    if (target === 'queue') return readiness.restoreQueueKnown && readiness.surfaces.queue;
    return readiness.restoreSettled && readiness.surfaces.player;
};

export type StartupSplashEvaluation = 'wait' | 'ready' | 'timeout';

export const evaluateStartupSplash = ({
    target,
    readiness,
    elapsedMs,
    minVisibleMs,
    maxWaitMs,
}: {
    target: StartupSurface | null;
    readiness: StartupReadinessSnapshot;
    elapsedMs: number;
    minVisibleMs: number;
    maxWaitMs: number;
}): StartupSplashEvaluation => {
    if (elapsedMs >= maxWaitMs) return 'timeout';
    if (target !== null && elapsedMs >= minVisibleMs && isStartupSplashTargetReady(target, readiness)) {
        return 'ready';
    }
    return 'wait';
};
