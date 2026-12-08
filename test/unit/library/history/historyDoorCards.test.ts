import { describe, expect, it } from 'vitest';
import { buildListeningHeatmap } from '../../../../src/services/history/historyHeatmap';
import { buildHistoryDoorCards, buildHistoryDoors } from '../../../../src/library/suites/bravais/history/historyDoorCards';
import type { HistoryBoardSnapshot, HistoryRankedItem } from '../../../../src/services/history/historyBoard';
import type { LocalSong } from '../../../../src/types';

const song = (id: string): LocalSong => ({
    id,
    title: id,
    filePath: `${id}.flac`,
    fileName: `${id}.flac`,
    fileSize: 1,
    mimeType: 'audio/flac',
    duration: 200_000,
} as unknown as LocalSong);

const ranked = (ids: readonly string[]): HistoryRankedItem[] => ids.map((id, index) => ({
    id,
    plays: ids.length - index,
    lastPlayedAt: 1_700_000_000_000 - index,
}));

const snapshotOf = (ids: readonly string[], overrides: Partial<HistoryBoardSnapshot> = {}): HistoryBoardSnapshot => ({
    days: 90,
    plays: ids.length,
    completed: ids.length,
    heardMs: ids.length * 200_000,
    streak: { current: 1, longest: 1 },
    heatmap: buildListeningHeatmap([], 0),
    hourBuckets: new Array(24).fill(0) as number[],
    weekdayBuckets: new Array(7).fill(0) as number[],
    lifetimeWeekdayPlays: new Array(7).fill(0),
    longestSessionMs: 0,
    topSongs: ranked(ids),
    topArtists: ranked(['artist-one', 'artist-two']),
    topAlbums: ranked(['album-one']),
    recent: ranked(ids),
    topTracks: [],
    topCloud: { songs: [], artists: [], albums: [] },
    dayPlaybacks: [],
    topAlbumCards: [],
    topArtistCards: [],
    ...overrides,
});

const t = (key: string, options?: Record<string, unknown>) => {
    if (!options) return key;
    if ('count' in options) return `${key}:${String(options.count)}`;
    if ('date' in options) return `${key}:${String(options.date)}`;
    return key;
};

const input = (snapshot: HistoryBoardSnapshot | null, ids: readonly string[]) => ({
    snapshot,
    songsById: new Map(ids.map(id => [id, song(id)])),
    t,
});

describe('history door cards', () => {
    it('takes the order from the snapshot, not from the library play counts', () => {
        // 曲库里的 id 顺序与「终身计数」都无关：门卡只认快照里的榜单顺序。
        const ids = ['c', 'a', 'b'];
        const doors = buildHistoryDoors(input(snapshotOf(ids), ids));
        expect(doors[0].songs.map(entry => entry.id)).toEqual(['c', 'a', 'b']);
    });

    it('skips ids the library cannot resolve (deleted songs, an older library)', () => {
        const snapshot = snapshotOf(['a', 'gone', 'b']);
        const doors = buildHistoryDoors(input(snapshot, ['a', 'b']));
        expect(doors[0].songs.map(entry => entry.id)).toEqual(['a', 'b']);
    });

    it('grows the TOP tiers one at a time: 10, then 20, then 30', () => {
        const three = ['a', 'b', 'c'];
        expect(buildHistoryDoors(input(snapshotOf(three), three)).map(door => door.id))
            .toEqual(['history-top10']);

        const twenty = Array.from({ length: 20 }, (_, index) => `s${index}`);
        expect(buildHistoryDoors(input(snapshotOf(twenty), twenty)).map(door => door.id))
            .toEqual(['history-top10', 'history-top20']);

        const thirty = Array.from({ length: 30 }, (_, index) => `s${index}`);
        const doors = buildHistoryDoors(input(snapshotOf(thirty), thirty));
        expect(doors.map(door => door.id)).toEqual(['history-top10', 'history-top20', 'history-top30']);
        expect(doors[0].songs).toHaveLength(10);
        expect(doors[1].songs).toHaveLength(20);
        expect(doors[2].songs).toHaveLength(30);
    });

    it('turns each day that finished five songs into its own album card', () => {
        const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
        const snapshot = snapshotOf(ids, {
            dayPlaybacks: [
                { day: 20_693, songIds: ['a', 'b', 'c', 'd', 'e'] },
                { day: 20_690, songIds: ['f'] },
            ],
        });
        const doors = buildHistoryDoors(input(snapshot, ids));
        const days = doors.filter(door => door.id.startsWith('history-day-'));
        // 卡片的取舍由快照决定（loader 已经按「播完至少五首」筛过），这里只负责按顺序铺出来。
        expect(days.map(door => door.id)).toEqual(['history-day-20693', 'history-day-20690']);
        expect(days[0].name).toBe('historyBoard.dayAlbum:2026-08-28');
        expect(days[0].songs.map(entry => entry.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it('gives the top albums and artists one card each, with their whole library slice', () => {
        const ids = ['a', 'b', 'c'];
        const snapshot = snapshotOf(ids, {
            topAlbumCards: [{ id: 'album-1', name: 'WILD HUNT', songIds: ['a', 'b'] }],
            topArtistCards: [{ id: 'artist-1', name: 'Sable', songIds: ['a', 'b', 'c'] }],
        });
        const doors = buildHistoryDoors(input(snapshot, ids));
        const album = doors.find(door => door.id === 'history-album-album-1');
        const artist = doors.find(door => door.id === 'history-artist-artist-1');
        expect(album?.name).toBe('WILD HUNT');
        expect(album?.kind).toBe('album');
        expect(album?.entityId).toBe('album-1');
        expect(album?.songs.map(entry => entry.id)).toEqual(['a', 'b']);
        expect(artist?.kind).toBe('artist');
        expect(artist?.entityId).toBe('artist-1');
        expect(artist?.songs.map(entry => entry.id)).toEqual(['a', 'b', 'c']);
    });

    it('keeps the wall in one order: songs, days, albums, artists', () => {
        const ids = ['a', 'b'];
        const snapshot = snapshotOf(ids, {
            dayPlaybacks: [{ day: 20_693, songIds: ['a', 'b'] }],
            topAlbumCards: [{ id: 'album-1', name: 'WILD HUNT', songIds: ['a'] }],
            topArtistCards: [{ id: 'artist-1', name: 'Sable', songIds: ['b'] }],
        });
        expect(buildHistoryDoors(input(snapshot, ids)).map(door => door.id)).toEqual([
            'history-top10',
            'history-day-20693',
            'history-album-album-1',
            'history-artist-artist-1',
        ]);
    });

    it('leaves the door wall empty until the snapshot has been read', () => {
        expect(buildHistoryDoors(input(null, ['a']))).toEqual([]);
        expect(buildHistoryDoorCards(input(null, ['a']))).toEqual([]);
    });

    it('turns the doors into home cards whose type decides where they open', () => {
        const ids = ['a', 'b', 'c'];
        const snapshot = snapshotOf(ids, {
            topAlbumCards: [{ id: 'album-1', name: 'WILD HUNT', songIds: ['a', 'b'] }],
            topArtistCards: [{ id: 'artist-1', name: 'Sable', songIds: ['a', 'b', 'c'] }],
        });
        const cards = buildHistoryDoorCards(input(snapshot, ids));
        expect(cards.map(card => card.type)).toEqual(['album', 'album', 'artist']);
        expect(cards[0].isVirtual).toBe(true);
        expect(cards[0].trackIds).toEqual(['a', 'b', 'c']);
        expect(cards[0].raw).toMatchObject({ id: 'history-top10', type: 'album', isVirtual: true });
        expect(cards[1].raw).toMatchObject({ id: 'history-album-album-1', type: 'album', entityId: 'album-1' });
        expect(cards[2].raw).toMatchObject({ id: 'history-artist-artist-1', type: 'artist', entityId: 'artist-1' });
        expect(cards[2].trackIds).toEqual(['a', 'b', 'c']);
    });
});
