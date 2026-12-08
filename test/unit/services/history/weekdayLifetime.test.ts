import { describe, expect, it } from 'vitest';
import { weekdayDailyHistogram } from '../../../../src/services/history/historyStats';
import type { PlayDaily } from '../../../../src/types/localHistory';

// src/services/history/historyStats.ts 的「全历史周度」口径：
// 它看按天表（永不剪），所以周度分布不随统计窗口变化。

const row = (day: number, songId: string, plays: number): PlayDaily => ({
    id: `${day}:${songId}`,
    day,
    songId,
    plays,
    completed: 0,
    skipped: 0,
    heardMs: 0,
    legacy: 0,
});

describe('weekdayDailyHistogram', () => {
    it('gives seven zero buckets when there is nothing to count', () => {
        expect(weekdayDailyHistogram([])).toEqual([0, 0, 0, 0, 0, 0, 0]);
    });

    it('places day numbers on the right weekday (0 = Sunday, as Date#getDay)', () => {
        // 天号 0 是 1970-01-01（星期四），所以它落在 index 4。
        expect(weekdayDailyHistogram([row(0, 'a', 1)])).toEqual([0, 0, 0, 0, 1, 0, 0]);
        // 天号 3 是星期日，落在 index 0。
        expect(weekdayDailyHistogram([row(3, 'a', 1)])).toEqual([1, 0, 0, 0, 0, 0, 0]);
    });

    it('sums every row of the same weekday', () => {
        // 天号 0 与 7 都是星期四（index 4），天号 1 是星期五（index 5）。
        const rows = [row(0, 'a', 2), row(7, 'b', 3), row(1, 'c', 5)];
        expect(weekdayDailyHistogram(rows)).toEqual([0, 0, 0, 0, 5, 5, 0]);
    });
});
