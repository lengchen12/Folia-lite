import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalPlaylist, LocalPlaylistUnresolvedEntry, LocalSong } from '@/types';
import type * as localPlaylistServiceModule from '@/services/localPlaylistService';

// test/unit/services/localPlaylistService.test.ts
// The playlist service reads and writes its own table now, so these tests give it a table: an
// in-memory stand-in for the two tables it touches (`local_playlists`, `api_cache`) plus a
// transaction that rolls the maps back when the work throws, which is what "the write failed and
// nothing changed" has to mean here.

const fakes = vi.hoisted(() => {
    type Row = { id: string } & Record<string, unknown>;
    const makeTable = () => {
        const rows = new Map<string, Row>();
        const state = { failWrites: false, failure: new Error('write failed') };
        const guard = () => { if (state.failWrites) throw state.failure; };
        return {
            rows,
            state,
            count: async () => rows.size,
            toArray: async () => Array.from(rows.values()).map(row => ({ ...row })),
            get: async (key: string) => rows.get(key),
            put: async (row: Row) => { guard(); rows.set(row.id, { ...row }); },
            bulkPut: async (items: Row[]) => { guard(); items.forEach(item => rows.set(item.id, { ...item })); },
            clear: async () => { guard(); rows.clear(); },
            delete: async (key: string) => { guard(); rows.delete(key); },
        };
    };

    const localPlaylists = makeTable();
    const apiCache = makeTable();

    const transaction = async (...args: unknown[]) => {
        const work = args[args.length - 1] as () => Promise<unknown>;
        const playlistsBefore = new Map(localPlaylists.rows);
        const cacheBefore = new Map(apiCache.rows);
        try {
            return await work();
        } catch (error) {
            localPlaylists.rows.clear();
            playlistsBefore.forEach((row, key) => localPlaylists.rows.set(key, row));
            apiCache.rows.clear();
            cacheBefore.forEach((row, key) => apiCache.rows.set(key, row));
            throw error;
        }
    };

    return { localPlaylists, apiCache, transaction };
});

vi.mock('@/services/appDatabase', () => ({
    appDatabase: {
        local_playlists: fakes.localPlaylists,
        api_cache: fakes.apiCache,
        transaction: fakes.transaction,
    },
}));

const dbMocks = vi.hoisted(() => ({
    getFromCache: vi.fn(),
    getLocalSongs: vi.fn(),
}));

vi.mock('@/services/db', () => ({
    getFromCache: dbMocks.getFromCache,
    getLocalSongs: dbMocks.getLocalSongs,
    // The service reads the library through `readLocalLibrary` so it can tell "no songs" from
    // "the read failed"; the fake keeps answering from the same `getLocalSongs` mock.
    readLocalLibrary: async () => ({ songs: await dbMocks.getLocalSongs(), ok: true }),
}));

const createSong = (patch: Partial<LocalSong> & Pick<LocalSong, 'id' | 'filePath' | 'folderName'>): LocalSong => {
    const { id, filePath, folderName, ...songPatch } = patch;
    return {
        id,
        fileName: songPatch.fileName || filePath.split('/').pop() || 'song.mp3',
        filePath,
        title: songPatch.title || (songPatch.fileName || filePath.split('/').pop() || 'song.mp3').replace(/\.[^.]+$/, ''),
        titleOrigin: songPatch.titleOrigin || 'import',
        importedMetadata: songPatch.importedMetadata || {
            title: songPatch.title || (songPatch.fileName || filePath.split('/').pop() || 'song.mp3').replace(/\.[^.]+$/, ''),
            titleSource: 'filename',
            artistNames: [],
        },
        duration: songPatch.duration ?? 0,
        fileSize: songPatch.fileSize ?? 1234,
        fileLastModified: songPatch.fileLastModified ?? 1000,
        mimeType: songPatch.mimeType || 'audio/mpeg',
        addedAt: songPatch.addedAt ?? 100,
        folderName,
        ...songPatch,
    };
};

const cachedPlaylist = (patch: Partial<LocalPlaylist> & Pick<LocalPlaylist, 'id'>): Record<string, unknown> => ({
    id: patch.id,
    name: patch.name ?? patch.id,
    songIds: patch.songIds ?? [],
    createdAt: patch.createdAt ?? 1,
    updatedAt: patch.updatedAt ?? 1,
    ...(patch.isFavorite ? { isFavorite: true } : {}),
});

// The service memoises its migration, and that memo is the point of one of these tests, so each
// case loads a fresh copy of the module.
let service: typeof localPlaylistServiceModule;

beforeEach(async () => {
    vi.resetModules();
    fakes.localPlaylists.rows.clear();
    fakes.apiCache.rows.clear();
    fakes.localPlaylists.state.failWrites = false;
    fakes.apiCache.state.failWrites = false;
    dbMocks.getFromCache.mockReset();
    dbMocks.getLocalSongs.mockReset();
    dbMocks.getLocalSongs.mockResolvedValue([]);
    dbMocks.getFromCache.mockResolvedValue(null);
    service = await import('@/services/localPlaylistService');
});

describe('localPlaylistService storage', () => {
    it('moves the legacy cache into the table and then drops the cache key', async () => {
        dbMocks.getFromCache.mockResolvedValue([
            cachedPlaylist({ id: 'favorite', name: 'Liked Songs', songIds: ['s1'], isFavorite: true }),
            cachedPlaylist({ id: 'mix', name: 'Mix', songIds: ['s2'] }),
        ]);

        const playlists = await service.getLocalPlaylists();

        expect(dbMocks.getFromCache).toHaveBeenCalledWith('local_playlists');
        expect(playlists.map(playlist => [playlist.id, playlist.kind])).toEqual([
            ['favorite', 'favorite'],
            ['mix', 'manual'],
        ]);
        expect(Array.from(fakes.localPlaylists.rows.values()).map(row => [row.id, row.kind])).toEqual([
            ['favorite', 'favorite'],
            ['mix', 'manual'],
        ]);
        // Rows on disk say `kind`; `isFavorite` is only filled in on the way out.
        expect(fakes.localPlaylists.rows.get('favorite')).not.toHaveProperty('isFavorite');
        expect(fakes.apiCache.rows.has('local_playlists')).toBe(false);
    });

    it('leaves the cache alone when the table already holds playlists', async () => {
        fakes.localPlaylists.rows.set('existing', { id: 'existing', name: 'Existing', songIds: [], createdAt: 1, updatedAt: 1, kind: 'manual' });
        dbMocks.getFromCache.mockResolvedValue([cachedPlaylist({ id: 'stale', name: 'Stale' })]);

        const playlists = await service.getLocalPlaylists();

        // The rows on disk win; the liked-songs row is still seeded because a library without it
        // has nowhere to put a favorite, and that seed happens after the read.
        expect(playlists.map(playlist => playlist.id)).toContain('existing');
        expect(playlists.filter(playlist => playlist.kind === 'favorite')).toHaveLength(1);
        // Nothing was consulted: the table already had rows, so the stale cache is simply ignored.
        expect(dbMocks.getFromCache).not.toHaveBeenCalled();
        expect(fakes.localPlaylists.rows.has('stale')).toBe(false);
    });

    it('seeds the liked-songs row as a favorite row', async () => {
        const playlists = await service.getLocalPlaylists();

        expect(playlists).toHaveLength(1);
        expect(playlists[0]).toMatchObject({ kind: 'favorite', isFavorite: true });
        expect(fakes.localPlaylists.rows.get(playlists[0].id)).toMatchObject({ kind: 'favorite' });
    });

    it('treats a non-array cache value as nothing to migrate', async () => {
        dbMocks.getFromCache.mockResolvedValue({ not: 'an array' });

        const playlists = await service.getLocalPlaylists();

        expect(playlists).toHaveLength(1);
        expect(playlists[0].kind).toBe('favorite');
    });

    it('reports a failed migration, writes nothing, and retries on the next read', async () => {
        dbMocks.getFromCache.mockResolvedValue([cachedPlaylist({ id: 'mix', songIds: [] })]);
        fakes.localPlaylists.state.failure = new Error('disk full');
        fakes.localPlaylists.state.failWrites = true;

        await expect(service.getLocalPlaylists()).rejects.toMatchObject({
            name: 'PlaylistStorageError',
            operation: 'migrate',
        });
        expect(fakes.localPlaylists.rows.size).toBe(0);

        // The cache key was never consumed, so the next read migrates the same playlists.
        fakes.localPlaylists.state.failWrites = false;
        const playlists = await service.getLocalPlaylists();
        expect(playlists.map(playlist => playlist.id)).toContain('mix');
        expect(fakes.localPlaylists.rows.get('mix')).toMatchObject({ kind: 'manual' });
    });

    it('reports a failed write and leaves the previous rows in place', async () => {
        fakes.localPlaylists.rows.set('favorite', { id: 'favorite', name: 'Liked Songs', songIds: [], createdAt: 1, updatedAt: 1, kind: 'favorite' });
        const before = Array.from(fakes.localPlaylists.rows.values());
        fakes.localPlaylists.state.failure = new Error('quota');
        fakes.localPlaylists.state.failWrites = true;

        await expect(service.createLocalPlaylist('Road Trip')).rejects.toMatchObject({
            name: 'PlaylistStorageError',
            operation: 'save',
        });

        expect(Array.from(fakes.localPlaylists.rows.values())).toEqual(before);
    });
});

describe('localPlaylistService repair', () => {
    it('keeps same child folder and file names from different roots distinct', async () => {
        const alphaSong = createSong({ id: 'alpha', filePath: 'RootA/Disc 1/Track 01.mp3', folderName: 'RootA/Disc 1' });
        const betaSong = createSong({ id: 'beta', filePath: 'RootB/Disc 1/Track 01.mp3', folderName: 'RootB/Disc 1' });
        dbMocks.getFromCache.mockResolvedValue([cachedPlaylist({ id: 'playlist', name: 'Both roots', songIds: ['alpha', 'beta'] })]);
        dbMocks.getLocalSongs.mockResolvedValue([alphaSong, betaSong]);

        const result = await service.getLocalPlaylists();

        expect(result.find(playlist => playlist.id === 'playlist')?.songIds).toEqual(['alpha', 'beta']);
        const stored = fakes.localPlaylists.rows.get('playlist');
        expect(stored).toMatchObject({ songIds: ['alpha', 'beta'] });
    });

    it('repairs repeated imports from the same root family to the canonical song id', async () => {
        const originalSong = createSong({ id: 'original', filePath: 'Library/Disc 1/Track 01.mp3', folderName: 'Library/Disc 1', addedAt: 100 });
        const duplicatedSong = createSong({ id: 'duplicate', filePath: 'Library (2)/Disc 1/Track 01.mp3', folderName: 'Library (2)/Disc 1', addedAt: 200 });
        dbMocks.getFromCache.mockResolvedValue([
            cachedPlaylist({ id: 'playlist', name: 'Repeated imports', songIds: ['duplicate', 'original', 'duplicate'] }),
        ]);
        dbMocks.getLocalSongs.mockResolvedValue([originalSong, duplicatedSong]);

        const result = await service.getLocalPlaylists();

        expect(result.find(playlist => playlist.id === 'playlist')?.songIds).toEqual(['original']);
        expect(fakes.localPlaylists.rows.get('playlist')).toMatchObject({ songIds: ['original'] });
    });

    it('favorites and unfavorites a repeated import through the canonical song id', async () => {
        const originalSong = createSong({ id: 'original', filePath: 'Library/Disc 1/Track 01.mp3', folderName: 'Library/Disc 1', addedAt: 100 });
        const duplicatedSong = createSong({ id: 'duplicate', filePath: 'Library (2)/Disc 1/Track 01.mp3', folderName: 'Library (2)/Disc 1', addedAt: 200 });
        dbMocks.getFromCache.mockResolvedValue([cachedPlaylist({ id: 'favorite', name: 'Liked Songs', isFavorite: true })]);
        dbMocks.getLocalSongs.mockResolvedValue([originalSong, duplicatedSong]);

        await service.setLocalSongFavorite(duplicatedSong, true);
        const afterFavorite = await service.getLocalPlaylists();
        expect(afterFavorite.find(playlist => playlist.kind === 'favorite')?.songIds).toEqual(['original']);

        await service.setLocalSongFavorite(duplicatedSong, false);
        const afterUnfavorite = await service.getLocalPlaylists();
        expect(afterUnfavorite.find(playlist => playlist.kind === 'favorite')?.songIds).toEqual([]);
    });

    it('indexes only the repeated imports that resolve to another song id', () => {
        const originalSong = createSong({ id: 'original', filePath: 'Library/Disc 1/Track 01.mp3', folderName: 'Library/Disc 1', addedAt: 100 });
        const duplicatedSong = createSong({ id: 'duplicate', filePath: 'Library (2)/Disc 1/Track 01.mp3', folderName: 'Library (2)/Disc 1', addedAt: 200 });
        const soleSong = createSong({ id: 'sole', filePath: 'Other/Track 09.mp3', folderName: 'Other' });

        const index = service.buildCanonicalLocalSongIdIndex([originalSong, duplicatedSong, soleSong]);

        expect(index.get('duplicate')).toBe('original');
        expect(index.has('original')).toBe(false);
        expect(index.has('sole')).toBe(false);
    });
});

describe('localPlaylistService unresolved rows (M3-09)', () => {
    const unresolvedEntry = (patch: Partial<LocalPlaylistUnresolvedEntry> = {}) => ({
        path: 'D:/Music/Missing.flac',
        durationSec: 245,
        artist: 'Artist',
        title: 'Title',
        addedAt: 5,
        ...patch,
    });

    it('keeps unresolved rows through a read and a write', async () => {
        await service.saveLocalPlaylists([
            {
                ...cachedPlaylist({ id: 'mix', name: 'Mix' }),
                unresolved: [unresolvedEntry()],
            } as unknown as LocalPlaylist,
        ]);

        const playlists = await service.getLocalPlaylists();
        const mix = playlists.find(playlist => playlist.id === 'mix');
        expect(mix?.unresolved).toEqual([unresolvedEntry()]);
        expect(mix?.songIds).toEqual([]);
        expect(fakes.localPlaylists.rows.get('mix')).toMatchObject({ unresolved: [unresolvedEntry()] });
    });

    it('drops invalid unresolved rows instead of failing the playlist', async () => {
        fakes.localPlaylists.rows.set('mix', {
            id: 'mix',
            name: 'Mix',
            songIds: [],
            createdAt: 1,
            updatedAt: 1,
            kind: 'manual',
            unresolved: [
                { path: '   ' },
                { path: '  Keep.flac  ', durationSec: -3, artist: '', title: '', addedAt: 'nope' },
                'not an object',
            ],
        });

        const mix = (await service.getLocalPlaylists()).find(playlist => playlist.id === 'mix');

        expect(mix?.unresolved).toHaveLength(1);
        expect(mix?.unresolved?.[0]).toMatchObject({
            path: 'Keep.flac',
            durationSec: null,
            artist: null,
            title: null,
        });
        expect(typeof mix?.unresolved?.[0].addedAt).toBe('number');
    });

    it('never keeps unresolved rows on the favorite playlist', async () => {
        fakes.localPlaylists.rows.set('favorite', {
            id: 'favorite',
            name: 'Liked Songs',
            songIds: [],
            createdAt: 1,
            updatedAt: 1,
            kind: 'favorite',
            unresolved: [unresolvedEntry()],
        });

        const favorite = (await service.getLocalPlaylists()).find(playlist => playlist.kind === 'favorite');

        expect(favorite?.unresolved ?? []).toEqual([]);
    });

    it('repairs duplicate song ids without touching unresolved rows', async () => {
        const originalSong = createSong({ id: 'original', filePath: 'Library/Disc 1/Track 01.mp3', folderName: 'Library/Disc 1', addedAt: 100 });
        const duplicatedSong = createSong({ id: 'duplicate', filePath: 'Library (2)/Disc 1/Track 01.mp3', folderName: 'Library (2)/Disc 1', addedAt: 200 });
        dbMocks.getLocalSongs.mockResolvedValue([originalSong, duplicatedSong]);
        fakes.localPlaylists.rows.set('mix', {
            id: 'mix',
            name: 'Mix',
            songIds: ['duplicate', 'original', 'duplicate'],
            createdAt: 1,
            updatedAt: 1,
            kind: 'manual',
            unresolved: [unresolvedEntry({ path: 'gone.mp3' })],
        });

        const mix = (await service.getLocalPlaylists()).find(playlist => playlist.id === 'mix');

        expect(mix?.songIds).toEqual(['original']);
        expect(mix?.unresolved?.map(entry => entry.path)).toEqual(['gone.mp3']);
        expect(fakes.localPlaylists.rows.get('mix')).toMatchObject({
            songIds: ['original'],
            unresolved: [expect.objectContaining({ path: 'gone.mp3' })],
        });
    });

    it('writes unresolved rows on a new playlist but keeps them out of songIds', async () => {
        const playlist = await service.createLocalPlaylist(
            'From file',
            [],
            [unresolvedEntry({ path: 'nope.mp3', candidates: ['song-1'] })]
        );

        expect(playlist.songIds).toEqual([]);
        expect(playlist.unresolved?.[0].path).toBe('nope.mp3');
        expect(fakes.localPlaylists.rows.get(playlist.id)).toMatchObject({
            unresolved: [expect.objectContaining({ path: 'nope.mp3', candidates: ['song-1'] })],
        });
    });

    it('removes a single unresolved row by path', async () => {
        const playlist = await service.createLocalPlaylist('From file', [], [
            unresolvedEntry({ path: 'a.mp3' }),
            unresolvedEntry({ path: 'b.mp3' }),
        ]);

        const updated = await service.removeUnresolvedPlaylistEntry(playlist.id, 'a.mp3');

        expect(updated?.unresolved?.map(entry => entry.path)).toEqual(['b.mp3']);
        expect((await service.getLocalPlaylists()).find(item => item.id === playlist.id)?.unresolved)
            .toHaveLength(1);
    });

    it('accepts a candidate and moves the row into songIds', async () => {
        dbMocks.getLocalSongs.mockResolvedValue([
            createSong({ id: 'song-1', filePath: 'A/song-1.mp3', folderName: 'A' }),
        ]);
        const playlist = await service.createLocalPlaylist('From file', [], [
            unresolvedEntry({ path: 'a.mp3' }),
            unresolvedEntry({ path: 'b.mp3' }),
        ]);

        const updated = await service.acceptUnresolvedPlaylistEntry(playlist.id, 'a.mp3', 'song-1');

        expect(updated?.songIds).toEqual(['song-1']);
        expect(updated?.unresolved?.map(entry => entry.path)).toEqual(['b.mp3']);

        // Accepting the same row again does nothing (no duplicate songs).
        const again = await service.acceptUnresolvedPlaylistEntry(playlist.id, 'a.mp3', 'song-1');
        expect(again?.songIds).toEqual(['song-1']);
    });

    it('deletes the unresolved rows together with the playlist', async () => {
        const playlist = await service.createLocalPlaylist('From file', [], [
            unresolvedEntry({ path: 'a.mp3' }),
        ]);

        await service.deleteLocalPlaylist(playlist.id);

        expect(fakes.localPlaylists.rows.has(playlist.id)).toBe(false);
        expect((await service.getLocalPlaylists()).some(item => item.id === playlist.id)).toBe(false);
    });
});
