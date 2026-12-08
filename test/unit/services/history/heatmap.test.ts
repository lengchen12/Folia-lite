import { describe, expect, it } from 'vitest';
import {
    buildListeningHeatmap,
    heatmapDayToDate,
    heatmapWeekdayIndex,
    HEATMAP_WEEKS,
} from '../../../../src/services/history/historyHeatmap';
import type { PlayDaily } from '../../../../src/types/localHistory';

// src/services/history/historyHeatmap.ts 的口径测试。
// 三件事最容易写错，所以逐条钉住：周一对齐、铺满不间断的日历、强度按分位数而不是线性。

const dayOf = (year: number, month: number, day: number): number =>
    Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);

const row = (day: number, heardMs: number, songId = 's1'): PlayDaily => ({
    id: `${day}:${songId}`,
    day,
    songId,
    plays: 1,
    completed: 0,
    skipped: 0,
    heardMs,
    legacy: 0,
});

describe('buildListeningHeatmap', () => {
    const endDay = dayOf(2026, 11, 21);

    it('starts the grid on a Monday so every column is one week', () => {
        const heatmap = buildListeningHeatmap([], endDay);
        expect(heatmapWeekdayIndex(heatmap.startDay)).toBe(0);
        expect(heatmap.endDay).toBe(endDay);
        expect(heatmap.cells.length % 7).toBe(0);
        expect(heatmap.weeks).toBe(heatmap.cells.length / 7);
    });

    it('lays out exactly the configured weeks without gaps, ending on this week', () => {
        const heatmap = buildListeningHeatmap([], endDay);
        expect(heatmap.cells.length).toBe(HEATMAP_WEEKS * 7);
        expect(heatmap.weeks).toBe(HEATMAP_WEEKS);
        for (let index = 1; index < heatmap.cells.length; index += 1) {
            expect(heatmap.cells[index].day).toBe(heatmap.cells[index - 1].day + 1);
        }
        expect(heatmap.cells.some(cell => cell.day === endDay)).toBe(true);
        // 最后一列就是本周：今天之后补到周日的格子都在这一列里。
        expect(Math.floor((heatmap.cells.at(-1)!.day - heatmap.startDay) / 7)).toBe(HEATMAP_WEEKS - 1);
        // 末尾补到周日：最后一格是周日，不是「今天」。
        expect(heatmapWeekdayIndex(heatmap.cells.at(-1)!.day)).toBe(6);
    });

    it('puts a leap day on its own square', () => {
        const heatmap = buildListeningHeatmap([], dayOf(2028, 3, 1));
        const leap = heatmap.cells.find(cell => cell.day === dayOf(2028, 2, 29));
        expect(leap).toBeDefined();
        expect(heatmapDayToDate(leap!.day).getUTCDate()).toBe(29);
        expect(heatmapDayToDate(leap!.day).getUTCMonth()).toBe(1);
    });

    it('sums the rows of one day into one square', () => {
        const heatmap = buildListeningHeatmap([row(endDay, 60_000, 'a'), row(endDay, 90_000, 'b')], endDay);
        const cell = heatmap.cells.find(item => item.day === endDay);
        expect(cell?.heardMs).toBe(150_000);
        expect(cell?.plays).toBe(2);
    });

    it('grades intensity by quartiles of the days that have listening', () => {
        const days = [1, 2, 3, 4].map(offset => endDay - offset);
        const heatmap = buildListeningHeatmap(
            [row(days[0], 10 * 60_000), row(days[1], 20 * 60_000), row(days[2], 30 * 60_000), row(days[3], 60 * 60_000)],
            endDay,
        );
        const levels = days.map(day => heatmap.cells.find(cell => cell.day === day)?.level);
        // 四天各占一个四分位：从最轻到最重正好 1..4。
        expect(levels).toEqual([1, 2, 3, 4]);
    });

    it('keeps days without listening at level zero', () => {
        const heatmap = buildListeningHeatmap([row(endDay, 30 * 60_000)], endDay);
        expect(heatmap.cells.find(cell => cell.day === endDay)?.level).toBeGreaterThan(0);
        expect(heatmap.cells[0].level).toBe(0);
        expect(heatmap.cells[0].heardMs).toBe(0);
    });

    it('returns an all-zero grid for an empty history', () => {
        const heatmap = buildListeningHeatmap([], endDay);
        expect(heatmap.cells.every(cell => cell.level === 0)).toBe(true);
        expect(heatmap.maxHeardMs).toBe(0);
        expect(heatmap.maxPlays).toBe(0);
    });

    it('ignores rows that fall outside the window', () => {
        const outside = row(endDay - 400, 3_600_000, 'old');
        const heatmap = buildListeningHeatmap([outside], endDay);
        expect(heatmap.maxHeardMs).toBe(0);
    });
});
