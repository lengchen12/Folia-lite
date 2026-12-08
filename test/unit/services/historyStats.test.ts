import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';

import { dayOf } from '../../../src/services/history/historyDay';
import {
    dailySeriesFor,
    hourHistogram,
    listeningStreak,
    monthOf,
    monthlyTotals,
    recentEvents,
    topSongsByPlays,
    totalsOf,
    weekdayHistogram,
    yearlyTotals,
} from '../../../src/services/history/historyStats';
import type { PlayDaily, PlayEvent } from '../../../src/types/localHistory';

// test/unit/services/historyStats.test.ts
// The query layer is arithmetic, so these are arithmetic tests: rows in, numbers out, with the days
// built from fixed dates through the same `dayOf` the writer uses. Nothing here reads the clock.

const dayRow = (
    day: number,
    songId: string,
    plays: number,
    extra: Partial<PlayDaily> = {},
): PlayDaily => ({
    id: `${day}:${songId}`,
    day,
    songId,
    plays,
    completed: 0,
    skipped: 0,
    heardMs: 0,
    legacy: 0,
    ...extra,
});

const listen = (startedAt: number, extra: Partial<PlayEvent> = {}): PlayEvent => ({
    id: `event-${startedAt}`,
    songId: 'song-1',
    startedAt,
    endedAt: startedAt + 60_000,
    heardMs: 60_000,
    durationMs: 200_000,
    completed: 0,
    endReason: 'skipped',
    seekCount: 0,
    day: dayOf(startedAt),
    ...extra,
});

/** A local date, so the expectations hold in whatever zone the machine is in. */
const at = (year: number, month: number, day: number, hour = 12): number => (
    new Date(year, month - 1, day, hour, 0, 0, 0).getTime()
);

describe('totalsOf', () => {
    it('adds the day rows up and counts the songs once each', () => {
        const totals = totalsOf([
            dayRow(dayOf(at(2026, 1, 5)), 'a', 2, { completed: 1, skipped: 1, heardMs: 90_000 }),
            dayRow(dayOf(at(2026, 1, 6)), 'a', 1, { completed: 1, heardMs: 30_000 }),
            dayRow(dayOf(at(2026, 1, 6)), 'b', 3, { heardMs: 10_000 }),
        ]);

        expect(totals).toEqual({
            plays: 6,
            completed: 2,
            skipped: 1,
            heardMs: 130_000,
            completedShare: 2 / 6,
            songs: 2,
        });
    });

    it('reports a zero share instead of NaN when nothing was played', () => {
        expect(totalsOf([])).toEqual({
            plays: 0,
            completed: 0,
            skipped: 0,
            heardMs: 0,
            completedShare: 0,
            songs: 0,
        });
    });
});

describe('monthOf / monthlyTotals / yearlyTotals', () => {
    it('names the month of a listener day', () => {
        expect(monthOf(dayOf(at(2026, 1, 15)))).toBe('2026-01');
        expect(monthOf(dayOf(at(2026, 12, 31, 23)))).toBe('2026-12');
    });

    it('folds the rows by month, oldest first', () => {
        const months = monthlyTotals([
            dayRow(dayOf(at(2026, 3, 2)), 'a', 2, { completed: 1, heardMs: 20_000 }),
            dayRow(dayOf(at(2026, 1, 20)), 'a', 1, { heardMs: 5_000 }),
            dayRow(dayOf(at(2026, 3, 9)), 'b', 3, { completed: 2, heardMs: 30_000 }),
        ]);

        expect(months).toEqual([
            { month: '2026-01', plays: 1, completed: 0, heardMs: 5_000 },
            { month: '2026-03', plays: 5, completed: 3, heardMs: 50_000 },
        ]);
    });

    it('folds the rows by year', () => {
        const years = yearlyTotals([
            dayRow(dayOf(at(2025, 6, 1)), 'a', 1, { heardMs: 5_000 }),
            dayRow(dayOf(at(2026, 6, 1)), 'a', 2, { completed: 1, heardMs: 9_000 }),
        ]);

        expect(years).toEqual([
            { year: 2025, plays: 1, completed: 0, heardMs: 5_000 },
            { year: 2026, plays: 2, completed: 1, heardMs: 9_000 },
        ]);
    });
});

describe('hourHistogram / weekdayHistogram', () => {
    it('buckets listens by the hour they began at, on this device clock', () => {
        const hours = hourHistogram([
            listen(at(2026, 5, 4, 9)),
            listen(at(2026, 5, 4, 9) + 60_000),
            listen(at(2026, 5, 4, 22)),
        ]);

        expect(hours).toHaveLength(24);
        expect(hours[9]).toBe(2);
        expect(hours[22]).toBe(1);
        expect(hours.reduce((sum, value) => sum + value, 0)).toBe(3);
    });

    it('buckets listens by weekday, index 0 being Sunday', () => {
        const monday = at(2026, 11, 16, 10);
        const events = [listen(monday), listen(monday + 3_600_000)];

        const days = weekdayHistogram(events);

        expect(days).toHaveLength(7);
        expect(days[new Date(monday).getDay()]).toBe(2);
        expect(days.reduce((sum, value) => sum + value, 0)).toBe(2);
    });
});

describe('listeningStreak', () => {
    it('counts the run that ends today as the current one', () => {
        // A gap breaks the run: 100-102 is three days, then 105 starts again.
        expect(listeningStreak([100, 101, 102, 105], 105)).toEqual({ current: 1, longest: 3 });
        expect(listeningStreak([100, 101, 102], 102)).toEqual({ current: 3, longest: 3 });
    });

    it('drops the current streak on a day without a listen', () => {
        expect(listeningStreak([100, 101, 102], 103)).toEqual({ current: 0, longest: 3 });
    });

    it('ignores duplicate days and survives an empty history', () => {
        expect(listeningStreak([7, 7, 8], 8)).toEqual({ current: 2, longest: 2 });
        expect(listeningStreak([], 8)).toEqual({ current: 0, longest: 0 });
    });
});

describe('topSongsByPlays / dailySeriesFor / recentEvents', () => {
    const rows: PlayDaily[] = [
        dayRow(10, 'b', 2),
        dayRow(10, 'a', 2),
        dayRow(11, 'c', 5, { completed: 4 }),
    ];

    it('ranks by plays and breaks ties by song id', () => {
        expect(topSongsByPlays(rows).map(row => row.songId)).toEqual(['c', 'a', 'b']);
        expect(topSongsByPlays(rows, 2).map(row => row.songId)).toEqual(['c', 'a']);
        expect(topSongsByPlays(rows, 1)).toEqual([{ songId: 'c', plays: 5, completed: 4 }]);
    });

    it('returns one song in day order', () => {
        expect(dailySeriesFor([dayRow(11, 'c', 1), dayRow(10, 'c', 2), dayRow(10, 'a', 9)], 'c')
            .map(row => row.day)).toEqual([10, 11]);
    });

    it('returns the newest listens first, capped', () => {
        const events = [listen(1_000), listen(3_000), listen(2_000)];
        expect(recentEvents(events).map(event => event.startedAt)).toEqual([3_000, 2_000, 1_000]);
        expect(recentEvents(events, 2).map(event => event.startedAt)).toEqual([3_000, 2_000]);
    });
});
