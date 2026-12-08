// src/components/visualizer/frameBudget.ts
// 可视化的「帧预算」：同一份画面在三种可见度下花多少帧。
//
// 实测（241 Hz 屏，卡片墙上有歌在放）：可视化被墙完全盖住时仍有 964 次 rAF/秒在跑，
// 主线程 300 ms/s，而把宿主 display:none 之后成本几乎不变——因为「看不见」不等于「不画」。
// 反过来直接卸载代价是 400–670 ms 的重建，也不可取。所以走第三条路：继续画，但按可见度降帧；
// 完全盖住时再把动态背景停掉（那一层在墙后面是真的看不见）。
//
// 三档（都是**相对于全局帧率上限**的）：
// - full  播放页/可视化真的在眼前：跑满上限。
// - dim   半透明的东西盖着它（面板、设置子页、墙透出画面）：上限的一半，仍看得出在动。
// - sparse 墙把它整块盖住：上限的四分之一，只留一点动感；背景层同时转静态。
//
// 上限来自设置页的「全局帧率上限」（`src/utils/frameRateLimiter.ts`，关闭即 'off'）。没有上限时
// 三档回落到 0 / 30 / 12 fps——也就是说开上限的人会同时得到「后台更省」，没开的人行为不变。
//
// 用不进 React state 的模块级单例：命令式样式 runtime 在 rAF 回调里直接问它。
// 组件里要读当前档位时用下面的 useVisualizerFrameBudget（只在换档时重渲染一次，不是逐帧）。
//
// 消费者分两类：后台画面（可视化样式，跟着档位走）与前台画面（库的歌词卡——它自己就是用户在看的
// 东西，只有被盖住时才降帧，见 `foregroundFrameFps`）。

import { useSyncExternalStore } from 'react';
import type { VisualizerFrameRate } from '../../types';
import {
    getGlobalVisualizerFrameRate,
    subscribeGlobalVisualizerFrameRate,
} from '../../utils/frameRateLimiter';

export type VisualizerFrameBudget = 'full' | 'dim' | 'sparse';

/**
 * 眼下盖在画面上的东西：半透明的一层，或者整块挡住的遮挡。上面那个档位已经把这两件事折成一个值，
 * 但「自己就是前台画面」的循环（歌词卡）没法只读档位：对它来说 dim 是常态——歌词卡长在库的卡片墙上，
 * 而墙从来不是「播放页」。
 */
export type VisualizerFrameCover = {
    /** 半透明的面板或设置子页盖在身前。 */
    panelOpen: boolean;
    /** 整块盖住，一点都看不见。 */
    occluded: boolean;
};

const UNCOVERED: VisualizerFrameCover = { panelOpen: false, occluded: false };

/** 没有全局上限时每档的目标帧率；0 表示不限帧。 */
const UNCAPPED_BUDGET_FPS: Record<VisualizerFrameBudget, number> = {
    full: 0,
    dim: 30,
    sparse: 12,
};

// 有上限时后台档位的下限：上限再低也不至于把循环压到个位数帧，否则「还在动」的观感就没了。
const MIN_DIM_FPS = 10;
const MIN_SPARSE_FPS = 5;

// 与 `shouldProcessFrameAtRate` 用的是同一个 1 ms 余量，避免 60 Hz 屏上被误判成「不到一帧」。
const FRAME_INTERVAL_TOLERANCE_MS = 1;

let currentBudget: VisualizerFrameBudget = 'full';
const listeners = new Set<(next: VisualizerFrameBudget) => void>();

let currentCover: VisualizerFrameCover = UNCOVERED;
const coverListeners = new Set<(next: VisualizerFrameCover) => void>();

export const getVisualizerFrameBudget = () => currentBudget;

export const getVisualizerFrameCover = () => currentCover;

/** 这一档在给定上限下的目标帧率；0 表示不限帧。抽成纯函数，方便直接测换算规则。 */
export const budgetFpsForCap = (budget: VisualizerFrameBudget, cap: VisualizerFrameRate) => {
    if (cap === 'off') {
        return UNCAPPED_BUDGET_FPS[budget];
    }

    if (budget === 'full') {
        return cap;
    }

    return budget === 'dim'
        ? Math.max(MIN_DIM_FPS, Math.round(cap / 2))
        : Math.max(MIN_SPARSE_FPS, Math.round(cap / 4));
};

/** 这一档的目标帧率；0 表示不限帧。会读当下生效的全局上限。 */
export const frameBudgetFps = (budget: VisualizerFrameBudget) => (
    budgetFpsForCap(budget, getGlobalVisualizerFrameRate())
);

export const setVisualizerFrameBudget = (next: VisualizerFrameBudget) => {
    // 开发期 A/B 旋钮：devtools 里 `window.__FORCE_FRAME_BUDGET = 'sparse'` 之后每一次写入都会被改成那一档，
    // 用来在同一页面、同一画面下单独量某一档的成本（生产构建里这段被剥掉）。
    const forced = import.meta.env.DEV && typeof window !== 'undefined'
        ? (window as unknown as { __FORCE_FRAME_BUDGET?: VisualizerFrameBudget }).__FORCE_FRAME_BUDGET
        : undefined;
    if (forced === 'full' || forced === 'dim' || forced === 'sparse') next = forced;
    if (next === currentBudget) return;
    currentBudget = next;
    for (const listener of listeners) listener(next);
};

/**
 * 记下「眼下谁盖在画面上」。与档位分开存，是因为「自己就是前台」的循环要区分 dim 的两种来源：
 * 播放页上开了面板（该降）与卡片墙上本来就没有播放页（不该降）。
 */
export const setVisualizerFrameCover = (next: VisualizerFrameCover) => {
    if (next.panelOpen === currentCover.panelOpen && next.occluded === currentCover.occluded) return;
    currentCover = next;
    for (const listener of coverListeners) listener(next);
};

export const subscribeVisualizerFrameCover = (listener: (next: VisualizerFrameCover) => void) => {
    coverListeners.add(listener);
    return () => {
        coverListeners.delete(listener);
    };
};

/**
 * 「画面本身就是前台」的循环（歌词卡）该跑多少帧；0 表示不额外限帧。
 *
 * 没人盖着时不限帧——卡片墙上的歌词就是用户在看的东西，给它 30 fps 只会显得卡；被半透明面板盖住
 * 才退到 dim，整块盖住才退到 sparse。全局帧率上限仍然由被替换过的 rAF 管着，这里不重复施加。
 */
export const foregroundFrameFps = () => {
    if (currentCover.occluded) return frameBudgetFps('sparse');
    if (currentCover.panelOpen) return frameBudgetFps('dim');
    return 0;
};

export const subscribeVisualizerFrameBudget = (listener: (next: VisualizerFrameBudget) => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

/**
 * 换档、改全局上限、或者画面被盖住的方式变了，都会通知：目标帧率是这几件事的函数，只订阅其中
 * 一件会在其余两件变化时留着旧帧率。回调参数是当下的档位。
 */
export const subscribeVisualizerFrameRate = (listener: (budget: VisualizerFrameBudget) => void) => {
    const unsubscribeBudget = subscribeVisualizerFrameBudget(listener);
    const unsubscribeCap = subscribeGlobalVisualizerFrameRate(() => listener(currentBudget));
    const unsubscribeCover = subscribeVisualizerFrameCover(() => listener(currentBudget));
    return () => {
        unsubscribeBudget();
        unsubscribeCap();
        unsubscribeCover();
    };
};

/** 组件里读当前档位：换档才重渲染一次。 */
export const useVisualizerFrameBudget = () => useSyncExternalStore(
    subscribeVisualizerFrameBudget,
    getVisualizerFrameBudget,
    getVisualizerFrameBudget,
);

/** 组件里读这一档当下的实际帧率（0 = 不限）；换档或改上限都会重渲染一次。 */
export const useVisualizerFrameBudgetFps = () => useSyncExternalStore(
    subscribeVisualizerFrameRate,
    () => frameBudgetFps(currentBudget),
    () => frameBudgetFps(currentBudget),
);

/**
 * 由四处可见度信号决定这一档。
 *
 * 注意 `occluded` 只代表「整块盖住、一点都看不见」——信息条默认是始终透明的，所以卡片墙在前时它
 * 通常是 false，而这时可视化其实只透过那条窄缝露出一点。因此不能用「没被完全遮挡」推出 full：
 * 除了播放页在最前，其余时候框住它的都是别的东西，最高只给 dim。
 */
export const resolveVisualizerFrameBudget = ({
    playerVisible,
    occluded,
    panelOpen,
    settingsOpen,
}: {
    /** 播放页在最前（可视化真的在眼前）。 */
    playerVisible: boolean;
    /** 库舞台整块盖住播放页、一点都看不见。 */
    occluded: boolean;
    panelOpen: boolean;
    settingsOpen: boolean;
}): VisualizerFrameBudget => {
    if (occluded) return panelOpen || settingsOpen ? 'dim' : 'sparse';
    if (!playerVisible) return 'dim';
    return panelOpen || settingsOpen ? 'dim' : 'full';
};

/**
 * 给自建 rAF 循环用的闸门：`shouldDraw(now)` 为 true 的这一帧才画。
 * fps 为 0 时恒为 true（不改变现有行为）。用完 `dispose()`。
 */
const createRateGate = (readFps: () => number) => {
    let fps = readFps();
    let lastDrawMs = 0;
    const unsubscribe = subscribeVisualizerFrameRate(() => {
        fps = readFps();
        lastDrawMs = 0;
    });

    return {
        shouldDraw: (nowMs: number) => {
            if (fps === 0) return true;
            const intervalMs = 1000 / fps - FRAME_INTERVAL_TOLERANCE_MS;
            if (lastDrawMs === 0 || nowMs - lastDrawMs >= intervalMs) {
                lastDrawMs = nowMs;
                return true;
            }
            return false;
        },
        dispose: unsubscribe,
    };
};

/** 后台画面（可视化样式自己）的闸门：跟着三档档位走。 */
export const createVisualizerFrameGate = () => createRateGate(() => frameBudgetFps(currentBudget));

/** 前台画面（歌词卡）的闸门：只有被盖住才降帧，见 `foregroundFrameFps`。 */
export const createForegroundFrameGate = () => createRateGate(foregroundFrameFps);
