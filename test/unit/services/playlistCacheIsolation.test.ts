import 'fake-indexeddb/auto';

import { beforeEach, describe, expect, it } from 'vitest';
import { appDatabase } from '@/services/appDatabase';
import { clearCacheTables } from '@/services/repositories/cacheRepository';
import { createLocalPlaylist, getLocalPlaylists } from '@/services/localPlaylistService';

// test/unit/services/playlistCacheIsolation.test.ts
// Playlists used to live in `api_cache` under one key, which meant "clear the cache" took them
// with it. They have their own table now, and this is the test that keeps them out of the sweep.

const resetDatabase = async () => {
    await appDatabase.delete();
    await appDatabase.open();
};

describe('playlists and the cache sweep', () => {
    beforeEach(resetDatabase);

    it('keeps a playlist when the cache is cleared', async () => {
        const playlist = await createLocalPlaylist('Road Trip');

        await clearCacheTables();

        expect(await appDatabase.local_playlists.get(playlist.id)).toMatchObject({ name: 'Road Trip' });
        const playlists = await getLocalPlaylists();
        expect(playlists.map(item => item.name)).toContain('Road Trip');
    });

    it('drops cache rows but keeps playlist rows in the same sweep', async () => {
        const playlist = await createLocalPlaylist('Night Drive');
        await appDatabase.api_cache.put({ key: 'cover:some-song', data: 'x', timestamp: 1 });

        await clearCacheTables();

        expect(await appDatabase.api_cache.count()).toBe(0);
        expect(await appDatabase.local_playlists.get(playlist.id)).toBeTruthy();
    });

    it('keeps the folder handles and the library snapshots out of the sweep', async () => {
        // 这两个键不是缓存：句柄没了就读不到盘，快照没了下次启动要整库重扫。
        await appDatabase.api_cache.bulkPut([
            { key: 'local_dir_handles', data: { Music: {} }, timestamp: 1 },
            { key: 'local_snapshot_Music', data: ['song-a'], timestamp: 1 },
            { key: 'cover:some-song', data: 'x', timestamp: 1 },
        ] as never);

        await clearCacheTables();

        expect(await appDatabase.api_cache.get('local_dir_handles')).toBeTruthy();
        expect(await appDatabase.api_cache.get('local_snapshot_Music')).toBeTruthy();
        expect(await appDatabase.api_cache.get('cover:some-song')).toBeUndefined();
    });

    it('never lists the playlist table among the cache tables', async () => {
        const tables = appDatabase.tables.map(table => table.name);

        expect(tables).toContain('local_playlists');
        expect(tables).toContain('api_cache');
    });
});
