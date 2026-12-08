import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { appDatabase } from '@/services/appDatabase';
import { buildBackupArchive } from '@/services/backup/backupExport';
import { importBackupArchive } from '@/services/backup/backupImport';
import { BACKUP_FILE_NAMES, BACKUP_SCHEMA_VERSION } from '@/services/backup/backupFormat';
import { getLocalPlaylists, saveLocalPlaylists } from '@/services/localPlaylistService';
import type { PlayDaily, PlayEvent } from '@/types/localHistory';
import type { LocalPlaylist, LocalSong } from '@/types';

// 备份 roundtrip（M3-03）：导出 → 清空 → 导入，歌单（含收藏那份）与曲库行都要回来；
// 版本不匹配要明确拒绝；重名歌单加后缀而不是覆盖。

const songOf = (id: string, title: string): LocalSong => ({
    id,
    title,
    filePath: `Albums/${title}.flac`,
    fileName: `${title}.flac`,
    fileSize: 1000,
    mimeType: 'audio/flac',
    duration: 200_000,
    addedAt: 1,
    updatedAt: 1,
} as unknown as LocalSong);

const playlistOf = (id: string, name: string, kind: 'manual' | 'favorite' = 'manual'): LocalPlaylist => ({
    id,
    name,
    kind,
    isFavorite: kind === 'favorite',
    songIds: [],
    createdAt: 1,
    updatedAt: 1,
} as LocalPlaylist);

const zipOf = (files: Record<string, unknown>): Uint8Array => {
    const entries: Record<string, Uint8Array> = {};
    for (const [name, value] of Object.entries(files)) entries[name] = strToU8(JSON.stringify(value));
    return zipSync(entries, { level: 0 });
};

const resetDatabase = async () => {
    await appDatabase.delete();
    await appDatabase.open();
};

describe('backup roundtrip', () => {
    beforeEach(async () => {
        await resetDatabase();
        (globalThis as unknown as { window: unknown }).window = {
            localStorage: {
                length: 0,
                key: () => null,
                getItem: () => null,
                setItem: () => {},
            },
        };
    });

    it('brings the songs and the playlists back, favorite included', async () => {
        await appDatabase.local_music.bulkPut([songOf('song-a', 'Alpha')]);
        await saveLocalPlaylists([playlistOf('pl-fav', 'Liked', 'favorite'), playlistOf('pl-manual', 'Mix')]);

        const archive = await buildBackupArchive(new Date('2026-11-20T10:00:00Z'));
        expect(archive.counts.songs).toBe(1);
        expect(archive.counts.playlists).toBe(2);
        expect(archive.manifest.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);

        const bytes = new Uint8Array(await archive.blob.arrayBuffer());
        await resetDatabase();

        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.summary.songsAdded).toBe(1);
        // 收藏歌单全应用只留一份：包里那份并进本机这份（空的库首次读歌单会补种一张
        // 「Liked Songs」），所以只有那份普通歌单算「新增」。
        expect(result.summary.playlistsAdded).toBe(1);
        expect(result.summary.favoriteSongsMerged).toBe(0);
        expect(result.summary.needsRebind).toBe(true);

        const playlists = await getLocalPlaylists();
        expect(playlists.filter(playlist => playlist.kind === 'favorite')).toHaveLength(1);
        expect(playlists.map(playlist => playlist.name)).toContain('Mix');
        expect((await appDatabase.local_music.toArray()).map(song => song.id)).toEqual(['song-a']);
    });

    it('renames a playlist that already exists instead of overwriting it', async () => {
        await saveLocalPlaylists([playlistOf('pl-keep', 'Mix')]);
        const bytes = zipOf({
            [BACKUP_FILE_NAMES.manifest]: { schemaVersion: BACKUP_SCHEMA_VERSION, appVersion: 'dev', exportedAt: 1 },
            [BACKUP_FILE_NAMES.playlists]: { playlists: [playlistOf('pl-new', 'Mix')] },
        });

        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.summary.playlistsRenamed).toBe(1);
        const names = (await getLocalPlaylists()).map(playlist => playlist.name).sort();
        expect(names).toContain('Mix');
        expect(names).toContain('Mix (2)');
    });

    it('brings unresolved playlist rows back with the playlist (M3-09)', async () => {
        await saveLocalPlaylists([
            {
                ...playlistOf('pl-file', 'From file'),
                unresolved: [
                    { path: 'D:/Music/Missing.flac', durationSec: 245, artist: 'Artist', title: 'Title', addedAt: 7 },
                ],
            },
        ]);

        const archive = await buildBackupArchive(new Date('2026-11-20T10:00:00Z'));
        const bytes = new Uint8Array(await archive.blob.arrayBuffer());
        await resetDatabase();

        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(true);

        const imported = (await getLocalPlaylists()).find(playlist => playlist.id === 'pl-file');
        expect(imported?.unresolved).toEqual([
            { path: 'D:/Music/Missing.flac', durationSec: 245, artist: 'Artist', title: 'Title', addedAt: 7 },
        ]);
        expect(imported?.songIds).toEqual([]);
    });

    it('carries the play history both ways', async () => {
        const event: PlayEvent = {
            id: 'ev-1',
            songId: 'song-a',
            startedAt: 1_000,
            endedAt: 201_000,
            heardMs: 199_000,
            durationMs: 200_000,
            completed: 1,
            endReason: 'ended',
            seekCount: 0,
            day: 20260101,
        };
        const daily: PlayDaily = {
            id: '20260101:song-a',
            day: 20260101,
            songId: 'song-a',
            plays: 1,
            completed: 1,
            skipped: 0,
            heardMs: 199_000,
            legacy: 0,
        };
        await appDatabase.play_events.put(event);
        await appDatabase.play_daily.put(daily);

        const archive = await buildBackupArchive(new Date('2026-11-20T10:00:00Z'));
        expect(archive.counts.plays).toBe(1);

        const bytes = new Uint8Array(await archive.blob.arrayBuffer());
        await resetDatabase();

        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.summary.historyEventsAdded).toBe(1);
        expect(result.summary.historyDailyAdded).toBe(1);

        const restoredEvent = await appDatabase.play_events.get('ev-1');
        expect(restoredEvent?.heardMs).toBe(199_000);
        expect(restoredEvent?.completed).toBe(1);
        expect((await appDatabase.play_daily.get('20260101:song-a'))?.plays).toBe(1);
    });

    it('refuses a backup from a newer build', async () => {
        const bytes = zipOf({
            [BACKUP_FILE_NAMES.manifest]: { schemaVersion: BACKUP_SCHEMA_VERSION + 1, appVersion: 'future', exportedAt: 1 },
        });
        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.reason).toBe('version');
        expect(result.message).toContain('newer Folia');
    });

    it('refuses a zip that is not one of ours', async () => {
        const bytes = zipOf({ 'something.txt': { hello: 'world' } });
        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.reason).toBe('not-a-backup');
    });
});
