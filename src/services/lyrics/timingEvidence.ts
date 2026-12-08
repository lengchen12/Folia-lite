// src/services/lyrics/timingEvidence.ts
// 人声证据：这一行的行首离最近的人声起音有多远、行尾被人声收掉了多少。
//
// 只在内存里活（同一会话、同一首歌），给时间轴上的淡标记用：它**不落库、不进 `.fia`、
// 不改变任何时间**。理由有两个：一是证据描述的是一次测量（这一次分出来的人声），换个会话
// 就是旧数据；二是它只用来提示「这一行值得听一遍」，真正的修正仍然由用户按 ↑↓ / Ctrl+↑↓ 做。
//
// 键用「行起点毫秒」而不是行号：用户拖动或删行时行号会变，行起点不会（行首本来就是歌词
// 给的那个时间，我们不自动改它）。

export interface LineTimingEvidence {
    /** 行起点（毫秒，取整）→ 最近人声起音 − 行起点（毫秒，正数 = 行首比人声晚）。 */
    startDriftMs: Record<number, number>;
    /** 行起点（毫秒，取整）→ 这一行被收掉的窗口长度（毫秒）。 */
    trimmedMs: Record<number, number>;
}

const cache = new Map<string, LineTimingEvidence>();

export const writeTimingEvidence = (songId: string, evidence: LineTimingEvidence): void => {
    if (Object.keys(evidence.startDriftMs).length === 0 && Object.keys(evidence.trimmedMs).length === 0) {
        cache.delete(songId);
        return;
    }
    cache.set(songId, evidence);
};

export const readTimingEvidence = (songId: string): LineTimingEvidence | null => cache.get(songId) ?? null;

export const clearTimingEvidence = (songId: string): void => {
    cache.delete(songId);
};

/** 时间轴上按行起点取证据；没有就返回 null。 */
export const evidenceAt = (
    evidence: LineTimingEvidence | null | undefined,
    startMs: number,
): { startDriftMs: number | null; trimmedMs: number | null } => {
    if (!evidence) return { startDriftMs: null, trimmedMs: null };
    const key = Math.round(startMs);
    return {
        startDriftMs: evidence.startDriftMs[key] ?? null,
        trimmedMs: evidence.trimmedMs[key] ?? null,
    };
};
