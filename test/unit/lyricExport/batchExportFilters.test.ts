import { describe, expect, it } from 'vitest';
import {
    BATCH_TOP_LIMIT,
    classifyBatchExportSong,
    filterBatchExportSongs,
    summarizeBatchExportSongs,
    type BatchExportFilterState,
} from '@/services/lyricExport/batchExportFilters';
import type { LocalPlaylist, LocalSong } from '@/types';
import type { PlayEvent } from '@/types/localHistory';
import type { SongRating } from '@/services/songRating';

const song = (id: string, patch: Partial<LocalSong> = {}): LocalSong => ({
    id,
    fileName: `${id}.mp3`,
    filePath: `Root/${id}.mp3`,
    title: id,
    titleOrigin: 'import',
    importedMetadata: { title: id, titleSource: 'filename', artistNames: ['Artist'] },
    duration: 1000,
    fileSize: 1,
    addedAt: 0,
    ...patch,
} as LocalSong);

const playlist = (id: string, songIds: string[]): LocalPlaylist => ({
    id,
    name: id,
    songIds,
    createdAt: 0,
    updatedAt: 0,
} as LocalPlaylist);

const event = (songId: string, startedAt: number): PlayEvent => ({
    songId,
    startedAt,
    playedMs: 1000,
    completed: false,
} as unknown as PlayEvent);

const filter = (songs: LocalSong[], patch: Partial<BatchExportFilterState> = {}) => filterBatchExportSongs({
    songs,
    playlists: [],
    ratings: new Map(),
    recentEvents: [],
    query: '',
    playlistId: null,
    scope: 'all',
    now: 2_000_000_000_000,
    ...patch,
});

describe('filterBatchExportSongs', () => {
    it('searches title, artist and album case-insensitively and intersects playlist scoping', () => {
        const songs = [
            song('a', { title: 'Alpha', importedMetadata: { title: 'Alpha', titleSource: 'embedded', artistNames: ['Queen'] } }),
            song('b', { title: 'Beta', importedMetadata: { title: 'Beta', titleSource: 'embedded', artistNames: ['Other'], albumName: 'Live Album' } }),
            song('c', { title: 'Gamma' }),
        ];
        const lists = [playlist('p', ['a', 'b'])];
        expect(filter(songs, { query: 'queen' }).map(item => item.id)).toEqual(['a']);
        expect(filter(songs, { query: 'LIVE ALBUM' }).map(item => item.id)).toEqual(['b']);
        expect(filter(songs, { playlists: lists, playlistId: 'p' }).map(item => item.id)).toEqual(['a', 'b']);
        expect(filter(songs, { playlists: lists, playlistId: 'missing' })).toEqual([]);
    });

    it('libraryLyrics includes only songs with database system lyrics', () => {
        const songs = [
            song('db', { hasLocalLyrics: true, localLyricsContent: '[00:01.00]db' }),
            song('sidecar', { hasLocalSidecarLyrics: true, localSidecarLyricsContent: '[00:01.00]sidecar' }),
            song('embedded', { hasEmbeddedLyrics: true, embeddedLyricsContent: '[00:01.00]tag' }),
            song('none', {}),
        ];
        expect(filter(songs, { scope: 'libraryLyrics' }).map(item => item.id)).toEqual(['db']);
    });

    it('favoriteTop50 sorts by rating, playCount, lastPlayedAt and truncates at 50', () => {
        const rated = [
            song('five', { playCount: 0 }),
            song('four-high', { playCount: 5 }),
            song('four-low', { playCount: 1 }),
            song('three', { playCount: 99 }),
        ];
        const ratings = new Map<string, SongRating>([
            ['five', 5], ['four-high', 4], ['four-low', 4], ['three', 3],
        ]);
        expect(filter(rated, { scope: 'favoriteTop50', ratings }).map(item => item.id)).toEqual([
            'five', 'four-high', 'four-low', 'three',
        ]);
        const many = Array.from({ length: BATCH_TOP_LIMIT + 2 }, (_, index) => song(`s${index}`));
        const manyRatings = new Map<string, SongRating>(many.map((item, index) => [item.id, (index % 5 + 1) as SongRating]));
        expect(filter(many, { scope: 'favoriteTop50', ratings: manyRatings })).toHaveLength(BATCH_TOP_LIMIT);
    });

    it('recentTop50 counts only the last 30 days and breaks ties by latest start', () => {
        const now = 2_000_000_000_000;
        const day = 24 * 60 * 60 * 1000;
        const songs = [song('a'), song('b'), song('c'), song('old')];
        const events = [
            event('a', now - day),
            event('a', now - day * 2),
            event('b', now - day * 3),
            event('c', now - day * 3),
            event('c', now - day * 4),
            event('old', now - day * 40),
        ];
        expect(filter(songs, { scope: 'recentTop50', recentEvents: events, now }).map(item => item.id))
            .toEqual(['a', 'c', 'b']);
    });
});

describe('classifyBatchExportSong / summarizeBatchExportSongs', () => {
    it('distinguishes pure music, readable lyrics and no lyrics', () => {
        const songs = [
            song('pure', { matchedIsPureMusic: true, hasLocalLyrics: true, localLyricsContent: 'text' }),
            song('marked', { markedPureMusic: true }),
            song('text', { hasEmbeddedLyrics: true, embeddedLyricsContent: 'text' }),
            song('none'),
        ];
        expect(songs.map(classifyBatchExportSong)).toEqual(['pureMusic', 'pureMusic', 'exportable', 'noLyrics']);
        expect(summarizeBatchExportSongs(songs)).toEqual({ exportable: 1, noLyrics: 1, pureMusic: 2 });
    });
});
