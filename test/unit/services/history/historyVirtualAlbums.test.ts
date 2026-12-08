import { describe, expect, it } from 'vitest';
import { buildListeningHeatmap } from '../../../../src/services/history/historyHeatmap';
import {
    HISTORY_RECENT_LIMIT,
    buildHistoryVirtualAlbums,
    historyCollectionItemIds,
    isHistoryVirtualAlbumVisible,
    type HistoryBoardSnapshot,
    type HistoryRankedItem,
} from '../../../../src/services/history/historyBoard';

const t = (key: string, options?: Record<string, unknown>) =>
    options && 'count' in options ? `${key}:${String(options.count)}` : key;

const ranked = (count: number): HistoryRankedItem[] =>
    Array.from({ length: count }, (_, index) => ({ id: `local:${index}`, name: `Song ${index}`, plays: count - index, share: 0, lastPlayedAt: 1_700_000_000_000 - index }));

const snapshotOf = (counts: { top?: number; recent?: number }): HistoryBoardSnapshot => ({
    days: 90,
    plays: 0,
    completed: 0,
    heardMs: 0,
    streak: { current: 0, longest: 0 },
    heatmap: buildListeningHeatmap([], 0),
    hourBuckets: [],
    weekdayBuckets: [],
    lifetimeWeekdayPlays: new Array(7).fill(0),
    longestSessionMs: 0,
    topSongs: ranked(counts.top ?? 0),
    topArtists: [],
    topAlbums: [],
    recent: ranked(counts.recent ?? 0),
    topTracks: [],
    topCloud: { songs: [], artists: [], albums: [] },
    dayPlaybacks: [],
    topAlbumCards: [],
    topArtistCards: [],
});

describe('history virtual albums', () => {
    it('keeps the order and the ids the door cards use', () => {
        const snapshot = snapshotOf({ top: 120, recent: 12 });
        const albums = buildHistoryVirtualAlbums(snapshot, t);
        expect(albums.map(album => album.id)).toEqual(['history-top10', 'history-top30', 'history-top100', 'history-recent']);
        for (const album of albums) {
            const expected = historyCollectionItemIds(album.id, snapshot).slice(
                0,
                album.id === 'history-recent' ? HISTORY_RECENT_LIMIT : undefined,
            );
            expect(album.trackIds).toEqual(expected);
            expect(album.trackCount).toBe(album.trackIds.length);
        }
    });

    it('hides TOP30 and TOP100 until the library can fill them', () => {
        expect(buildHistoryVirtualAlbums(snapshotOf({ top: 9 }), t).map(album => album.id)).toEqual(['history-top10']);
        expect(buildHistoryVirtualAlbums(snapshotOf({ top: 30 }), t).map(album => album.id)).toEqual([
            'history-top10', 'history-top30',
        ]);
        expect(isHistoryVirtualAlbumVisible('history-top100', 99)).toBe(false);
        expect(isHistoryVirtualAlbumVisible('history-top100', 100)).toBe(true);
    });

    it('caps the recent album at fifty songs', () => {
        const albums = buildHistoryVirtualAlbums(snapshotOf({ recent: 80 }), t);
        const recent = albums.find(album => album.id === 'history-recent');
        expect(recent?.trackIds).toHaveLength(HISTORY_RECENT_LIMIT);
        expect(recent?.facts).toBe(`historyBoard.albumFacts:${HISTORY_RECENT_LIMIT}`);
    });

    it('returns nothing for an empty library', () => {
        expect(buildHistoryVirtualAlbums(snapshotOf({}), t)).toEqual([]);
    });
});
