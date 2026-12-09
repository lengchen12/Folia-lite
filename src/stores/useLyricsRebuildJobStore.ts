import { create } from 'zustand';
import { applyLyricsRebuild, type LyricsRebuildRow } from '../services/lyrics/lyricsRebuild';

// src/stores/useLyricsRebuildJobStore.ts
//
// 「重构歌词」的写入任务。放在 store 里而不是面板组件里，是因为面板关掉以后任务要继续跑：
// 用户点完确认就可以把窗口收起来，回来时进度和结果还在。进度按首推进，不按批次。

type LyricsRebuildJobState = {
    running: boolean;
    finished: boolean;
    done: number;
    total: number;
    written: number;
    failed: number;
    /** 交给面板显示的一句话结果；失败明细在批次日志里。 */
    start: (rows: LyricsRebuildRow[]) => Promise<void>;
    reset: () => void;
};

const IDLE = {
    running: false,
    finished: false,
    done: 0,
    total: 0,
    written: 0,
    failed: 0,
} as const;

const appendLog = async (rows: LyricsRebuildRow[]): Promise<void> => {
    try {
        await window.electron?.appendLyricsRebuildLog?.(rows.map(row => ({
            at: new Date().toISOString(),
            songId: row.songId,
            title: row.title,
            verdict: row.verdict,
            tier: row.next.tier,
            lines: row.next.lines,
        })));
    } catch {
        // 日志是旁路，写不进去不影响结果。
    }
};

export const useLyricsRebuildJobStore = create<LyricsRebuildJobState>()((set, get) => ({
    ...IDLE,

    start: async (rows) => {
        if (get().running || rows.length === 0) return;
        set({ running: true, finished: false, done: 0, total: rows.length, written: 0, failed: 0 });
        let outcome: Awaited<ReturnType<typeof applyLyricsRebuild>> = { written: 0, failed: 0, errors: [] };
        try {
            outcome = await applyLyricsRebuild(rows, {
                onProgress: (done, total) => set({ done, total }),
            });
        } finally {
            // 即使写入器意外抛出（它内部逐条 try，理论上只剩编程错误），也不能让面板永远停在「正在写入」。
            set({
                running: false,
                finished: true,
                done: rows.length,
                total: rows.length,
                written: outcome.written,
                failed: outcome.failed,
            });
        }
        await appendLog(rows);
    },

    reset: () => set({ ...IDLE }),
}));
