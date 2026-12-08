import { describe, expect, it } from 'vitest';
import { buildListeningHeatmap } from '../../../src/services/history/historyHeatmap';
import {
    HISTORY_COLLECTION_ORDER,
    HISTORY_RECENT_LIMIT,
    buildHistoryVirtualAlbums,
    dailyInWindow,
    historyCollectionItemIds,
    historyWindowStartDay,
    rankHistorySongs,
    visibleHistoryCollections,
    type HistoryBoardSnapshot,
} from '../../../src/services/history/historyBoard';
import type { PlayDaily } from '../../../src/types/localHistory';

// test/unit/services/historyBoardWindow.test.ts
// 看板的口径是「窗口内的播放」，不是曲库上的终身计数：窗口外的一次都不能进榜，最近收听又只留
// 最近 50 条。这两条边界在组件层看不出来（门卡只要有数就画），在 e2e 里也很难把日期摆到 120 天前，
// 所以钉在纯函数这一层。已经覆盖的部分（0/9/30/100 张门卡、key 的轮次、实体汇总）在
// `historyBoard.test.ts` 里，这里只补边界本身。

const dailyRow = (day: number, songId: string, plays: number): PlayDaily => ({
    id: `${day}:${songId}`,
    day,
    songId,
    plays,
    completed: 0,
    skipped: 0,
    heardMs: plays * 1000,
    legacy: 0,
});

const counts = (entries: ReadonlyArray<[string, number]>) => new Map(entries.map(([id, lastPlayedAt]) => [id, {
    name: id,
    artist: '',
    plays: 1,
    completed: 0,
    skipped: 0,
    heardMs: 1000,
    firstPlayedAt: 0,
    lastPlayedAt,
}]));

const snapshotOf = (overrides: Partial<HistoryBoardSnapshot>): HistoryBoardSnapshot => ({
    days: 90,
    plays: 0,
    completed: 0,
    heardMs: 0,
    streak: { current: 0, longest: 0 },
    heatmap: buildListeningHeatmap([], 0),
    hourBuckets: new Array(24).fill(0),
    weekdayBuckets: new Array(7).fill(0),
    lifetimeWeekdayPlays: new Array(7).fill(0),
    longestSessionMs: 0,
    topSongs: [],
    topArtists: [],
    topAlbums: [],
    recent: [],
    topTracks: [],
    topCloud: { songs: [], artists: [], albums: [] },
    dayPlaybacks: [],
    topAlbumCards: [],
    topArtistCards: [],
    ...overrides,
});

const TODAY = 20000;

describe('the window really is the window', () => {
    it('counts the first day of the window and nothing before it', () => {
        const start = historyWindowStartDay(TODAY, 90); // today - 90
        const rows = [dailyRow(start, 'edge', 3), dailyRow(start - 1, 'just-outside', 5)];
        expect(dailyInWindow(rows, start).map(row => row.songId)).toEqual(['edge']);

        const ranked = rankHistorySongs(rows, counts([['edge', 1], ['just-outside', 2]]), start, 'top', 10);
        expect(ranked.map(item => item.id)).toEqual(['edge']);
    });

    it('drops a song whose only listening is 120 days old', () => {
        const start = historyWindowStartDay(TODAY, 90);
        const rows = [
            dailyRow(start + 1, 'this-week', 2),
            dailyRow(TODAY - 120, 'last-quarter', 40),
        ];
        const ranked = rankHistorySongs(rows, counts([['this-week', 10], ['last-quarter', 20]]), start, 'top', 10);
        // 40 次也进不来：窗口是地点，不是次数。
        expect(ranked.map(item => item.id)).toEqual(['this-week']);
        expect(ranked[0].plays).toBe(2);
    });

    it('narrows the same rows when the window goes from a year to a week', () => {
        const rows = [dailyRow(TODAY - 100, 'older', 9), dailyRow(TODAY - 2, 'today', 1)];
        const ranking = (days: number) =>
            rankHistorySongs(rows, counts([['older', 1], ['today', 2]]), historyWindowStartDay(TODAY, days), 'top', 10)
                .map(item => item.id);
        expect(ranking(365)).toEqual(['older', 'today']);
        expect(ranking(90)).toEqual(['today']);
        expect(ranking(7)).toEqual(['today']);
    });
});

describe('the recent list stops at fifty', () => {
    it('keeps the fifty most recent and drops the rest', () => {
        const start = historyWindowStartDay(TODAY, 90);
        const rows = Array.from({ length: HISTORY_RECENT_LIMIT + 10 }, (_unused, index) =>
            dailyRow(TODAY - (index % 80), `song-${index}`, 1));
        const lastPlayedAt = new Map(rows.map((row, index) => [row.songId, 1000 - index]));
        const recent = rankHistorySongs(rows, counts([...lastPlayedAt]), start, 'recent', HISTORY_RECENT_LIMIT);
        expect(HISTORY_RECENT_LIMIT).toBe(50);
        expect(recent).toHaveLength(50);
        // 时间倒序：第一首是最新的，最后一首正好是第 50 近的。
        expect(recent[0].lastPlayedAt).toBeGreaterThan(recent[49].lastPlayedAt);
        expect(recent[49].lastPlayedAt).toBeGreaterThanOrEqual(recent[50]?.lastPlayedAt ?? 0);
    });

    it('gives the recent door a virtual album of the same fifty at most', () => {
        const snapshot = snapshotOf({
            recent: Array.from({ length: HISTORY_RECENT_LIMIT + 3 }, (_unused, index) => ({
                id: `song-${index}`,
                plays: 1,
                lastPlayedAt: 1000 - index,
            })),
        });
        const recentAlbum = buildHistoryVirtualAlbums(snapshot, key => key).find(album => album.id === 'history-recent');
        expect(recentAlbum?.trackIds).toHaveLength(HISTORY_RECENT_LIMIT);
        expect(historyCollectionItemIds('history-recent', snapshot)).toHaveLength(HISTORY_RECENT_LIMIT + 3);
    });
});

describe('the long ranks turn on exactly at their count', () => {
    it('keeps TOP 30 away at 29 tracks and opens it at 30', () => {
        expect(visibleHistoryCollections(29)).toEqual(['history-top10', 'history-artists', 'history-albums', 'history-recent']);
        expect(visibleHistoryCollections(30)).toContain('history-top30');
    });

    it('keeps TOP 100 away at 99 tracks and opens it at 100', () => {
        expect(visibleHistoryCollections(99)).not.toContain('history-top100');
        expect(visibleHistoryCollections(100)).toEqual([...HISTORY_COLLECTION_ORDER]);
    });
});
