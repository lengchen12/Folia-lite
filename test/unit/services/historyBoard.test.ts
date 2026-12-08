import { describe, expect, it } from 'vitest';
import { buildListeningHeatmap } from '../../../src/services/history/historyHeatmap';
import {
    DEFAULT_HISTORY_WINDOW_DAYS,
    HISTORY_COLLECTION_ORDER,
    historyCardItemId,
    historyCardKey,
    historyCardRound,
    historyCollectionItemIds,
    historyWindowStartDay,
    isHistoryCollectionId,
    isHistoryWindowDays,
    rankHistoryEntities,
    rankHistorySongs,
    repeatHistoryCards,
    shouldHighlightHistoryCard,
    topCountOf,
    visibleHistoryCollections,
    type HistoryBoardSnapshot,
} from '../../../src/services/history/historyBoard';
import type { PlayDaily } from '../../../src/types/localHistory';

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

describe('history card keys under the infinite loop', () => {
    it('keeps every repeat of one item distinct', () => {
        const keys = repeatHistoryCards('top', ['a', 'b'], 3).map(card => card.key);
        expect(new Set(keys).size).toBe(keys.length);
        expect(keys[0]).toBe('history:top:a:0');
        expect(keys[4]).toBe('history:top:a:2');
        expect(keys[5]).toBe('history:top:b:2');
    });

    it('reads the item id back out of a key, colons included', () => {
        const key = historyCardKey('recent', 'local:abc:def', 2);
        expect(historyCardItemId(key)).toBe('local:abc:def');
        expect(historyCardRound(key)).toBe(2);
        expect(historyCardItemId('not-a-key')).toBeNull();
    });

    it('lights the first round only, never a repeat', () => {
        expect(shouldHighlightHistoryCard(historyCardKey('top', 'a', 0), 'a')).toBe(true);
        expect(shouldHighlightHistoryCard(historyCardKey('top', 'a', 1), 'a')).toBe(false);
        expect(shouldHighlightHistoryCard(historyCardKey('top', 'b', 0), 'a')).toBe(false);
        expect(shouldHighlightHistoryCard(historyCardKey('top', 'a', 0), null)).toBe(false);
    });
});

describe('history window', () => {
    it('counts in days only', () => {
        expect(isHistoryWindowDays(90)).toBe(true);
        expect(isHistoryWindowDays(45)).toBe(false);
        expect(DEFAULT_HISTORY_WINDOW_DAYS).toBe(90);
        expect(historyWindowStartDay(1000, 90)).toBe(910);
    });

});

describe('rankings', () => {
    const daily = [dailyRow(100, 'a', 5), dailyRow(99, 'b', 5), dailyRow(50, 'c', 9), dailyRow(10, 'd', 1)];
    const counts = new Map([
        ['a', { plays: 5, lastPlayedAt: 300, name: 'A', artist: '' }],
        ['b', { plays: 5, lastPlayedAt: 200, name: 'B', artist: '' }],
        ['c', { plays: 9, lastPlayedAt: 100, name: 'C', artist: '' }],
    ]);

    it('only counts rows inside the window', () => {
        expect(rankHistorySongs(daily, counts, 90, 'top', 10).map(item => item.id)).toEqual(['a', 'b']);
    });

    it('breaks ties by the more recent listen, then by id', () => {
        const rows = rankHistorySongs(daily, counts, 60, 'top', 10);
        expect(rows.map(item => item.id)).toEqual(['a', 'b']);
        expect(rows[0].plays).toBe(5);
    });

    it('sorts by time for the recent list', () => {
        expect(rankHistorySongs(daily, counts, 60, 'recent', 10).map(item => item.id)).toEqual(['a', 'b']);
    });

    it('gives a collaboration one play to each artist', () => {
        const credits = {
            artistIdsBySong: new Map([
                ['a', ['x', 'y']],
                ['b', ['y']],
            ]),
            albumIdBySong: new Map([
                ['a', 'alb1'],
                ['b', 'alb1'],
            ]),
        };
        const songs = [
            { id: 'a', plays: 3, lastPlayedAt: 10 },
            { id: 'b', plays: 2, lastPlayedAt: 20 },
        ];
        expect(rankHistoryEntities(songs, credits, 'artist', 10)).toEqual([
            { id: 'y', plays: 5, lastPlayedAt: 20 },
            { id: 'x', plays: 3, lastPlayedAt: 10 },
        ]);
        expect(rankHistoryEntities(songs, credits, 'album', 10)).toEqual([
            { id: 'alb1', plays: 5, lastPlayedAt: 20 },
        ]);
    });
});

describe('door wall', () => {
    it('hides the long ranks until there is enough to fill them', () => {
        expect(visibleHistoryCollections(0)).toEqual([]);
        expect(visibleHistoryCollections(9)).toEqual(['history-top10', 'history-artists', 'history-albums', 'history-recent']);
        expect(visibleHistoryCollections(30)).toContain('history-top30');
        expect(visibleHistoryCollections(100)).toEqual([...HISTORY_COLLECTION_ORDER]);
    });

    it('knows which ids are ours', () => {
        expect(isHistoryCollectionId('history-board')).toBe(true);
        expect(isHistoryCollectionId('history-top10')).toBe(true);
        expect(isHistoryCollectionId('folder-x')).toBe(false);
        expect(topCountOf('history-top30')).toBe(30);
        expect(topCountOf('history-recent')).toBeNull();
    });

    it('hands the wall the ids it should show', () => {
        const snapshot: HistoryBoardSnapshot = {
            days: 90,
            plays: 10,
            completed: 4,
            heardMs: 1000,
            streak: { current: 1, longest: 2 },
            heatmap: buildListeningHeatmap([], 0),
            hourBuckets: new Array(24).fill(0),
            weekdayBuckets: new Array(7).fill(0),
            lifetimeWeekdayPlays: new Array(7).fill(0),
            longestSessionMs: 0,
            topSongs: Array.from({ length: 31 }, (_unused, index) => ({ id: `s${index}`, plays: 31 - index, lastPlayedAt: 0 })),
            topArtists: [{ id: 'ar1', plays: 9, lastPlayedAt: 0 }],
            topAlbums: [{ id: 'al1', plays: 9, lastPlayedAt: 0 }],
            recent: [{ id: 's3', plays: 2, lastPlayedAt: 0 }],
            topTracks: [],
            topCloud: { songs: [], artists: [], albums: [] },
            dayPlaybacks: [],
            topAlbumCards: [],
            topArtistCards: [],
        };
        expect(historyCollectionItemIds('history-top10', snapshot)).toHaveLength(10);
        expect(historyCollectionItemIds('history-top30', snapshot)).toHaveLength(30);
        expect(historyCollectionItemIds('history-top100', snapshot)).toHaveLength(31);
        expect(historyCollectionItemIds('history-artists', snapshot)).toEqual(['ar1']);
        expect(historyCollectionItemIds('history-albums', snapshot)).toEqual(['al1']);
        expect(historyCollectionItemIds('history-recent', snapshot)).toEqual(['s3']);
        expect(historyCollectionItemIds('history-board', snapshot)).toEqual([]);
    });
});
