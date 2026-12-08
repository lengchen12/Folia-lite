import { afterEach, describe, expect, it } from 'vitest';
import {
    budgetFpsForCap,
    createForegroundFrameGate,
    createVisualizerFrameGate,
    foregroundFrameFps,
    frameBudgetFps,
    getVisualizerFrameBudget,
    getVisualizerFrameCover,
    resolveVisualizerFrameBudget,
    setVisualizerFrameBudget,
    setVisualizerFrameCover,
    subscribeVisualizerFrameBudget,
    subscribeVisualizerFrameCover,
} from '../../../src/components/visualizer/frameBudget';
import {
    getGlobalVisualizerFrameRate,
    setGlobalVisualizerFrameRate,
} from '../../../src/utils/frameRateLimiter';

afterEach(() => {
    setVisualizerFrameBudget('full');
    setVisualizerFrameCover({ panelOpen: false, occluded: false });
    // 上限在 jsdom 里会真的替换 window.requestAnimationFrame，测完必须还原。
    if (typeof window !== 'undefined') {
        setGlobalVisualizerFrameRate('off');
    }
});

describe('resolveVisualizerFrameBudget', () => {
    const onPlayer = { playerVisible: true, occluded: false };

    it('draws at full rate while the picture is in front of the listener', () => {
        expect(resolveVisualizerFrameBudget({ ...onPlayer, panelOpen: false, settingsOpen: false })).toBe('full');
    });

    it('keeps a slow animation going under a half-transparent panel', () => {
        expect(resolveVisualizerFrameBudget({ ...onPlayer, panelOpen: true, settingsOpen: false })).toBe('dim');
        expect(resolveVisualizerFrameBudget({ ...onPlayer, panelOpen: false, settingsOpen: true })).toBe('dim');
    });

    it('drops to the sparse rate while the wall covers it', () => {
        expect(resolveVisualizerFrameBudget({
            playerVisible: false, occluded: true, panelOpen: false, settingsOpen: false,
        })).toBe('sparse');
    });

    it('treats a panel over the wall as dim rather than sparse', () => {
        expect(resolveVisualizerFrameBudget({
            playerVisible: false, occluded: true, panelOpen: true, settingsOpen: false,
        })).toBe('dim');
    });

    it('never runs at full rate while the library is in front, seam or no seam', () => {
        // 信息条默认始终透明，`occluded` 因此是 false——但可视化只透过那条窄缝露出来。
        expect(resolveVisualizerFrameBudget({
            playerVisible: false, occluded: false, panelOpen: false, settingsOpen: false,
        })).toBe('dim');
    });
});

describe('frame budget store', () => {
    it('starts unlimited and reports every change to subscribers', () => {
        const seen: string[] = [];
        const unsubscribe = subscribeVisualizerFrameBudget(next => seen.push(next));
        expect(getVisualizerFrameBudget()).toBe('full');
        setVisualizerFrameBudget('sparse');
        setVisualizerFrameBudget('sparse');
        setVisualizerFrameBudget('dim');
        unsubscribe();
        setVisualizerFrameBudget('full');
        expect(seen).toEqual(['sparse', 'dim']);
        expect(frameBudgetFps('full')).toBe(0);
        expect(frameBudgetFps('dim')).toBe(30);
        expect(frameBudgetFps('sparse')).toBe(12);
    });
});

describe('createVisualizerFrameGate', () => {
    it('lets every frame through at full rate', () => {
        const gate = createVisualizerFrameGate();
        expect(gate.shouldDraw(0)).toBe(true);
        expect(gate.shouldDraw(4)).toBe(true);
        expect(gate.shouldDraw(5)).toBe(true);
        gate.dispose();
    });

    it('drops frames down to the sparse rate', () => {
        setVisualizerFrameBudget('sparse');
        const gate = createVisualizerFrameGate();
        // 12 fps ≈ 83 ms 一帧（留 1 ms 余量 → 82.33 ms）。
        expect(gate.shouldDraw(1000)).toBe(true);
        expect(gate.shouldDraw(1004)).toBe(false);
        expect(gate.shouldDraw(1041)).toBe(false);
        expect(gate.shouldDraw(1082)).toBe(false);
        expect(gate.shouldDraw(1083)).toBe(true);
        expect(gate.shouldDraw(1087)).toBe(false);
        gate.dispose();
    });

    it('starts drawing again right away when the budget changes', () => {
        const gate = createVisualizerFrameGate();
        expect(gate.shouldDraw(0)).toBe(true);
        setVisualizerFrameBudget('dim');
        expect(gate.shouldDraw(1)).toBe(true);
        expect(gate.shouldDraw(2)).toBe(false);
        setVisualizerFrameBudget('full');
        expect(gate.shouldDraw(3)).toBe(true);
        gate.dispose();
    });
});

describe('the foreground circle (the lyric card)', () => {
    it('is not held back just because the library is in front', () => {
        // 卡片墙从来不是「播放页」，档位对它是 dim；歌词卡本身就是用户在看的东西，不跟着降。
        setVisualizerFrameBudget('dim');
        expect(foregroundFrameFps()).toBe(0);
    });

    it('slows down under a panel and further under a full cover', () => {
        setVisualizerFrameCover({ panelOpen: true, occluded: false });
        expect(foregroundFrameFps()).toBe(30);
        setVisualizerFrameCover({ panelOpen: true, occluded: true });
        expect(foregroundFrameFps()).toBe(12);
        setVisualizerFrameCover({ panelOpen: false, occluded: false });
        expect(foregroundFrameFps()).toBe(0);
    });

    it('only tells its listeners when the cover really changes', () => {
        const seen: boolean[] = [];
        const unsubscribe = subscribeVisualizerFrameCover(next => seen.push(next.panelOpen));
        expect(getVisualizerFrameCover()).toEqual({ panelOpen: false, occluded: false });
        setVisualizerFrameCover({ panelOpen: true, occluded: false });
        setVisualizerFrameCover({ panelOpen: true, occluded: false });
        setVisualizerFrameCover({ panelOpen: false, occluded: true });
        unsubscribe();
        setVisualizerFrameCover({ panelOpen: false, occluded: false });
        expect(seen).toEqual([true, false]);
    });

    it('lets every frame through while the card is the thing being looked at', () => {
        const gate = createForegroundFrameGate();
        expect(gate.shouldDraw(0)).toBe(true);
        expect(gate.shouldDraw(4)).toBe(true);
        gate.dispose();
    });

    it('drops frames while covered, and resumes as soon as the cover lifts', () => {
        setVisualizerFrameCover({ panelOpen: true, occluded: false });
        const gate = createForegroundFrameGate();
        // 30 fps ≈ 33.33 ms（留 1 ms 余量 → 32.33 ms）。
        expect(gate.shouldDraw(1000)).toBe(true);
        expect(gate.shouldDraw(1010)).toBe(false);
        expect(gate.shouldDraw(1031)).toBe(false);
        expect(gate.shouldDraw(1033)).toBe(true);

        setVisualizerFrameCover({ panelOpen: false, occluded: false });
        expect(gate.shouldDraw(1037)).toBe(true);
        gate.dispose();
    });

    it('follows the global cap too, since a covered card is a background one', () => {
        if (typeof window === 'undefined') return;
        setVisualizerFrameCover({ panelOpen: true, occluded: false });
        setGlobalVisualizerFrameRate(60);
        // 上限 60 时 dim 档也是 30 fps。
        expect(foregroundFrameFps()).toBe(30);
        const gate = createForegroundFrameGate();
        expect(gate.shouldDraw(2000)).toBe(true);
        expect(gate.shouldDraw(2010)).toBe(false);
        expect(gate.shouldDraw(2033)).toBe(true);
        gate.dispose();
    });
});

describe('the global frame rate cap', () => {
    it('is off until something turns it on', () => {
        expect(getGlobalVisualizerFrameRate()).toBe('off');
    });

    it('derives the background tiers from the cap instead of fixed rates', () => {
        expect(budgetFpsForCap('full', 'off')).toBe(0);
        expect(budgetFpsForCap('dim', 'off')).toBe(30);
        expect(budgetFpsForCap('sparse', 'off')).toBe(12);

        expect(budgetFpsForCap('full', 120)).toBe(120);
        expect(budgetFpsForCap('dim', 120)).toBe(60);
        expect(budgetFpsForCap('sparse', 120)).toBe(30);

        expect(budgetFpsForCap('full', 90)).toBe(90);
        expect(budgetFpsForCap('dim', 90)).toBe(45);
        expect(budgetFpsForCap('sparse', 90)).toBe(23);

        expect(budgetFpsForCap('full', 60)).toBe(60);
        expect(budgetFpsForCap('dim', 60)).toBe(30);
        expect(budgetFpsForCap('sparse', 60)).toBe(15);
    });

    it('keeps the background above a handful of frames even under a low cap', () => {
        expect(budgetFpsForCap('dim', 60)).toBeGreaterThanOrEqual(10);
        expect(budgetFpsForCap('sparse', 60)).toBeGreaterThanOrEqual(5);
    });

    it('feeds the cap into the live rates and lets gates follow a cap change', () => {
        if (typeof window === 'undefined') return;
        setVisualizerFrameBudget('dim');
        const gate = createVisualizerFrameGate();
        // 没有上限时 dim = 30 fps（33.33 ms，留 1 ms 余量）。
        expect(gate.shouldDraw(1000)).toBe(true);
        expect(gate.shouldDraw(1010)).toBe(false);

        setGlobalVisualizerFrameRate(120);
        // dim 变成 60 fps（16.67 → 15.67 ms），同样 10 ms 之后就该放行。
        expect(frameBudgetFps('dim')).toBe(60);
        expect(gate.shouldDraw(2000)).toBe(true);
        expect(gate.shouldDraw(2016)).toBe(true);
        gate.dispose();
    });
});
