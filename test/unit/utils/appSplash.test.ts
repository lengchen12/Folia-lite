// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/services/debug/startupTrace', () => ({
    markStartupOnce: vi.fn(),
}));

import {
    hideAppSplash,
    resetSplashHideForTests,
    splashElapsedMs,
    SPLASH_MAX_WAIT_MS,
    SPLASH_MIN_VISIBLE_MS,
} from '../../../src/utils/appSplash';
import { markStartupOnce } from '../../../src/services/debug/startupTrace';

// test/unit/utils/appSplash.test.ts
// 首屏遮罩的计时与淡出：起点缺失时按导航起点估算、负数夹到 0；
// 淡出只开始一次，320ms 后从 DOM 摘掉并记一次 splashHidden。

type SplashWindow = Window & { __FOLIA_SPLASH_START__?: number };
const splash = (id = 'app-splash') => {
    const element = document.createElement('div');
    element.id = id;
    document.body.appendChild(element);
    return element;
};

beforeEach(() => {
    vi.useFakeTimers();
    resetSplashHideForTests();
    vi.mocked(markStartupOnce).mockClear();
    document.body.innerHTML = '';
    delete (window as SplashWindow).__FOLIA_SPLASH_START__;
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('splash timing constants', () => {
    it('keeps the minimum long enough for the fade-in and has a bounded watchdog', () => {
        expect(SPLASH_MIN_VISIBLE_MS).toBe(600);
        expect(SPLASH_MAX_WAIT_MS).toBe(8000);
    });
});

describe('splashElapsedMs', () => {
    it('measures from the recorded start', () => {
        vi.spyOn(performance, 'now').mockReturnValue(5000);
        (window as SplashWindow).__FOLIA_SPLASH_START__ = 1000;
        expect(splashElapsedMs()).toBe(4000);
    });

    it('never goes negative when the start lies ahead of now', () => {
        vi.spyOn(performance, 'now').mockReturnValue(5000);
        (window as SplashWindow).__FOLIA_SPLASH_START__ = 6000;
        expect(splashElapsedMs()).toBe(0);
    });

    it('falls back to the navigation time when the start marker is missing or not a number', () => {
        vi.spyOn(performance, 'now').mockReturnValue(1234.5);
        expect(splashElapsedMs()).toBe(1234.5);
        (window as SplashWindow).__FOLIA_SPLASH_START__ = Number.NaN;
        expect(splashElapsedMs()).toBe(1234.5);
    });
});

describe('hideAppSplash', () => {
    it('is a no-op when the splash element is already gone', () => {
        expect(() => hideAppSplash()).not.toThrow();
        vi.advanceTimersByTime(1000);
        expect(markStartupOnce).not.toHaveBeenCalled();
    });

    it('fades the splash out, removes it after 320ms, and reports it once', () => {
        const element = splash();
        hideAppSplash();
        expect(element.classList.contains('is-hiding')).toBe(true);
        expect(element.isConnected).toBe(true);
        expect(markStartupOnce).not.toHaveBeenCalled();

        vi.advanceTimersByTime(319);
        expect(element.isConnected).toBe(true);
        vi.advanceTimersByTime(1);
        expect(element.isConnected).toBe(false);
        expect(markStartupOnce).toHaveBeenCalledTimes(1);
        expect(markStartupOnce).toHaveBeenCalledWith('splashHidden');
    });

    it('starts the fade only once even when called repeatedly', () => {
        const element = splash();
        const add = vi.spyOn(element.classList, 'add');
        hideAppSplash();
        const replacement = splash();
        hideAppSplash();
        expect(add).toHaveBeenCalledTimes(1);
        expect(replacement.classList.contains('is-hiding')).toBe(false);

        vi.advanceTimersByTime(320);
        expect(element.isConnected).toBe(false);
        // The replacement was never faded by the second call.
        expect(replacement.isConnected).toBe(true);
        expect(markStartupOnce).toHaveBeenCalledTimes(1);
    });

    it('can hide again after the test-only reset', () => {
        const first = splash();
        hideAppSplash();
        vi.advanceTimersByTime(320);
        expect(first.isConnected).toBe(false);

        resetSplashHideForTests();
        const second = splash();
        hideAppSplash();
        expect(second.classList.contains('is-hiding')).toBe(true);
        vi.advanceTimersByTime(320);
        expect(second.isConnected).toBe(false);
        expect(markStartupOnce).toHaveBeenCalledTimes(2);
    });
});
