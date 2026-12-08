import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '../../../src/services/appDatabase';
import { createArtifactRepository, type ArtifactRepository } from '../../../src/services/repositories/artifactRepository';
import type { LocalSong } from '../../../src/types';

const song = (id: string, extra: Partial<LocalSong> = {}): LocalSong => ({
    id,
    title: id,
    artist: 'Artist',
    album: 'Album',
    durationMs: 1000,
    filePath: `music/${id}.flac`,
    ...extra,
} as LocalSong);

describe('the artifact table', () => {
    let database: AppDatabase;
    let artifacts: ArtifactRepository;

    beforeEach(async () => {
        database = new AppDatabase(`ArtifactTest-${Math.random().toString(36).slice(2)}`);
        await database.open();
        await database.local_artifacts.clear();
        await database.local_music.clear();
        artifacts = createArtifactRepository(database);
    });

    it('keeps one row per content address, whatever kind it is', async () => {
        await artifacts.put({ id: 'sha256:aa', kind: 'cover', mimeType: 'image/jpeg', size: 10 });
        await artifacts.put({ id: 'sha256:aa', kind: 'cover', mimeType: 'image/jpeg', size: 11 });
        await artifacts.put({ id: 'sha256:bb', kind: 'lyrics', mimeType: 'application/ttml+xml', size: 20 });

        const rows = await artifacts.list();
        expect(rows).toHaveLength(2);
        expect((await artifacts.get('sha256:aa'))?.size).toBe(11);
        expect(rows.map(row => row.kind).sort()).toEqual(['cover', 'lyrics']);
    });

    it('filters by kind', async () => {
        await artifacts.put({ id: 'sha256:cc', kind: 'stems', mimeType: 'application/zip', size: 10 });
        await artifacts.put({ id: 'sha256:dd', kind: 'cover', mimeType: 'image/png', size: 10 });

        expect((await artifacts.list('stems')).map(row => row.id)).toEqual(['sha256:cc']);
    });

    it('counts an artifact as referenced through any of the three song fields', async () => {
        await artifacts.put({ id: 'sha256:cover', kind: 'cover', mimeType: 'image/jpeg', size: 1 });
        await artifacts.put({ id: 'sha256:lyrics', kind: 'lyrics', mimeType: 'text/plain', size: 1 });
        await artifacts.put({ id: 'sha256:stems', kind: 'stems', mimeType: 'application/zip', size: 1 });
        await artifacts.put({ id: 'sha256:nobody', kind: 'cover', mimeType: 'image/jpeg', size: 1 });
        await database.local_music.put(song('a', {
            localCoverAssetId: 'sha256:cover',
            localLyricsAssetId: 'sha256:lyrics',
            localStemsAssetId: 'sha256:stems',
        }));

        expect(await artifacts.findOrphans()).toEqual(['sha256:nobody']);
    });

    it('keeps an artifact two songs share until the last one lets go', async () => {
        await artifacts.put({ id: 'sha256:shared', kind: 'cover', mimeType: 'image/jpeg', size: 1 });
        await database.local_music.bulkPut([
            song('a', { localCoverAssetId: 'sha256:shared' }),
            song('b', { localCoverAssetId: 'sha256:shared' }),
        ]);

        expect(await artifacts.findOrphans()).toEqual([]);

        await database.local_music.delete('a');
        expect(await artifacts.findOrphans()).toEqual([]);

        await database.local_music.delete('b');
        expect(await artifacts.findOrphans()).toEqual(['sha256:shared']);
    });

    it('drops orphan rows and reports which bytes to delete', async () => {
        await artifacts.put({ id: 'sha256:gone', kind: 'stems', mimeType: 'application/zip', size: 1 });
        await artifacts.put({ id: 'sha256:kept', kind: 'cover', mimeType: 'image/png', size: 1 });
        await database.local_music.put(song('a', { localCoverAssetId: 'sha256:kept' }));

        expect(await artifacts.forgetOrphans()).toEqual(['sha256:gone']);
        expect(await artifacts.list()).toHaveLength(1);
    });

    it('forgets a single artifact when the listener clears it', async () => {
        await artifacts.put({ id: 'sha256:stems', kind: 'stems', mimeType: 'application/zip', size: 1 });
        await artifacts.forget('sha256:stems');
        expect(await artifacts.get('sha256:stems')).toBeUndefined();
    });
});
