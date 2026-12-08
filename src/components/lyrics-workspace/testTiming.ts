import type { EditableDraftLine } from '../../utils/lyrics/lyricsDraftEdit';

// src/components/lyrics-workspace/testTiming.ts
// 「测试」页要用的两个纯函数：把毫秒写成 mm:ss，以及「这一刻该亮哪一行」。
//
// 抽出来单测而不是留在组件里，是因为高亮的边界条件（还没到第一行、正好落在行首、
// 落在两行之间、行没有时间）是这一页唯一的逻辑，出错时表现为「亮早/亮晚」，很难开窗复现。
export const formatTestClock = (ms: number): string => {
    if (!Number.isFinite(ms) || ms <= 0) return '--:--';
    const total = Math.floor(ms / 1000);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

/**
 * 当前播放位置落在第几行；返回 -1 表示还没进到第一行。
 * 没有开始时间（startMs <= 0）的行不参与——它们还在等第 3 步对齐。
 */
export const activeLineIndexAt = (lines: readonly EditableDraftLine[], seconds: number): number => {
    const ms = seconds * 1000;
    let active = -1;
    for (const line of lines) {
        if (line.startMs <= 0) continue;
        if (line.startMs > ms) break;
        active = line.index;
    }
    return active;
};
