// src/components/floating-player/chrome/automixProgress.ts

/** 跑完就是 1；描边和封面环都用 0–1 这一套比例。 */
export const AUTOMIX_PROGRESS_DONE = 1;

export interface AutomixProgressSeed {
    /** 已经走过的比例，0–1。中途接手时不为 0。 */
    fromRatio: number;
    /** 还剩多少秒要跑；<= 0 表示这一次混音已经到点，不需要再动。 */
    remainingSec: number;
}

/**
 * 一次混音在某一刻该从哪儿起步、还要跑多久。
 *
 * 线性，而且必须线性：这条进度就是这次混音的时钟，缓动会把端点放到音频不在的位置上。
 * `startAtMs` 是混音已经走过的毫秒数（`TransitionBorderCue.startAtMs`），接手在混音
 * 中途时不为 0——从一个非 0 的起点接着跑，才不会和听到的音频差一大截。
 */
export const resolveAutomixProgress = (seconds: number, startAtMs: number): AutomixProgressSeed => {
    const totalMs = Number.isFinite(seconds) ? seconds * 1000 : 0;

    // 没有长度（或长度非法）没有能跑的东西：直接报完成，调用方不挂动画。
    if (totalMs <= 0) {
        return { fromRatio: AUTOMIX_PROGRESS_DONE, remainingSec: 0 };
    }

    const elapsedMs = Number.isFinite(startAtMs) ? Math.max(0, startAtMs) : 0;
    const fromRatio = Math.min(AUTOMIX_PROGRESS_DONE, elapsedMs / totalMs);

    return {
        fromRatio,
        remainingSec: Math.max(0, (totalMs - elapsedMs) / 1000),
    };
};
