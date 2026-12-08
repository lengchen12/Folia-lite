import { describe, expect, it } from 'vitest';

import type { LocalSong } from '../../../src/types';
import type { PlayEvent } from '../../../src/types/localHistory';
import {
    DISCOVER_ALBUM_MIN_TRACKS,
    DISCOVER_NEW_MAX_PLAYS,
    DISCOVER_NEW_WINDOW_MS,
    DISCOVER_SECTION_IDS,
    DISCOVER_SECTION_LIMIT,
    DISCOVER_UNFINISHED_MAX_RATIO,
    DISCOVER_UNFINISHED_MIN_RATIO,
    buildSmartPlaylistSections,
    discoverBatchSongsOf,
    discoverSeedOf,
    newArrivalsOf,
    pickAlbumOf,
    unfinishedPlaysOf,
    unfinishedSongsOf,
} from '../../../src/services/discover/sections';
import {
    DEFAULT_SMART_PLAYLIST_ID, SMART_PLAYLISTS, smartPlaylistOf } from '../../../src/services/discover/smartPlaylists';

// test/unit/discover/sections.test.ts
// The blocks of the smart playlist page: where each block's edges are, which blocks each
// playlist holds, and that the page is a pure function of (library, plays, now, playlist, 换一批).

const NOW = new Date(2026, 0, 15, 12, 0, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;

const song = (id: string, overrides: Partial<LocalSong> = {}): LocalSong => ({
    id,
    fileName: `${id}.flac`,
    filePath: `Lib/${id}.flac`,
    folderName: 'Lib',
    title: id,
    titleOrigin: 'import',
    importedMetadata: { title: id, titleSource: 'embedded', artistNames: [] },
    duration: 240_000,
    fileSize: 1,
    mimeType: 'audio/flac',
    addedAt: NOW - 365 * DAY,
    ...overrides,
});

const play = (id: string, overrides: Partial<PlayEvent> = {}): PlayEvent => ({
    id,
    songId: 'song-a',
    startedAt: NOW - 1000,
    endedAt: NOW,
    heardMs: 120_000,
    durationMs: 240_000,
    completed: 0,
    endReason: 'skipped',
    seekCount: 0,
    day: 20260115,
    ...overrides,
});

const albumSongs = (album: string, plays: readonly number[]): LocalSong[] => (
    plays.map((count, index) => song(`${album}-${index}`, {
        albumContextKey: `Lib/${album}`,
        importedMetadata: {
            title: `${album}-${index}`,
            titleSource: 'embedded',
            artistNames: ['Artist A'],
            albumName: album,
        },
        trackNumber: index + 1,
        playCount: count,
        lastPlayedAt: count > 0 ? NOW - 10 * DAY : 0,
    }))
);

describe('DISCOVER_SECTION_IDS', () => {
    // Every mode's blocks in one list, because the wall asks the set which sections are its own
    // before it knows which question the page is asking. The three groups stay contiguous so the
    // reading order of each page is the reading order of its group.
    it('names every block of the page, grouped by mode, in reading order', () => {
        expect([...DISCOVER_SECTION_IDS]).toEqual([
            'discover-new-arrivals',
            'discover-album',
            'discover-unfinished',
            'discover-familiar-recent',
            'discover-familiar-past',
            'discover-familiar-album',
            'discover-familiar-artist',
            'discover-stranger-never',
            'discover-stranger-stale',
            'discover-stranger-album',
            'discover-stranger-new',
            'discover-loved',
            'discover-today',
        ]);
    });
});

describe('newArrivalsOf (新入库)', () => {
    it('keeps songs added in the last 30 days and barely played', () => {
        const songs = [
            song('fresh', { addedAt: NOW - 1000 }),
            song('edge', { addedAt: NOW - DISCOVER_NEW_WINDOW_MS }),
            song('old', { addedAt: NOW - DISCOVER_NEW_WINDOW_MS - 1 }),
            song('too-many-plays', { addedAt: NOW, playCount: DISCOVER_NEW_MAX_PLAYS + 1 }),
            song('allowed-plays', { addedAt: NOW, playCount: DISCOVER_NEW_MAX_PLAYS }),
        ];

        expect(newArrivalsOf(songs, NOW).map(entry => entry.id)).toEqual(['allowed-plays', 'fresh', 'edge']);
    });

    it('puts the newest import first and caps the block', () => {
        const songs = Array.from({ length: DISCOVER_SECTION_LIMIT + 5 }, (_, index) => (
            song(`song-${index}`, { addedAt: NOW - index * 1000 })
        ));

        const arrivals = newArrivalsOf(songs, NOW);
        expect(arrivals).toHaveLength(DISCOVER_SECTION_LIMIT);
        expect(arrivals[0]?.id).toBe('song-0');
        expect(arrivals[1]?.id).toBe('song-1');
    });
});

describe('unfinishedPlaysOf / unfinishedSongsOf (没听完的)', () => {
    it('keeps only unfinished plays heard between 20% and 90%', () => {
        const plays = [
            play('too-early', { heardMs: Math.floor(240_000 * (DISCOVER_UNFINISHED_MIN_RATIO - 0.01)) }),
            play('just-started', { heardMs: Math.floor(240_000 * DISCOVER_UNFINISHED_MIN_RATIO) }),
            play('almost-done', { heardMs: Math.floor(240_000 * DISCOVER_UNFINISHED_MAX_RATIO) }),
            play('too-late', { heardMs: Math.floor(240_000 * (DISCOVER_UNFINISHED_MAX_RATIO + 0.01)) }),
            play('completed', { completed: 1 }),
            play('no-length', { durationMs: 0 }),
        ];

        expect(unfinishedPlaysOf(plays).map(entry => entry.id)).toEqual(['just-started', 'almost-done']);
    });

    it('sorts the newest abandoned play first', () => {
        const plays = [
            play('older', { startedAt: NOW - 5000 }),
            play('newer', { startedAt: NOW - 1000 }),
        ];

        expect(unfinishedPlaysOf(plays).map(entry => entry.id)).toEqual(['newer', 'older']);
    });

    it('keeps one row per song, at the place of its newest abandoned play', () => {
        const songs = [song('song-a'), song('song-b')];
        const plays = [
            play('new-a', { songId: 'song-a', startedAt: NOW - 1000 }),
            play('new-b', { songId: 'song-b', startedAt: NOW - 2000 }),
            play('old-a', { songId: 'song-a', startedAt: NOW - 9000 }),
        ];

        expect(unfinishedSongsOf(plays, songs).map(entry => entry.id)).toEqual(['song-a', 'song-b']);
    });

    it('leaves out a song that is no longer in the library', () => {
        const songs = [song('song-b')];
        const plays = [play('a', { songId: 'song-a' }), play('b', { songId: 'song-b' })];

        expect(unfinishedSongsOf(plays, songs).map(entry => entry.id)).toEqual(['song-b']);
    });
});

describe('pickAlbumOf (整张专辑)', () => {
    const albumTrack = (id: string, trackNumber: number, albumKey: string): LocalSong => song(id, {
        albumContextKey: albumKey,
        trackNumber,
        importedMetadata: { title: id, titleSource: 'embedded', artistNames: [], albumName: albumKey },
    });

    it('picks an album holding at least three songs, and orders its tracks', () => {
        const songs = [
            albumTrack('third', 3, 'album-a'),
            albumTrack('first', 1, 'album-a'),
            albumTrack('second', 2, 'album-a'),
            albumTrack('lonely', 1, 'album-b'),
        ];

        const pick = pickAlbumOf(songs, 7);
        expect(pick?.key).toBe('album-a');
        expect(pick?.name).toBe('album-a');
        expect(pick?.songs.map(entry => entry.id)).toEqual(['first', 'second', 'third']);
    });

    it('ignores songs without an album context key', () => {
        const songs = [song('a'), song('b'), song('c')];
        expect(pickAlbumOf(songs, 7)).toBeNull();
    });

    it('needs the minimum number of tracks', () => {
        const songs = [albumTrack('a', 1, 'album-a'), albumTrack('b', 2, 'album-a')];
        expect(DISCOVER_ALBUM_MIN_TRACKS).toBe(3);
        expect(pickAlbumOf(songs, 7)).toBeNull();
    });

    it('is reproducible for a seed and moves for another seed', () => {
        const albums = ['album-a', 'album-b', 'album-c'].map(album => [1, 2, 3].map(track => (
            albumTrack(`${album}-${track}`, track, album)
        ))).flat();

        const first = pickAlbumOf(albums, 11);
        const again = pickAlbumOf(albums, 11);
        expect(again?.key).toBe(first?.key);
        expect(pickAlbumOf(albums, 12)?.key).not.toBe(first?.key);
    });
});

describe('discoverSeedOf', () => {
    it('changes with the day, the 换一批 counter, the playlist and the library size', () => {
        const base = { day: '2026-01-15', nonce: 0, playlist: 'today' as const, librarySize: 40 };

        expect(discoverSeedOf(base)).toBe(discoverSeedOf({ ...base }));
        expect(discoverSeedOf(base)).not.toBe(discoverSeedOf({ ...base, day: '2026-01-16' }));
        expect(discoverSeedOf(base)).not.toBe(discoverSeedOf({ ...base, nonce: 1 }));
        expect(discoverSeedOf(base)).not.toBe(discoverSeedOf({ ...base, playlist: 'familiar' }));
        expect(discoverSeedOf(base)).not.toBe(discoverSeedOf({ ...base, librarySize: 41 }));
    });
});

describe('SMART_PLAYLISTS', () => {
    it('lists seven playlists, 今日推荐 first, each with blocks that exist', () => {
        expect(SMART_PLAYLISTS).toHaveLength(7);
        expect(SMART_PLAYLISTS[0].id).toBe('today');
        expect(new Set(SMART_PLAYLISTS.map(playlist => playlist.id)).size).toBe(7);
        for (const playlist of SMART_PLAYLISTS) {
            expect(playlist.sectionIds.length, playlist.id).toBeGreaterThan(0);
            for (const id of playlist.sectionIds) {
                expect(DISCOVER_SECTION_IDS.has(id), `${playlist.id} -> ${id}`).toBe(true);
            }
        }
    });

    it('reads an unknown id as the default playlist rather than an empty page', () => {
        expect(smartPlaylistOf('nope' as never).id).toBe(DEFAULT_SMART_PLAYLIST_ID);
    });
});

describe('buildSmartPlaylistSections', () => {
    const library = Array.from({ length: 60 }, (_, index) => song(`song-${index}`, {
        addedAt: NOW - index * 1000,
        ...(index < 4 ? { albumContextKey: 'album-main', trackNumber: index + 1 } : {}),
    }));
    const input = {
        songs: library,
        events: [play('unfinished', { songId: 'song-3' })],
        now: NOW,
        playlist: 'new' as const,
        nonce: 0,
    };

    it('stands the blocks of 新入库 in reading order when they hold something', () => {
        const sections = buildSmartPlaylistSections(input);
        expect(sections.map(section => section.id)).toEqual(['discover-new-arrivals', 'discover-stranger-new']);
    });

    it('formats the album heading value from the album name', () => {
        const albums = [1, 2, 3].map(track => song(`album-song-${track}`, {
            albumContextKey: 'album-key',
            trackNumber: track,
            importedMetadata: { title: `t${track}`, titleSource: 'embedded', artistNames: [], albumName: 'Real Album' },
        }));
        const sections = buildSmartPlaylistSections({
            ...input,
            playlist: 'albums',
            songs: [...albums, ...Array.from({ length: 40 }, (_, index) => song(`plain-${index}`))],
        });
        const album = sections.find(section => section.id === 'discover-album');

        expect(album?.titleKey).toBe('home.discoverAlbum');
        expect(album?.titleValues).toEqual({ album: 'Real Album' });
    });

    it('leaves out a block that would be empty', () => {
        const sections = buildSmartPlaylistSections({
            ...input,
            playlist: 'albums',
            songs: Array.from({ length: 20 }, (_, index) => song(`plain-${index}`)),
        });
        expect(sections.map(section => section.id)).not.toContain('discover-album');
    });

    it('draws 今日推荐 as one block of twenty, the same twice', () => {
        const first = buildSmartPlaylistSections({ ...input, playlist: 'today' });
        const again = buildSmartPlaylistSections({ ...input, playlist: 'today' });
        const picks = first[0]?.songs ?? [];
        expect(first.map(section => section.id)).toEqual(['discover-today']);
        expect(picks).toHaveLength(20);
        expect(again[0]?.songs.map(entry => entry.id)).toEqual(picks.map(entry => entry.id));
    });

    it('draws a different 今日推荐 for 换一批', () => {
        const batchIds = (nonce: number) => (
            buildSmartPlaylistSections({ ...input, playlist: 'today', nonce })[0]?.songs.map(entry => entry.id) ?? []
        );

        expect(batchIds(1)).not.toEqual(batchIds(0));
    });
});

describe('the playlists that are one question each', () => {
    const songs = [
        ...albumSongs('Mostly', [3, 3, 3, 0]),
        ...albumSongs('Untouched', [0, 0, 0, 0]),
        song('recent', { playCount: 4, lastPlayedAt: NOW - 2 * DAY }),
        song('past', { playCount: 8, lastPlayedAt: NOW - 200 * DAY }),
        song('never', { playCount: 0, addedAt: NOW - DAY }),
        song('stale', { playCount: 1, lastPlayedAt: NOW - 300 * DAY }),
    ];
    const input = { songs, events: [], now: NOW, nonce: 0 } as const;

    it('gives 熟悉的 four blocks, each inside its own cap, without repeated songs', () => {
        const sections = buildSmartPlaylistSections({ ...input, playlist: 'familiar' });

        expect(sections.map(section => section.id)).toEqual([
            'discover-familiar-recent',
            'discover-familiar-past',
            'discover-familiar-album',
            'discover-familiar-artist',
        ]);
        for (const section of sections) {
            expect(section.songs.length).toBeLessThanOrEqual(DISCOVER_SECTION_LIMIT);
            expect(new Set(section.songs.map(entry => entry.id)).size).toBe(section.songs.length);
        }
    });

    it('gives 陌生的 its own four blocks', () => {
        const sections = buildSmartPlaylistSections({ ...input, playlist: 'stranger' });

        expect(sections.map(section => section.id)).toEqual([
            'discover-stranger-never',
            'discover-stranger-stale',
            'discover-stranger-album',
            'discover-stranger-new',
        ]);
    });

    it('gives 最喜爱的 one block, records first with the taste weight on top', () => {
        const weights = (songId: string) => (songId === 'past' ? 0.9 : songId === 'recent' ? 0.4 : 0);
        const sections = buildSmartPlaylistSections({ ...input, playlist: 'loved', weights });

        expect(sections.map(section => section.id)).toEqual(['discover-loved']);
        const ids = sections[0].songs.map(entry => entry.id);
        // Both are played; the taste weight decides between them.
        expect(ids.slice(0, 2)).toEqual(['past', 'recent']);
        // A song with no plays and no taste has nothing to recommend it.
        expect(ids).not.toContain('never');
    });

    it('gives 没听完的 the block of abandoned plays', () => {
        const events = [play('half', { songId: 'recent', heardMs: 120_000 })];
        const sections = buildSmartPlaylistSections({ ...input, playlist: 'unfinished', events });

        expect(sections.map(section => section.id)).toEqual(['discover-unfinished']);
    });

    it('gives 新入库 the fresh rows, and 专辑 the three album questions', () => {
        const fresh = buildSmartPlaylistSections({ ...input, playlist: 'new' });
        expect(fresh.map(section => section.id)).toEqual(['discover-new-arrivals', 'discover-stranger-new']);

        const albums = buildSmartPlaylistSections({ ...input, playlist: 'albums' });
        expect(albums.map(section => section.id)).toEqual([
            'discover-album',
            'discover-familiar-album',
            'discover-stranger-album',
        ]);
    });

    it('plays the whole page as one queue, each song once', () => {
        for (const playlist of ['today', 'familiar', 'loved', 'albums'] as const) {
            const sections = buildSmartPlaylistSections({ ...input, playlist });
            const queue = discoverBatchSongsOf(sections);
            expect(queue.length, playlist).toBeGreaterThan(0);
            expect(new Set(queue.map(entry => entry.id)).size, playlist).toBe(queue.length);
        }

        const loved = buildSmartPlaylistSections({ ...input, playlist: 'loved' });
        expect(discoverBatchSongsOf(loved).length).toBe(loved[0]?.songs.length);
    });
});
