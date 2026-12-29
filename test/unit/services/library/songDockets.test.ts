import 'fake-indexeddb/auto';

import { beforeEach, describe, expect, it } from 'vitest';
import { appDatabase } from '@/services/appDatabase';
import type { LocalPlaylist, LocalSong } from '@/types';
import type { PlayDaily, PlayEvent, SongTombstone } from '@/types/localHistory';
import type { SongAffinity } from '@/types/taste';
import {
    adoptUniqueFingerprintMissingRows,
    deleteOldEntry,
    deleteSongDocket,
    listSongDockets,
    matchSongToDocket,
    matchSongToMissingRow,
    mergeSongGroup,
    previewAutomaticFingerprintAdoption,
    previewMergeSongGroup,
    previewSongMatch,
    previewSongToMissingRow,
    scoreSongDocket,
    scoreSongToMissingSong,
} from '@/services/library/songDockets';

// test/unit/services/library/songDockets.test.ts
// Matching is a hand-back of an id, not a deletion: the current row moves onto the old id, feeds
// every table that spells a song id, and leaves nothing behind under its temporary id. The cases
// that matter are the merges (counters, day rows, playlists) and the refusals (a missing side, an
// old id that is a live row again) — a refused match writes nothing.

const NOW = new Date('2026-12-09T10:00:00+07:00').getTime();

const song = (overrides: Partial<LocalSong> = {}): LocalSong => ({
    id: 'local_new',
    fileName: 'Song.flac',
    filePath: 'Library/Album/Song.flac',
    duration: 240_000,
    fileSize: 41_102_271,
    mimeType: 'audio/flac',
    addedAt: 1_790_000_000_000,
    title: 'Song',
    titleOrigin: 'import',
    importedMetadata: {
        title: 'Song',
        titleSource: 'embedded',
        artistNames: ['Artist'],
        albumName: 'Album',
    },
    ...overrides,
});

const docket = (overrides: Partial<SongTombstone> = {}): SongTombstone => ({
    id: 'local_old',
    identityKey: 'song|artist|album|120',
    deletedAt: NOW,
    filePath: 'Library/Album/Song.flac',
    durationMs: 240_000,
    addedAt: 1_700_000_000_000,
    playCount: 7,
    completedCount: 5,
    skipCount: 2,
    totalHeardMs: 1_600_000,
    firstPlayedAt: 1_000,
    lastPlayedAt: 2_000,
    ...overrides,
});

const event = (id: string, songId: string, startedAt: number): PlayEvent => ({
    id,
    songId,
    startedAt,
    endedAt: startedAt + 1_000,
    heardMs: 1_000,
    durationMs: 240_000,
    completed: 1,
    endReason: 'ended',
    seekCount: 0,
    day: 20_000,
});

const daily = (id: string, day: number, songId: string, plays: number): PlayDaily => ({
    id,
    day,
    songId,
    plays,
    completed: plays,
    skipped: 0,
    heardMs: plays * 1_000,
    legacy: 0,
});

const playlist = (id: string, songIds: string[]): LocalPlaylist => ({
    id,
    name: id,
    songIds,
    createdAt: 1,
    updatedAt: 1,
    kind: 'manual',
});

const affinity = (songId: string, history: number, lastEvidenceAt: number): SongAffinity => ({
    songId,
    recent: 50,
    history,
    recentDay: 20_000,
    recentDayPos: 0,
    recentDayNeg: 0,
    recentSessionPos: 0,
    recentSessionNeg: 0,
    lastEvidenceAt,
    updatedDay: 20_000,
    manualUpDay: 20_000,
    manualUpCount: 0,
    manualDownDay: 20_000,
    manualDownCount: 0,
});

const resetDatabase = async () => {
    await appDatabase.delete();
    await appDatabase.open();
};

beforeEach(async () => {
    await resetDatabase();
});

describe('listSongDockets / deleteSongDocket', () => {
    it('lists newest deletion first', async () => {
        await appDatabase.local_music_tombstones.bulkPut([
            docket({ id: 'older', deletedAt: NOW - 10_000 }),
            docket({ id: 'newest', deletedAt: NOW }),
            docket({ id: 'middle', deletedAt: NOW - 5_000 }),
        ]);

        expect((await listSongDockets()).map(row => row.id)).toEqual(['newest', 'middle', 'older']);
    });

    it('deletes one docket and reports whether it was there', async () => {
        await appDatabase.local_music_tombstones.put(docket());

        expect(await deleteSongDocket('local_old')).toBe(true);
        expect(await deleteSongDocket('local_old')).toBe(false);
        expect(await appDatabase.local_music_tombstones.count()).toBe(0);
    });
});

describe('matchSongToDocket', () => {
    it('merges the counters by summing them, and the docket arrival date', async () => {
        await appDatabase.local_music.put(song({
            playCount: 3,
            completedCount: 1,
            skipCount: 4,
            totalHeardMs: 500_000,
            firstPlayedAt: 3_000,
            lastPlayedAt: 9_000,
        }));
        await appDatabase.local_music_tombstones.put(docket());

        const result = await matchSongToDocket('local_new', 'local_old', NOW);

        expect(result).toEqual({ ok: true, mergedId: 'local_old' });
        const merged = await appDatabase.local_music.get('local_old');
        expect(merged).toMatchObject({
            id: 'local_old',
            playCount: 10,
            completedCount: 6,
            skipCount: 6,
            totalHeardMs: 2_100_000,
            firstPlayedAt: 1_000,
            lastPlayedAt: 9_000,
            addedAt: 1_700_000_000_000,
        });
        // The row keeps the current file's metadata; only its identity and counters are merged.
        expect(merged?.filePath).toBe('Library/Album/Song.flac');
        expect(merged?.title).toBe('Song');
        expect(await appDatabase.local_music.get('local_new')).toBeUndefined();
        expect(await appDatabase.local_music_tombstones.count()).toBe(0);
    });

    it('keeps the current arrival date when the docket has none', async () => {
        await appDatabase.local_music.put(song());
        await appDatabase.local_music_tombstones.put(docket({ addedAt: undefined }));

        await matchSongToDocket('local_new', 'local_old', NOW);

        expect((await appDatabase.local_music.get('local_old'))?.addedAt).toBe(1_790_000_000_000);
    });

    it('repoints events, day rows, playlists, affinity and the library assignment', async () => {
        await appDatabase.local_music.put(song());
        await appDatabase.local_music_tombstones.put(docket());
        await appDatabase.play_events.bulkPut([
            event('e1', 'local_new', 10),
            event('e2', 'local_new', 20),
            event('e3', 'local_old', 30),
        ]);
        await appDatabase.play_daily.bulkPut([
            daily('100:local_new', 100, 'local_new', 1),
            daily('200:local_new', 200, 'local_new', 2),
            daily('200:local_old', 200, 'local_old', 5),
        ]);
        await appDatabase.local_playlists.bulkPut([
            playlist('p1', ['local_new', 'other']),
            playlist('p2', ['local_old', 'local_new']),
            playlist('p3', ['other']),
        ]);
        await appDatabase.song_affinity.put(affinity('local_new', 60, 500));
        await appDatabase.song_affinity.put(affinity('local_old', 55, 400));
        await appDatabase.local_library_assignments.put({
            songId: 'local_new',
            artistEntityIds: ['artist-new'],
            artistOrigin: 'import',
            albumEntityId: 'album-new',
            albumOrigin: 'import',
            updatedAt: 2,
        });
        await appDatabase.local_library_assignments.put({
            songId: 'local_old',
            artistEntityIds: ['artist-old'],
            artistOrigin: 'import',
            albumEntityId: 'album-old',
            albumOrigin: 'import',
            updatedAt: 1,
        });

        await matchSongToDocket('local_new', 'local_old', NOW);

        expect((await appDatabase.play_events.toArray()).map(row => [row.id, row.songId]).sort())
            .toEqual([['e1', 'local_old'], ['e2', 'local_old'], ['e3', 'local_old']]);

        // The day row both ids held is summed, not overwritten; the other is re-keyed.
        expect(await appDatabase.play_daily.get('100:local_old')).toMatchObject({ songId: 'local_old', plays: 1 });
        expect(await appDatabase.play_daily.get('200:local_old')).toMatchObject({
            songId: 'local_old',
            plays: 7,
            completed: 7,
            heardMs: 7_000,
        });
        expect(await appDatabase.play_daily.get('200:local_new')).toBeUndefined();
        expect(await appDatabase.play_daily.count()).toBe(2);

        expect((await appDatabase.local_playlists.get('p1'))?.songIds).toEqual(['local_old', 'other']);
        // A playlist holding both ids keeps one entry, not two copies of the same song.
        expect((await appDatabase.local_playlists.get('p2'))?.songIds).toEqual(['local_old']);
        expect((await appDatabase.local_playlists.get('p3'))?.songIds).toEqual(['other']);
        expect((await appDatabase.local_playlists.get('p2'))?.updatedAt).toBe(1);

        expect(await appDatabase.song_affinity.get('local_new')).toBeUndefined();
        expect(await appDatabase.song_affinity.get('local_old')).toMatchObject({ songId: 'local_old', history: 60, recent: 50 });

        const assignments = await appDatabase.local_library_assignments.toArray();
        expect(assignments).toHaveLength(1);
        expect(assignments[0]).toMatchObject({ songId: 'local_old', artistEntityIds: ['artist-new'] });
    });

    it('refuses an old id that is a live row again and writes nothing', async () => {
        await appDatabase.local_music.put(song());
        await appDatabase.local_music_tombstones.put(docket());
        await appDatabase.local_music.put(song({ id: 'local_old', filePath: 'Library/Other.flac' }));
        await appDatabase.play_events.put(event('e1', 'local_new', 10));

        const result = await matchSongToDocket('local_new', 'local_old', NOW);

        expect(result).toEqual({ ok: false, reason: 'id-conflict' });
        expect(await appDatabase.local_music.get('local_new')).toBeTruthy();
        expect((await appDatabase.local_music.get('local_old'))?.filePath).toBe('Library/Other.flac');
        expect(await appDatabase.local_music_tombstones.count()).toBe(1);
        expect((await appDatabase.play_events.get('e1'))?.songId).toBe('local_new');
    });

    it('refuses a missing current row', async () => {
        await appDatabase.local_music_tombstones.put(docket());

        expect(await matchSongToDocket('local_missing', 'local_old', NOW))
            .toEqual({ ok: false, reason: 'missing-song' });
        expect(await appDatabase.local_music_tombstones.count()).toBe(1);
    });

    it('refuses a missing docket', async () => {
        await appDatabase.local_music.put(song());

        expect(await matchSongToDocket('local_new', 'local_missing', NOW))
            .toEqual({ ok: false, reason: 'missing-docket' });
        expect(await appDatabase.local_music.get('local_new')).toBeTruthy();
    });
});

describe('previewSongMatch', () => {
    it('reports the merged counters and references without writing anything', async () => {
        await appDatabase.local_music.put(song({ playCount: 1, completedCount: 0, skipCount: 1, totalHeardMs: 1_000, lastPlayedAt: 500 }));
        await appDatabase.local_music_tombstones.put(docket());
        await appDatabase.play_events.bulkPut([
            event('e1', 'local_new', 10),
            event('e2', 'local_new', 20),
            event('e3', 'local_old', 30),
            event('e4', 'local_old', 40),
        ]);
        await appDatabase.local_playlists.bulkPut([
            playlist('p1', ['local_new', 'other']),
            playlist('p2', ['local_new', 'local_old']),
            playlist('p3', ['other']),
        ]);

        const preview = await previewSongMatch('local_new', 'local_old');

        expect(preview).toEqual({
            playCount: 8,
            completedCount: 5,
            skipCount: 3,
            totalHeardMs: 1_601_000,
            lastPlayedAt: 2_000,
            addedAt: 1_700_000_000_000,
            historyEvents: 4,
            playlistEntries: 2,
        });

        // Read-only: both rows, the events and the playlist entries are exactly as they were.
        expect(await appDatabase.local_music.get('local_new')).toBeTruthy();
        expect(await appDatabase.local_music_tombstones.get('local_old')).toBeTruthy();
        expect(await appDatabase.play_events.count()).toBe(4);
        expect((await appDatabase.local_playlists.get('p2'))?.songIds).toEqual(['local_new', 'local_old']);
    });

    it('returns null when either side is gone', async () => {
        await appDatabase.local_music.put(song());

        expect(await previewSongMatch('local_new', 'local_old')).toBeNull();
        expect(await previewSongMatch('missing', 'local_old')).toBeNull();
    });

    it('leaves lastPlayedAt out when neither side has one', async () => {
        await appDatabase.local_music.put(song({ lastPlayedAt: undefined }));
        await appDatabase.local_music_tombstones.put(docket({ lastPlayedAt: undefined }));

        const preview = await previewSongMatch('local_new', 'local_old');

        expect(preview).not.toBeNull();
        expect('lastPlayedAt' in (preview as object)).toBe(false);
    });
});

describe('scoreSongDocket', () => {
    it('ranks the same recording by length and ignores the album it was reissued on', () => {
        const exact = scoreSongDocket(song(), docket());
        const nearLength = scoreSongDocket(song({ duration: 243_000 }), docket());
        const otherAlbum = scoreSongDocket(song(), docket({ identityKey: 'song|artist|some compilation|120' }));

        // "XX 首经典" reissues the same recording: a different album must not change the ranking.
        expect(otherAlbum).toBeCloseTo(exact, 5);
        // A length that drifted, on the other hand, is the difference between two takes.
        expect(nearLength).toBeLessThan(exact);
        expect(exact).toBeCloseTo(1, 5);
        expect(nearLength).toBeGreaterThan(0.8);
    });

    it('refuses a same-title song by another artist', () => {
        // 如愿 by 刘惜君/张韶涵 and 如愿 by 王菲 are two songs; the artist is the gate.
        expect(scoreSongDocket(song(), docket({ identityKey: 'song|someone else|album|120' }))).toBe(0);
    });

    it('folds case, punctuation and artist order the way the identity key does', () => {
        const scored = scoreSongDocket(
            song({
                title: 'Song (Remastered)',
                importedMetadata: {
                    title: 'Song (Remastered)',
                    titleSource: 'embedded',
                    artistNames: ['B', 'A'],
                    albumName: 'Album',
                },
            }),
            docket({ identityKey: 'song remastered|a b|album|120' }),
        );

        // Title, artists and length all agree after folding.
        expect(scored).toBeCloseTo(1, 5);
    });

    it('scores a tagless row by its length only', () => {
        const scored = scoreSongDocket(
            song({ title: '', importedMetadata: { title: '', titleSource: 'filename', artistNames: [], albumName: undefined } }),
            docket({ identityKey: 'song|artist|album|120' }),
        );

        expect(scored).toBeCloseTo(0.3, 5);
    });

    it('recognises a CJK rename when a featured artist moved into artistNames', () => {
        const oldRow = song({
            id: 'local_missing',
            title: '孤儿 (feat. 苦荣)',
            duration: 222_933,
            availability: 'missing',
            importedMetadata: {
                title: '孤儿 (feat. 苦荣)',
                titleSource: 'embedded',
                artistNames: ['陈奕迅'],
                albumName: '1+1 合唱精选',
            },
            localLyricsContent: '[00:01.00]旧歌词',
        });
        const renamed = song({
            title: '孤儿仔',
            duration: 222_933,
            importedMetadata: {
                title: '孤儿仔',
                titleSource: 'embedded',
                artistNames: ['陈奕迅', '苦荣'],
                albumName: '',
            },
            localLyricsContent: '',
        });
        const sameArtistSameLength = song({
            title: '看穿',
            duration: 222_933,
            importedMetadata: {
                title: '看穿',
                titleSource: 'embedded',
                artistNames: ['陈奕迅'],
                albumName: '',
            },
        });

        // Title + album + featured-artist placement all changed with the quality upgrade; the new
        // row still has to outrank unrelated same-artist songs that merely share the duration.
        expect(scoreSongToMissingSong(renamed, oldRow)).toBeGreaterThan(0.8);
        expect(scoreSongToMissingSong(sameArtistSameLength, oldRow)).toBe(0);
    });

    it('adds a small bonus when the lyrics read the same', () => {
        const docketWithLyrics = docket({ lyricsSample: 'lineonelinetwo' });
        // 250 s is outside the length tolerance, so only the lyrics separate the two scores.
        const withoutLyrics = scoreSongDocket(song({ duration: 250_000 }), docket());
        const withLyrics = scoreSongDocket(
            song({ duration: 250_000, localLyricsContent: '[00:01.00]line one line two' }),
            docketWithLyrics,
        );

        expect(withoutLyrics).toBeGreaterThan(0);
        expect(withLyrics).toBeCloseTo(withoutLyrics + 0.1, 5);
    });
});

describe('previewSongToMissingRow / matchSongToMissingRow', () => {
    const missing = (overrides: Partial<LocalSong> = {}): LocalSong => song({
        id: 'local_missing',
        title: 'Song',
        filePath: 'Library/Old/Song.flac',
        fileSize: 12_345,
        availability: 'missing',
        missingDetectedAt: NOW,
        addedAt: 1_700_000_000_000,
        playCount: 7,
        completedCount: 5,
        skipCount: 2,
        totalHeardMs: 1_600_000,
        firstPlayedAt: 1_000,
        lastPlayedAt: 2_000,
        ...overrides,
    });

    it('scores a missing row from its readable metadata', () => {
        expect(scoreSongToMissingSong(song(), missing())).toBeCloseTo(1, 5);
        expect(scoreSongToMissingSong(song({
            importedMetadata: {
                title: 'Song',
                titleSource: 'embedded',
                artistNames: ['Someone else'],
                albumName: 'Album',
            },
        }), missing())).toBe(0);
    });

    it('previews a match into a missing row without changing any row', async () => {
        await appDatabase.local_music.put(song({ playCount: 3 }));
        await appDatabase.local_music.put(missing());

        const preview = await previewSongToMissingRow('local_new', 'local_missing');

        expect(preview).toEqual({
            playCount: 10,
            completedCount: 5,
            skipCount: 2,
            totalHeardMs: 1_600_000,
            lastPlayedAt: 2_000,
            addedAt: 1_700_000_000_000,
            historyEvents: 0,
            playlistEntries: 0,
        });
        expect(await appDatabase.local_music.get('local_new')).toBeTruthy();
        expect((await appDatabase.local_music.get('local_missing'))?.availability).toBe('missing');
    });

    it('refuses to preview a missing row that is actually present', async () => {
        await appDatabase.local_music.put(song());
        await appDatabase.local_music.put(missing({ availability: undefined }));

        expect(await previewSongToMissingRow('local_new', 'local_missing')).toBeNull();
    });

    it('claims a fresh file against a missing row, keeping the new file and merging history', async () => {
        await appDatabase.local_music.put(song({ playCount: 3, fileSize: 41_102_271 }));
        await appDatabase.local_music.put(missing());
        await appDatabase.play_events.put(event('e1', 'local_new', 10));
        await appDatabase.local_playlists.put(playlist('p1', ['local_new', 'local_missing']));

        const result = await matchSongToMissingRow('local_new', 'local_missing', NOW);

        expect(result).toEqual({ ok: true, mergedId: 'local_missing' });
        const merged = await appDatabase.local_music.get('local_missing');
        expect(merged).toMatchObject({
            id: 'local_missing',
            title: 'Song',
            filePath: 'Library/Album/Song.flac',
            fileSize: 41_102_271,
            playCount: 10,
            addedAt: 1_700_000_000_000,
        });
        expect(merged?.availability).toBeUndefined();
        expect(await appDatabase.local_music.get('local_new')).toBeUndefined();
        expect(await appDatabase.local_music_tombstones.count()).toBe(0);
        expect((await appDatabase.play_events.get('e1'))?.songId).toBe('local_missing');
        expect((await appDatabase.local_playlists.get('p1'))?.songIds).toEqual(['local_missing']);
    });

    it('refuses when the target is present, absent, or the source is missing', async () => {
        await appDatabase.local_music.put(song());
        await appDatabase.local_music.put(missing({ availability: undefined }));
        expect(await matchSongToMissingRow('local_new', 'local_missing', NOW))
            .toEqual({ ok: false, reason: 'id-conflict' });
        expect(await matchSongToMissingRow('local_new', 'local_gone', NOW))
            .toEqual({ ok: false, reason: 'missing-docket' });

        await appDatabase.local_music.clear();
        await appDatabase.local_music.put(song({ availability: 'missing' }));
        await appDatabase.local_music.put(missing());
        expect(await matchSongToMissingRow('local_new', 'local_missing', NOW))
            .toEqual({ ok: false, reason: 'missing-song' });
    });

    it('deletes a hidden old row and clears its song-scoped caches', async () => {
        // Node exposes navigator without StorageManager; the library delete path checks OPFS via it.
        const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
        Object.defineProperty(globalThis, 'navigator', { value: { storage: {} }, configurable: true });
        try {
            await appDatabase.local_music.put(missing({
                id: 'local_hidden',
                title: 'Hidden Song',
                hiddenByUser: true,
            }));
            await appDatabase.api_cache.put({ key: 'api:local:local_hidden:bio', data: 'x', timestamp: 1 });
            await appDatabase.user_cache.put({ key: 'user:lyrics_draft_v1_local_hidden', data: 'x', timestamp: 1 });
            await appDatabase.api_cache.put({ key: 'api:local:other:bio', data: 'x', timestamp: 1 });

            expect(await deleteOldEntry('hidden', 'local_hidden')).toBe(true);
            expect(await appDatabase.local_music.get('local_hidden')).toBeUndefined();
            expect(await appDatabase.api_cache.get('api:local:local_hidden:bio')).toBeUndefined();
            expect(await appDatabase.user_cache.get('user:lyrics_draft_v1_local_hidden')).toBeUndefined();
            expect(await appDatabase.api_cache.get('api:local:other:bio')).toBeTruthy();
        } finally {
            if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
            else delete (globalThis as { navigator?: unknown }).navigator;
        }
    });
});

describe('adoptUniqueFingerprintMissingRows', () => {
    const missing = (overrides: Partial<LocalSong> = {}): LocalSong => song({
        id: 'local_missing',
        filePath: 'Library/Old/Song.flac',
        fileSize: 41_102_271,
        availability: 'missing',
        missingDetectedAt: NOW,
        addedAt: 1_700_000_000_000,
        playCount: 7,
        ...overrides,
    });

    it('claims a present row into the unique missing fingerprint match in the whole library', async () => {
        await appDatabase.local_music.put(song({ id: 'local_new', playCount: 3 }));
        await appDatabase.local_music.put(missing());
        await appDatabase.local_music.put(song({
            id: 'unrelated',
            fileSize: 999,
            duration: 100_000,
            title: 'Other',
        }));
        await appDatabase.local_playlists.put(playlist('p1', ['local_new']));

        const plan = previewAutomaticFingerprintAdoption(await appDatabase.local_music.toArray());
        expect(plan.adopted).toEqual([{ missingId: 'local_missing', presentId: 'local_new' }]);
        expect(await appDatabase.local_music.get('local_missing')).toMatchObject({ availability: 'missing' });

        const result = await adoptUniqueFingerprintMissingRows();

        expect(result.adopted).toEqual([{ missingId: 'local_missing', presentId: 'local_new' }]);
        const merged = await appDatabase.local_music.get('local_missing');
        expect(merged).toMatchObject({
            id: 'local_missing',
            filePath: 'Library/Album/Song.flac',
            fileSize: 41_102_271,
            playCount: 10,
        });
        expect(merged?.availability).toBeUndefined();
        expect(await appDatabase.local_music.get('local_new')).toBeUndefined();
        expect(await appDatabase.local_music.get('unrelated')).toBeTruthy();
        expect((await appDatabase.local_playlists.get('p1'))?.songIds).toEqual(['local_missing']);
    });

    it('does not adopt when the fingerprint has more than one candidate on either side', async () => {
        await appDatabase.local_music.put(song({ id: 'new1' }));
        await appDatabase.local_music.put(song({ id: 'new2', filePath: 'Library/Other/Song.flac', duration: 240_100 }));
        await appDatabase.local_music.put(missing());

        expect((await adoptUniqueFingerprintMissingRows()).adopted).toEqual([]);
        expect(await appDatabase.local_music.get('local_missing')).toBeTruthy();
        expect(await appDatabase.local_music.get('new1')).toBeTruthy();

        await appDatabase.local_music.clear();
        await appDatabase.local_music.put(song({ id: 'new1' }));
        await appDatabase.local_music.put(missing({ id: 'missing1' }));
        await appDatabase.local_music.put(missing({ id: 'missing2', filePath: 'Library/Other/Song.flac', duration: 240_100 }));

        const adopted = await adoptUniqueFingerprintMissingRows();
        expect(adopted.adopted).toEqual([
            { missingId: 'missing1', presentId: 'new1' },
            { missingId: 'missing2', presentId: 'new1' },
        ]);
        const survivor = await appDatabase.local_music.get('missing1');
        expect(survivor).toMatchObject({
            id: 'missing1',
            filePath: 'Library/Album/Song.flac',
            playCount: 14,
        });
        expect(survivor?.availability).toBeUndefined();
        expect(await appDatabase.local_music.get('missing2')).toBeUndefined();
        expect(await appDatabase.local_music.get('new1')).toBeUndefined();
    });

    it('skips unreachable, hidden and already-merged rows', async () => {
        await appDatabase.local_music.put(song({ id: 'new1' }));
        await appDatabase.local_music.put(missing({ id: 'skip', fileSize: 41_102_271 }));
        await appDatabase.local_music.put(missing({ id: 'hidden', hiddenByUser: true }));
        await appDatabase.local_music.put(missing({ id: 'merged', mergedIntoId: 'legacy' }));

        const result = await adoptUniqueFingerprintMissingRows(new Set(['skip']));

        expect(result.adopted).toEqual([]);
        expect(await appDatabase.local_music.get('new1')).toBeTruthy();
        expect(await appDatabase.local_music.get('skip')).toBeTruthy();
        expect(await appDatabase.local_music.get('hidden')).toBeTruthy();
        expect(await appDatabase.local_music.get('merged')).toBeTruthy();
    });

    it('adopts a re-encoded row when title, artists and duration match one present row uniquely', async () => {
        await appDatabase.local_music.put(song({
            id: 'local_new',
            fileSize: 99_999_999,
            duration: 240_200,
            title: 'Song',
        }));
        await appDatabase.local_music.put(missing({
            fileSize: 41_102_271,
            duration: 240_000,
            title: 'Song',
        }));

        const result = await adoptUniqueFingerprintMissingRows();

        expect(result.adopted).toEqual([{ missingId: 'local_missing', presentId: 'local_new' }]);
        expect(await appDatabase.local_music.get('local_missing')).toMatchObject({
            filePath: 'Library/Album/Song.flac',
            fileSize: 99_999_999,
        });
        expect(await appDatabase.local_music.get('local_new')).toBeUndefined();
    });

    it('does not adopt by metadata when two present rows fit the same title/artist/duration', async () => {
        await appDatabase.local_music.put(song({ id: 'new1', fileSize: 99_999_998, title: 'Song' }));
        await appDatabase.local_music.put(song({ id: 'new2', fileSize: 99_999_999, title: 'Song' }));
        await appDatabase.local_music.put(missing({ fileSize: 41_102_271, title: 'Song' }));

        expect((await adoptUniqueFingerprintMissingRows()).adopted).toEqual([]);
        expect(await appDatabase.local_music.get('local_missing')).toBeTruthy();
    });
});

describe('mergeSongGroup / previewMergeSongGroup', () => {
    it('merges every group member in one preview and one operation, keeping the selected row', async () => {
        const a = song({ id: 'a', title: 'A', fileName: 'A.flac', filePath: 'Library/A.flac', fileSize: 111, playCount: 2, addedAt: 1_000 });
        const b = song({ id: 'b', title: 'B', fileName: 'B.flac', filePath: 'Library/B.flac', fileSize: 222, duration: 241_000, playCount: 3, addedAt: 2_000 });
        const c = song({ id: 'c', title: 'C', fileName: 'C.flac', filePath: 'Library/C.flac', fileSize: 333, playCount: 4, addedAt: 3_000 });
        await appDatabase.local_music.bulkPut([a, b, c]);
        await appDatabase.local_playlists.put(playlist('p1', ['a', 'b', 'c']));

        const preview = await previewMergeSongGroup({ keepId: 'b', mergeIds: ['a', 'c'] });
        expect(preview).toMatchObject({
            playCount: 9,
            playlistEntries: 1,
            absorbedCount: 2,
            absorbedIds: ['a', 'c'],
            keptFilePath: 'Library/B.flac',
            absorbedFiles: [
                { id: 'a', filePath: 'Library/A.flac', fileName: 'A.flac', durationMs: 240_000 },
                { id: 'c', filePath: 'Library/C.flac', fileName: 'C.flac', durationMs: 240_000 },
            ],
        });

        const result = await mergeSongGroup({ keepId: 'b', mergeIds: ['a', 'c'] });
        expect(result).toEqual({ ok: true, mergedId: 'b', absorbedRowAfter: 'hidden-merged' });
        const kept = await appDatabase.local_music.get('b');
        expect(kept).toMatchObject({
            id: 'b',
            title: 'B',
            filePath: 'Library/B.flac',
            fileSize: 222,
            playCount: 9,
        });
        expect(kept?.availability).toBeUndefined();
        expect(await appDatabase.local_music.get('a')).toMatchObject({ availability: 'missing', hiddenByUser: true, mergedIntoId: 'b' });
        expect(await appDatabase.local_music.get('c')).toMatchObject({ availability: 'missing', hiddenByUser: true, mergedIntoId: 'b' });
        expect((await appDatabase.local_playlists.get('p1'))?.songIds).toEqual(['b']);
    });

    it('refuses a whole-group merge before writing when one member is gone', async () => {
        await appDatabase.local_music.put(song({ id: 'a', title: 'A' }));
        await appDatabase.local_music.put(song({ id: 'b', title: 'B' }));

        const result = await mergeSongGroup({ keepId: 'a', mergeIds: ['b', 'missing'] });

        expect(result).toEqual({ ok: false, reason: 'missing-song' });
        expect(await appDatabase.local_music.get('a')).toBeTruthy();
        expect(await appDatabase.local_music.get('b')).toBeTruthy();
    });

    it('rolls the whole group transaction back when a later pair fails mid-write', async () => {
        const a = song({ id: 'a', title: 'A', fileName: 'A.flac', filePath: 'Library/A.flac', playCount: 2 });
        const b = song({ id: 'b', title: 'B', fileName: 'B.flac', filePath: 'Library/B.flac', playCount: 3 });
        const c = song({ id: 'c', title: 'C', fileName: 'C.flac', filePath: 'Library/C.flac', playCount: 4 });
        await appDatabase.local_music.bulkPut([a, b, c]);
        await appDatabase.local_playlists.put(playlist('p1', ['a', 'b', 'c']));
        let failOnC = true;
        appDatabase.local_music.hook('updating', (_modifications, primKey) => {
            if (failOnC && primKey === 'c') throw new Error('forced write failure');
        });

        await expect(mergeSongGroup({ keepId: 'b', mergeIds: ['a', 'c'] })).rejects.toThrow('forced write failure');
        failOnC = false;
        expect(await appDatabase.local_music.get('a')).toMatchObject({ id: 'a', playCount: 2 });
        expect(await appDatabase.local_music.get('b')).toMatchObject({ id: 'b', playCount: 3 });
        expect(await appDatabase.local_music.get('c')).toMatchObject({ id: 'c', playCount: 4 });
        expect(await appDatabase.local_music.get('a')).not.toHaveProperty('mergedIntoId');
        expect((await appDatabase.local_playlists.get('p1'))?.songIds).toEqual(['a', 'b', 'c']);
    });
});
