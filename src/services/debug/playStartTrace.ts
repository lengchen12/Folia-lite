// src/services/debug/playStartTrace.ts
//
// 换歌时「从按键到出声」各步的时间点。只在性能量具打开的窗口里（probe.cjs 的 begin/end 置位
// `window.__FOLIA_PERF_TRACE__`）记 `performance.mark`，平时一行都不记，也不发 IPC。
// 量具在记录结束时读这些 `play:*` 时间点，拆出每一步的耗时。
// 观测失败不能影响播放，所以全部包在 try 里。

type PerfTraceWindow = Window & { __FOLIA_PERF_TRACE__?: boolean };

export const PLAY_START_MARK_PREFIX = 'play:';

export const markPlayStart = (step: string): void => {
    try {
        if (typeof window === 'undefined') return;
        if ((window as PerfTraceWindow).__FOLIA_PERF_TRACE__ !== true) return;
        if (typeof performance === 'undefined' || typeof performance.mark !== 'function') return;
        performance.mark(`${PLAY_START_MARK_PREFIX}${step}`);
    } catch {
        // 观测失败不影响播放。
    }
};
