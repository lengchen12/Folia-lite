// src/library/suites/bravais/middleBar/middleBarStore.ts
//
// 中间控制栏**唯一**的交互状态。四向模式的互斥靠一个字段（mode）而不是四个布尔，
// 从根上排掉「两个节点同时高亮」这种 bug。组件里不许出现 setState 式的局部交互状态，
// 也不许 querySelector 改类名——那是 §7「禁止直接操作 DOM 修改业务状态」。
//
// 只放离散值，不放逐帧值（时间 / 频谱 / 包络仍归 src/stores/motionSignals.ts）。

import { create } from 'zustand';
import type { MiddleBarMode } from './middleBarTypes';

export type MiddleBarState = {
    /** 四选一。切换是幂等的：同一个模式再点一次不会产生新对象，避免无意义重渲染。 */
    mode: MiddleBarMode;
    /** 队列面板开着没有：队列节点点第二次应该是「关」，不是「再切一次模式」。 */
    queueOpen: boolean;

    setMode: (mode: MiddleBarMode) => void;
    setQueueOpen: (open: boolean) => void;
    /** 点队列节点：开着就关，关着就开。 */
    toggleQueue: () => void;
};

// 注意这里**不**放 playing / activeNav：
// - playing 的唯一真相是播放器，塞进 store 就会有两个真相；
// - activeNav 的唯一真相是库当前页签（seam 手里的 layer），同理。
// store 只装「用户在这块 UI 上做的选择」。
export const useMiddleBarStore = create<MiddleBarState>((set) => ({
    mode: 'familiar',
    queueOpen: false,

    setMode: (mode) => set((state) => (state.mode === mode ? state : { mode })),
    setQueueOpen: (queueOpen) => set({ queueOpen }),
    toggleQueue: () => set((state) => ({ queueOpen: !state.queueOpen })),
}));

/** 四个节点在圆周上的角度：0° 熟悉、90° 列表、180° 陌生、270° 随机。 */
export const MODE_DEGREES: Record<MiddleBarMode, number> = {
    familiar: 0,
    stranger: 90,
    shuffle: 270,
    queue: 0,
};

/**
 * 两个版式共用的「点节点」逻辑，省得竖版横板各写一遍再走样：
 * - 队列：开着就关，关着就切到队列模式并开面板；
 * - 其余三个：切模式、顺手关掉队列面板。
 */
export function useModeSelection(actions: {
    onModeChange?: (mode: MiddleBarMode) => void;
    onOpenQueue: () => void;
}) {
    const mode = useMiddleBarStore((state) => state.mode);
    const queueOpen = useMiddleBarStore((state) => state.queueOpen);
    const setMode = useMiddleBarStore((state) => state.setMode);
    const setQueueOpen = useMiddleBarStore((state) => state.setQueueOpen);

    const select = (next: MiddleBarMode) => {
        if (next === 'queue') {
            if (queueOpen) {
                setQueueOpen(false);
                return;
            }
            setMode('queue');
            setQueueOpen(true);
            actions.onOpenQueue();
            return;
        }
        if (queueOpen) setQueueOpen(false);
        setMode(next);
        actions.onModeChange?.(next);
    };

    return { mode, queueOpen, select };
}
