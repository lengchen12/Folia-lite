import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppDatabase } from '../../../src/services/appDatabase';
import { createArtifactRepository } from '../../../src/services/repositories/artifactRepository';
import { sweepOrphanArtifacts } from '../../../src/services/artifactHousekeeping';
import type { LocalSong } from '../../../src/types';

const song = (id: string, coverId?: string): LocalSong => ({
    id,
    title: id,
    artist: 'Artist',
    album: 'Album',
    durationMs: 1000,
    filePath: `music/${id}.flac`,
    ...(coverId ? { localCoverAssetId: coverId } : {}),
} as unknown as LocalSong);

describe('the startup sweep', () => {
    let database: AppDatabase;

    beforeEach(async () => {
        database = new AppDatabase(`ArtifactSweep-${Math.random().toString(36).slice(2)}`);
        await database.open();
        await database.local_artifacts.clear();
        await database.local_music.clear();
    });

    it('removes 200 orphan covers and keeps the ones a song still points at', async () => {
        const artifacts = createArtifactRepository(database);

        // 200 张没人引用的封面 —— 删歌、删目录、重扫换封面之后留下的那种。
        for (let index = 0; index < 200; index += 1) {
            await artifacts.put({
                id: `sha256:orphan${String(index).padStart(3, '0')}`,
                kind: 'cover',
                mimeType: 'image/jpeg',
                size: 4096,
            });
        }
        // 两张还在用的：一首歌的封面，和一张被另一首歌共用的封面。
        await artifacts.put({ id: 'sha256:used1', kind: 'cover', mimeType: 'image/jpeg', size: 4096 });
        await artifacts.put({ id: 'sha256:used2', kind: 'cover', mimeType: 'image/jpeg', size: 4096 });
        await database.local_music.bulkPut([
            song('a', 'sha256:used1'),
            song('b', 'sha256:used2'),
            song('c', 'sha256:used2'),
        ]);

        expect(await artifacts.list()).toHaveLength(202);
        expect(await artifacts.findOrphans()).toHaveLength(200);

        const removeCovers = vi.fn(async (ids: Iterable<string>) => {
            for (const id of ids) await artifacts.forget(id);
        });
        const result = await sweepOrphanArtifacts(artifacts, removeCovers);

        expect(result).toEqual({ orphans: 200, removed: 200 });
        expect(removeCovers).toHaveBeenCalledTimes(1);
        const remaining = (await artifacts.list()).map(row => row.id).sort();
        expect(remaining).toEqual(['sha256:used1', 'sha256:used2']);
    });

    it('leaves the table alone when every row is referenced', async () => {
        const artifacts = createArtifactRepository(database);
        await artifacts.put({ id: 'sha256:used1', kind: 'cover', mimeType: 'image/jpeg', size: 4096 });
        await database.local_music.put(song('a', 'sha256:used1'));

        const removeCovers = vi.fn(async () => undefined);
        const result = await sweepOrphanArtifacts(artifacts, removeCovers);

        expect(result).toEqual({ orphans: 0, removed: 0 });
        expect(removeCovers).not.toHaveBeenCalled();
        expect(await artifacts.list()).toHaveLength(1);
    });
});
