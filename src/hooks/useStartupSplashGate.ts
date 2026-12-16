// src/hooks/useStartupSplashGate.ts
// 启动遮罩的统一门（A1 + 统一走门）：
// - 遮罩至少要显示到 F 淡入播完（SPLASH_MIN_VISIBLE_MS，reduced-motion 时为 0）；
// - 落地页按自己的口径报告就绪（startupReadiness）；
// - 两道门槛都满足才 hideAppSplash()；到 SPLASH_MAX_WAIT_MS 仍未满足则强制淡出并留日志。
// 远程控制窗口走 direct：挂载即隐藏，与改前一致。

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
    hideAppSplash,
    splashElapsedMs,
    SPLASH_MAX_WAIT_MS,
    SPLASH_MIN_VISIBLE_MS,
} from '../utils/appSplash';
import {
    markStartupSurfaceReady,
    snapshotStartupReadiness,
    subscribeStartupReadiness,
} from '../services/startup/startupReadiness';
import {
    evaluateStartupSplash,
    isStartupSplashTargetReady,
    resolveStartupSplashTarget,
    type StartupSplashInputs,
} from '../services/startup/startupSplashGate';
import { markStartupOnce } from '../services/debug/startupTrace';
import { useAppViewStore } from '../stores/useAppViewStore';
import { usePlaybackEntryViewStore } from '../stores/usePlaybackEntryViewStore';
import { usePlaybackStore } from '../stores/usePlaybackStore';
import { startupPageOf } from '../stores/useStartupPageStore';
import { readStoredString } from '../stores/storagePrimitives';
import { parseSearchHash } from '../library/search/searchRoute';
import { OPEN_PLAYER_ON_LAUNCH_KEY } from '../services/startup/startupLanding';

type StartupStaticInputs = Pick<
    StartupSplashInputs,
    'openPlayerOnLaunch' | 'playbackEntryView' | 'isFmMode' | 'startupPage' | 'hasSearchRoute'
>;

const readStaticInputs = (): StartupStaticInputs => ({
    openPlayerOnLaunch: readStoredString(OPEN_PLAYER_ON_LAUNCH_KEY) === 'true',
    playbackEntryView: usePlaybackEntryViewStore.getState().playbackEntryView,
    isFmMode: usePlaybackStore.getState().isFmMode,
    startupPage: startupPageOf(),
    hasSearchRoute: typeof window !== 'undefined' && parseSearchHash(window.location.hash) !== null,
});

const prefersReducedMotion = (): boolean => (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
);

const hasSplashElement = (): boolean => (
    typeof document !== 'undefined' && document.getElementById('app-splash') !== null
);

export const useStartupSplashGate = ({ direct = false }: { direct?: boolean } = {}): void => {
    const readiness = useSyncExternalStore(
        subscribeStartupReadiness,
        snapshotStartupReadiness,
        snapshotStartupReadiness,
    );
    const currentView = useAppViewStore(state => state.view);
    const staticInputsRef = useRef<StartupStaticInputs | null>(null);
    if (staticInputsRef.current === null) {
        staticInputsRef.current = readStaticInputs();
    }
    const releasedRef = useRef(false);
    const [recheck, setRecheck] = useState(0);

    useEffect(() => {
        if (!direct) return undefined;
        hideAppSplash();
        return undefined;
    }, [direct]);

    useEffect(() => {
        if (direct || releasedRef.current) return undefined;
        if (!hasSplashElement()) return undefined;
        const staticInputs = staticInputsRef.current;
        if (staticInputs === null) return undefined;
        const inputs: StartupSplashInputs = {
            ...staticInputs,
            restoreQueueKnown: readiness.restoreQueueKnown,
            restoreHasQueue: readiness.restoreHasQueue,
            currentView,
        };
        const target = resolveStartupSplashTarget(inputs);
        const minVisibleMs = prefersReducedMotion() ? 0 : SPLASH_MIN_VISIBLE_MS;
        const elapsedMs = splashElapsedMs();
        const evaluation = evaluateStartupSplash({
            target,
            readiness,
            elapsedMs,
            minVisibleMs,
            maxWaitMs: SPLASH_MAX_WAIT_MS,
        });

        if (evaluation === 'ready') {
            releasedRef.current = true;
            markStartupOnce('splashGateReleased', target ?? 'pending');
            hideAppSplash();
            return undefined;
        }
        if (evaluation === 'timeout') {
            releasedRef.current = true;
            markStartupOnce('splashGateTimeout', target ?? 'pending');
            console.warn('[Startup] splash gate timed out', {
                target: target ?? 'pending',
                elapsedMs: Math.round(elapsedMs),
                ready: target !== null && isStartupSplashTargetReady(target, readiness),
            });
            hideAppSplash();
            return undefined;
        }

        const requestRecheck = () => setRecheck(value => value + 1);
        const timers: number[] = [];
        const targetReady = target !== null && isStartupSplashTargetReady(target, readiness);
        const remainingMin = minVisibleMs - elapsedMs;
        if (targetReady && remainingMin > 0) {
            timers.push(window.setTimeout(requestRecheck, remainingMin));
        }
        const remainingMax = SPLASH_MAX_WAIT_MS - elapsedMs;
        timers.push(window.setTimeout(requestRecheck, Math.max(0, remainingMax)));

        let frame: number | null = null;
        if (currentView === 'player' && readiness.restoreSettled && !readiness.surfaces.player) {
            if (typeof window.requestAnimationFrame === 'function') {
                frame = window.requestAnimationFrame(() => markStartupSurfaceReady('player'));
            } else {
                markStartupSurfaceReady('player');
            }
        }
        return () => {
            for (const timer of timers) window.clearTimeout(timer);
            if (frame !== null) window.cancelAnimationFrame(frame);
        };
    }, [direct, readiness, currentView, recheck]);
};
