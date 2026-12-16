// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { markStartupOnce } = vi.hoisted(() => ({ markStartupOnce: vi.fn() }));
vi.mock('../../../src/services/debug/startupTrace', () => ({ markStartupOnce }));

import { useStartupSplashGate } from '../../../src/hooks/useStartupSplashGate';
import { resetSplashHideForTests, SPLASH_MIN_VISIBLE_MS } from '../../../src/utils/appSplash';
import {
    markStartupHomeRowApplied,
    markStartupLibraryLoaded,
    markStartupRestoreQueueDecided,
    markStartupRestoreSettled,
    markStartupSurfaceReady,
    resetStartupReadinessForTests,
    snapshotStartupReadiness,
} from '../../../src/services/startup/startupReadiness';
import { OPEN_PLAYER_ON_LAUNCH_KEY } from '../../../src/services/startup/startupLanding';
import { useAppViewStore } from '../../../src/stores/useAppViewStore';
import { usePlaybackEntryViewStore } from '../../../src/stores/usePlaybackEntryViewStore';
import { usePlaybackStore } from '../../../src/stores/usePlaybackStore';
import { useStartupPageStore } from '../../../src/stores/useStartupPageStore';

// test/unit/hooks/useStartupSplashGate.test.tsx
// 启动遮罩统一门：遮罩至少显示到 F 淡入播完且落地页就绪才淡出；
// 到看门狗时限仍不就绪也强制淡出并留日志；direct（远程控制窗口）挂载即隐藏；
// 延迟落墙（open play on launch + lattice）要等会话恢复给出队列结论。

type SplashWindow = Window & { __FOLIA_SPLASH_START__?: number };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;

const mount = (direct = false) => {
    function Probe() {
        useStartupSplashGate({ direct });
        return null;
    }
    root = createRoot(document.createElement('div'));
    act(() => root!.render(React.createElement(Probe)));
};

const splash = () => document.getElementById('app-splash');
const isHiding = () => splash()?.classList.contains('is-hiding') ?? false;
const flush = (ms = 25) => act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
});
const waitFor = async (predicate: () => boolean, timeout = 3000) => {
    const started = Date.now();
    while (!predicate()) {
        if (Date.now() - started > timeout) throw new Error('condition did not settle in time');
        await flush();
    }
};
const setStartElapsed = (elapsedMs: number) => {
    (window as SplashWindow).__FOLIA_SPLASH_START__ = performance.now() - elapsedMs;
};

beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="app-splash"></div>';
    resetSplashHideForTests();
    resetStartupReadinessForTests();
    markStartupOnce.mockClear();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    useAppViewStore.setState({ view: 'home' });
    usePlaybackEntryViewStore.setState({ playbackEntryView: 'player' });
    usePlaybackStore.setState({ isFmMode: false });
    useStartupPageStore.setState({ startupPage: 'folders' });
});

afterEach(() => {
    act(() => root?.unmount());
    root = null;
    localStorage.clear();
    resetSplashHideForTests();
    resetStartupReadinessForTests();
    vi.restoreAllMocks();
    delete (window as SplashWindow).__FOLIA_SPLASH_START__;
});

describe('useStartupSplashGate — direct windows', () => {
    it('hides the splash as soon as it mounts, without waiting for readiness', () => {
        mount(true);
        expect(isHiding()).toBe(true);
        expect(markStartupOnce).not.toHaveBeenCalledWith('splashGateReleased', expect.anything());
    });
});

describe('useStartupSplashGate — readiness gate', () => {
    it('waits until the home target is ready and the minimum visible time has passed', async () => {
        setStartElapsed(0);
        mount();
        expect(isHiding()).toBe(false);

        act(() => {
            markStartupLibraryLoaded();
            markStartupHomeRowApplied();
            markStartupSurfaceReady('home');
        });
        // Ready before the fade-in has finished: the splash stays for the rest of the minimum.
        expect(isHiding()).toBe(false);

        await waitFor(isHiding, SPLASH_MIN_VISIBLE_MS + 1500);
        expect(markStartupOnce).toHaveBeenCalledWith('splashGateReleased', 'home');
    });

    it('lets the splash through with a warning when the watchdog expires', async () => {
        setStartElapsed(7950);
        mount();
        expect(isHiding()).toBe(false);

        await waitFor(isHiding, 1000);
        expect(console.warn).toHaveBeenCalledWith('[Startup] splash gate timed out', expect.objectContaining({
            target: 'home',
            ready: false,
        }));
        expect(markStartupOnce).toHaveBeenCalledWith('splashGateTimeout', 'home');
    });

    it('waits for the queue decision before choosing between the player and the queue wall', async () => {
        setStartElapsed(7000);
        localStorage.setItem(OPEN_PLAYER_ON_LAUNCH_KEY, 'true');
        usePlaybackEntryViewStore.setState({ playbackEntryView: 'lattice' });
        mount();
        expect(isHiding()).toBe(false);

        await flush();
        act(() => {
            useAppViewStore.setState({ view: 'player' });
            markStartupRestoreSettled();
        });
        await waitFor(() => snapshotStartupReadiness().surfaces.player, 500);
        // The target is still unresolved while the restored queue is unknown.
        expect(isHiding()).toBe(false);

        act(() => markStartupRestoreQueueDecided(false));
        await waitFor(isHiding, 1000);
        expect(markStartupOnce).toHaveBeenCalledWith('splashGateReleased', 'player');
    });

    it('falls back to home for the queue startup page in FM mode', async () => {
        const reducedMotion = vi.fn(() => ({ matches: true })) as unknown as Window['matchMedia'];
        window.matchMedia = reducedMotion;
        setStartElapsed(0);
        useStartupPageStore.setState({ startupPage: 'queue' });
        usePlaybackStore.setState({ isFmMode: true });
        mount();
        expect(isHiding()).toBe(false);

        act(() => {
            markStartupLibraryLoaded();
            markStartupHomeRowApplied();
            markStartupSurfaceReady('home');
        });
        await waitFor(isHiding, 500);
        expect(markStartupOnce).toHaveBeenCalledWith('splashGateReleased', 'home');
    });

    it('does nothing when the splash element is already gone', async () => {
        document.body.innerHTML = '';
        setStartElapsed(9000);
        mount();
        await flush(100);
        expect(console.warn).not.toHaveBeenCalled();
        expect(markStartupOnce).not.toHaveBeenCalledWith('splashGateTimeout', expect.anything());
    });

    it('marks the player surface ready once the settled player view is waiting for it', async () => {
        setStartElapsed(0);
        act(() => {
            useAppViewStore.setState({ view: 'player' });
            markStartupRestoreSettled();
        });
        mount();
        await waitFor(() => snapshotStartupReadiness().surfaces.player, 500);
        expect(snapshotStartupReadiness().surfaces.player).toBe(true);
        expect(isHiding()).toBe(false);
    });
});
