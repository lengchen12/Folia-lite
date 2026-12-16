import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appDatabase, APP_DATABASE_NAME } from '../../../src/services/appDatabase';
import { invalidateLocalLibraryInitialization, readLocalLibrary } from '../../../src/services/db';
import { readLocalSongSummaries } from '../../../src/services/repositories/localSongRepository';
import type { LocalSong } from '../../../src/types';

// test/unit/services/localSongSummaries.test.ts
// 摘要表 local_music_summaries：题面（A2）要求首屏列表不再整表读 local_music 的歌词正文。
// 这里守住三件事：摘要与 local_music 同步（直接写也成立）、摘要不带正文、1.7→1.8 迁移会补齐摘要。

const buildSong = (id: string, extra: Partial<LocalSong> = {}): LocalSong => ({
    id,
    fileName: `${id}.mp3`,
    filePath: `/music/${id}.mp3`,
    title: id,
    titleOrigin: 'import',
    importedMetadata: { title: id, titleSource: 'filename', artistNames: [] },
    duration: 180000,
    fileSize: 1024,
    mimeType: 'audio/mpeg',
    addedAt: 1,
    ...extra,
});

describe('local_music summary table', () => {
    beforeEach(async () => {
        await appDatabase.delete();
        await appDatabase.open();
        invalidateLocalLibraryInitialization();
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        await appDatabase.delete();
    });

    it('maintains summaries in the same transaction as direct writes, updates and deletes', async () => {
        const song = buildSong('a', {
            localLyricsContent: '[00:01.00]hello',
            hasLocalLyrics: true,
        });
        await appDatabase.local_music.put(song);

        const summary = await appDatabase.local_music_summaries.get('a');
        expect(summary).toMatchObject({ id: 'a', hasLocalLyrics: true });
        expect(summary).not.toHaveProperty('localLyricsContent');
        expect(await appDatabase.local_music.get('a')).toMatchObject({ localLyricsContent: '[00:01.00]hello' });

        await appDatabase.local_music.update('a', { playCount: 7 });
        expect(await appDatabase.local_music_summaries.get('a')).toMatchObject({ playCount: 7 });

        await appDatabase.local_music.delete('a');
        expect(await appDatabase.local_music_summaries.get('a')).toBeUndefined();
    });

    it('runs inside explicit transactions that only list local_music', async () => {
        await appDatabase.transaction('rw', appDatabase.local_music, async () => {
            await appDatabase.local_music.bulkPut([buildSong('x'), buildSong('y')]);
        });
        expect((await appDatabase.local_music_summaries.toCollection().primaryKeys()).sort()).toEqual(['x', 'y']);

        await appDatabase.transaction('rw', appDatabase.local_music, async () => {
            await appDatabase.local_music.toCollection().modify(song => { song.playCount = 3; });
        });
        expect(await appDatabase.local_music_summaries.get('x')).toMatchObject({ playCount: 3 });
    });

    it('reads summaries without reading the full local_music table', async () => {
        await appDatabase.local_music.put(buildSong('a', { localLyricsContent: '[00:01.00]hello', hasLocalLyrics: true }));
        // 规则版本没记过时第一次读会走整表迁移那一趟（并记下版本）；这里先把它跑掉再量。
        await readLocalSongSummaries();
        const fullRead = vi.spyOn(appDatabase.local_music, 'toArray');

        const songs = await readLocalSongSummaries();

        expect(songs[0]).toMatchObject({ id: 'a' });
        expect(songs[0]).not.toHaveProperty('localLyricsContent');
        expect(fullRead).not.toHaveBeenCalled();
    });

    it('rebuilds summaries when the row counts drift (e.g. clear() skips hooks)', async () => {
        await appDatabase.local_music.put(buildSong('a', { localLyricsContent: '[00:01.00]hello', hasLocalLyrics: true }));
        await appDatabase.local_music.clear();
        await appDatabase.local_music.put(buildSong('b'));

        const songs = await readLocalSongSummaries();

        expect(songs.map(song => song.id)).toEqual(['b']);
        expect(await appDatabase.local_music_summaries.get('a')).toBeUndefined();
    });

    it('caches the library read for the session and drops the cache when local_music changes', async () => {
        await appDatabase.local_music.put(buildSong('a'));
        const summaryRead = vi.spyOn(appDatabase.local_music_summaries, 'toArray');

        await readLocalLibrary();
        const afterFirst = summaryRead.mock.calls.length;
        await readLocalLibrary();
        expect(summaryRead.mock.calls.length).toBe(afterFirst);

        await appDatabase.local_music.update('a', { playCount: 2 });
        invalidateLocalLibraryInitialization();
        await readLocalLibrary();
        expect(summaryRead.mock.calls.length).toBe(afterFirst + 1);
    });

    it('populates summaries when upgrading a 1.7 database', async () => {
        await appDatabase.delete();

        const previous = new Dexie(APP_DATABASE_NAME);
        previous.version(1.7).stores({
            session: '',
            api_cache: 'key',
            user_cache: 'key',
            media_cache: 'key',
            metadata_cache: 'key',
            local_music: 'id, localCoverAssetId, localLyricsAssetId, localStemsAssetId, albumContextKey, playCount, lastPlayedAt',
            local_playlists: 'id, kind, updatedAt',
            play_events: 'id, songId, startedAt, day, endReason, [songId+startedAt]',
            play_daily: 'id, day, songId, [day+songId]',
            local_music_tombstones: 'id, identityKey, deletedAt',
            theme_registry: 'fingerprint',
            local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt',
            local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin',
            local_cover_assets: 'id',
            local_artifacts: 'id, kind',
            song_affinity: 'songId, recent, history, updatedDay, mutedUntil',
            artist_profiles: 'id, updatedAt',
            artist_photos: 'id, entityId, createdAt, [entityId+createdAt]',
            year_reviews: 'id, year, generatedAt',
        });
        await previous.table('local_music').put(buildSong('old', {
            localLyricsContent: '[00:01.00]line',
            hasLocalLyrics: true,
        }));
        previous.close();

        await appDatabase.open();

        expect(appDatabase.verno).toBe(1.8);
        const summary = await appDatabase.local_music_summaries.get('old');
        expect(summary).toMatchObject({ id: 'old', hasLocalLyrics: true });
        expect(summary).not.toHaveProperty('localLyricsContent');
        expect(await appDatabase.local_music.get('old')).toMatchObject({ localLyricsContent: '[00:01.00]line' });
    });
});
