import { describe, expect, it } from 'vitest';
import { SESSION_GAP_MS, longestSessionMs } from '../../../../src/services/history/historyStats';

// 「单次听歌最久」要的是「一口气连着听了几首」，不是最长的一首歌。
// 一段的起点是第一首的开始，终点是最后一首的结束；中间空档小于 SESSION_GAP_MS 就算同一段。

const MINUTE = 60_000;
const at = (minute: number, heardMinutes: number) => ({
    startedAt: minute * MINUTE,
    heardMs: heardMinutes * MINUTE,
});

describe('longestSessionMs', () => {
    it('returns 0 when nothing was played', () => {
        expect(longestSessionMs([])).toBe(0);
    });

    it('measures one song as that song, not as zero', () => {
        expect(longestSessionMs([at(0, 4)])).toBe(4 * MINUTE);
    });

    it('joins songs that follow each other into a single session', () => {
        // 4 分钟一首、接 3 分钟一首、再接 5 分钟一首，中间只隔几秒。
        const events = [at(0, 4), at(4.2, 3), at(7.3, 5)];
        // 从第一首开始到最后一首结束：7.3 + 5 = 12.3 分钟。
        expect(longestSessionMs(events)).toBe(Math.round(12.3 * MINUTE));
    });

    it('starts a new session once the gap is longer than the allowance', () => {
        const events = [at(0, 4), at(4.2, 3), at(40, 4), at(44.1, 2)];
        // 第一段 7.2 分钟，第二段从 40 到 46.1 = 6.1 分钟 —— 取长的那段。
        expect(longestSessionMs(events)).toBe(Math.round(7.2 * MINUTE));
        expect(longestSessionMs(events)).toBeGreaterThan(Math.round(6.1 * MINUTE));
    });

    it('keeps the longest run when several are separated', () => {
        // 第一段 4 分钟；第二段一口气 30 分钟（中间那段空档远大于允许值）；
        // 第三段 6 分钟。取最长的那段。
        const events = [at(0, 4), at(20, 30), at(120, 3), at(123, 3)];
        expect(longestSessionMs(events)).toBe(Math.round(30 * MINUTE));
    });

    it('honours a custom gap and does not care about input order', () => {
        const shuffled = [at(7.3, 5), at(0, 4), at(4.2, 3)];
        expect(longestSessionMs(shuffled)).toBe(Math.round(12.3 * MINUTE));
        // 空档放宽到两小时，三首并成一段。
        expect(longestSessionMs(shuffled, 2 * 60 * MINUTE)).toBe(Math.round(12.3 * MINUTE));
        // 空档收紧到 5 秒，三首各自成段 —— 最长的那首 5 分钟。
        expect(longestSessionMs(shuffled, 5_000)).toBe(Math.round(5 * MINUTE));
    });

    it('a zero-length gap still groups songs that overlap', () => {
        const events = [at(0, 4), at(2, 4)];
        expect(longestSessionMs(events, 0)).toBe(Math.round(6 * MINUTE));
    });

    it('exposes the default allowance as ten minutes', () => {
        expect(SESSION_GAP_MS).toBe(10 * MINUTE);
    });
});
