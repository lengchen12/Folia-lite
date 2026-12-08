import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { appDatabase } from '@/services/appDatabase';
import { buildBackupArchive } from '@/services/backup/backupExport';
import { importBackupArchive } from '@/services/backup/backupImport';
import {
    BACKUP_FILE_NAMES,
    BACKUP_SCHEMA_VERSION,
    backupChecksum,
} from '@/services/backup/backupFormat';
import { getLocalPlaylists, saveLocalPlaylists } from '@/services/localPlaylistService';
import type { LocalLibraryEntity, LocalPlaylist, LocalSong } from '@/types';
import type { PlayDaily, PlayEvent } from '@/types/localHistory';

// 导入的四条边界（M2-32 ③）：收藏歌单并进本机那份而不是再造一份；实体行只补缺不覆盖；
// 播放历史跟着包走且只补缺；包内容与指纹对不上就整包拒绝。

const songOf = (id: string, title: string, folderName?: string): LocalSong => ({
    id,
    title,
    filePath: `${folderName ?? 'Albums'}/${title}.flac`,
    fileName: `${title}.flac`,
    fileSize: 1000,
    mimeType: 'audio/flac',
    duration: 200_000,
    addedAt: 1,
    updatedAt: 1,
    ...(folderName ? { folderName } : {}),
} as unknown as LocalSong);

const playlistOf = (id: string, name: string, songIds: string[], kind: 'manual' | 'favorite' = 'manual'): LocalPlaylist => ({
    id,
    name,
    kind,
    isFavorite: kind === 'favorite',
    songIds,
    createdAt: 1,
    updatedAt: 1,
} as LocalPlaylist);

const entityOf = (id: string, displayName: string): LocalLibraryEntity => ({
    id,
    kind: 'artist',
    displayName,
    aliases: [],
    normalizedAliases: [],
    createdAt: 1,
    updatedAt: 1,
});

const eventOf = (id: string, songId: string): PlayEvent => ({
    id,
    songId,
    startedAt: 1,
    endedAt: 2,
    heardMs: 1_000,
    durationMs: 200_000,
    completed: 0,
    endReason: 'replaced',
    seekCount: 0,
    day: 20_000,
});

const dailyOf = (id: string, songId: string): PlayDaily => ({
    id,
    day: 20_000,
    songId,
    plays: 1,
    completed: 0,
    skipped: 0,
    heardMs: 1_000,
    legacy: 0,
});

const zipOf = (files: Record<string, unknown>): Uint8Array => {
    const entries: Record<string, Uint8Array> = {};
    for (const [name, value] of Object.entries(files)) entries[name] = strToU8(JSON.stringify(value));
    return zipSync(entries, { level: 0 });
};

const manifestOf = (extra: Record<string, unknown> = {}) => ({
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: 'dev',
    exportedAt: 1,
    ...extra,
});

const resetDatabase = async () => {
    await appDatabase.delete();
    await appDatabase.open();
};

describe('backup import merge rules', () => {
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

    it('pours the archived favorite into the local one instead of making a second', async () => {
        // 歌单里的 id 会在读取时按曲库校验，所以两首歌都得真的在库里。
        await appDatabase.local_music.bulkPut([songOf('song-x', 'X'), songOf('song-a', 'Alpha')]);
        await saveLocalPlaylists([
            playlistOf('pl-local-fav', 'Liked Songs', ['song-x'], 'favorite'),
            playlistOf('pl-mix', 'Mix', ['song-x']),
        ]);
        const bytes = zipOf({
            [BACKUP_FILE_NAMES.manifest]: manifestOf(),
            [BACKUP_FILE_NAMES.playlists]: {
                playlists: [
                    playlistOf('pl-other-fav', 'Liked', ['song-a', 'song-x'], 'favorite'),
                    playlistOf('pl-mix', 'Mix', ['song-a']),
                ],
            },
        });

        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        // 包里那份收藏的歌里只有 `song-a` 是本机没有的，所以合并数就是 1。
        expect(result.summary.favoriteSongsMerged).toBe(1);
        expect(result.summary.playlistsAdded).toBe(1);
        expect(result.summary.playlistsRenamed).toBe(1);

        const playlists = await getLocalPlaylists();
        const favorites = playlists.filter(playlist => playlist.kind === 'favorite');
        expect(favorites).toHaveLength(1);
        expect(favorites[0].id).toBe('pl-local-fav');
        expect(favorites[0].songIds).toEqual(['song-x', 'song-a']);
        // 同 id 的那份重排了新 id，本机那份没被覆盖。
        expect(playlists.find(playlist => playlist.id === 'pl-mix')?.songIds).toEqual(['song-x']);
    });

    it('never overwrites an entity row that is already here', async () => {
        await appDatabase.local_library_entities.bulkPut([entityOf('artist-1', 'Mine')]);
        const bytes = zipOf({
            [BACKUP_FILE_NAMES.manifest]: manifestOf(),
            [BACKUP_FILE_NAMES.library]: {
                songs: [],
                entities: [entityOf('artist-1', 'Theirs'), entityOf('artist-2', 'New')],
                assignments: [],
            },
        });

        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.summary.entitiesAdded).toBe(1);
        expect(result.summary.entitiesSkipped).toBe(1);

        const rows = await appDatabase.local_library_entities.toArray();
        expect(rows.find(row => row.id === 'artist-1')?.displayName).toBe('Mine');
        expect(rows.find(row => row.id === 'artist-2')?.displayName).toBe('New');
    });

    it('carries the play history across and adds nothing on a second import', async () => {
        const bytes = zipOf({
            [BACKUP_FILE_NAMES.manifest]: manifestOf(),
            [BACKUP_FILE_NAMES.library]: {
                songs: [songOf('song-a', 'Alpha', 'Music')],
                entities: [],
                assignments: [],
            },
            [BACKUP_FILE_NAMES.history]: {
                events: [eventOf('ev-1', 'song-a')],
                daily: [dailyOf('20000:song-a', 'song-a')],
            },
        });

        const first = await importBackupArchive(bytes);
        expect(first.ok).toBe(true);
        if (!first.ok) return;
        expect(first.summary.historyEventsAdded).toBe(1);
        expect(first.summary.historyDailyAdded).toBe(1);
        expect(first.summary.rebindRoots).toEqual(['Music']);

        const second = await importBackupArchive(bytes);
        expect(second.ok).toBe(true);
        if (!second.ok) return;
        expect(second.summary.historyEventsAdded).toBe(0);
        expect(second.summary.historyDailyAdded).toBe(0);
        expect(await appDatabase.play_events.count()).toBe(1);
        expect(await appDatabase.play_daily.count()).toBe(1);
    });

    it('refuses a package whose contents do not match its checksum', async () => {
        const library = { songs: [songOf('song-a', 'Alpha')], entities: [], assignments: [] };
        const payloads: Record<string, Uint8Array> = {
            [BACKUP_FILE_NAMES.library]: strToU8(JSON.stringify(library)),
        };
        const bytes = zipOf({
            [BACKUP_FILE_NAMES.manifest]: manifestOf({ checksum: 'deadbeef' }),
            [BACKUP_FILE_NAMES.library]: library,
        });
        expect(backupChecksum(payloads)).not.toBe('deadbeef');

        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.reason).toBe('checksum');
        expect(await appDatabase.local_music.count()).toBe(0);
    });

    it('still reads a package written by the older format', async () => {
        const bytes = zipOf({
            [BACKUP_FILE_NAMES.manifest]: { schemaVersion: 1, appVersion: 'old', exportedAt: 1 },
            [BACKUP_FILE_NAMES.library]: {
                songs: [songOf('song-a', 'Alpha')],
                entities: [],
                assignments: [],
            },
        });

        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.summary.songsAdded).toBe(1);
    });

    it('writes a checksum that its own archive passes', async () => {
        await appDatabase.local_music.bulkPut([songOf('song-a', 'Alpha', 'Music')]);
        await saveLocalPlaylists([playlistOf('pl-mix', 'Mix', ['song-a'])]);

        const archive = await buildBackupArchive(new Date('2026-11-24T10:00:00Z'));
        expect(archive.manifest.checksum).toMatch(/^[0-9a-f]{8}$/);
        expect(archive.counts.songs).toBe(1);

        const bytes = new Uint8Array(await archive.blob.arrayBuffer());
        await resetDatabase();
        const result = await importBackupArchive(bytes);
        expect(result.ok).toBe(true);
    });
});
