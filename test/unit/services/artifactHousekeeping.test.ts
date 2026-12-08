import { describe, expect, it, vi } from 'vitest';
import { sweepOrphanArtifacts } from '../../../src/services/artifactHousekeeping';
import type { ArtifactRepository } from '../../../src/services/repositories/artifactRepository';
import type { LocalArtifact } from '../../../src/types/localArtifact';

const artifact = (id: string, kind: LocalArtifact['kind']): LocalArtifact => ({
    id,
    kind,
    mimeType: 'image/jpeg',
    size: 1024,
    createdAt: 1,
});

const makeRepository = (rows: LocalArtifact[], orphanIds: string[]) => {
    const forget = vi.fn(async () => undefined);
    const repository: ArtifactRepository = {
        put: vi.fn(),
        get: vi.fn(),
        list: vi.fn(async () => rows),
        forget,
        findOrphans: vi.fn(async () => orphanIds),
        forgetOrphans: vi.fn(),
    };
    return { repository, forget };
};

describe('artifact housekeeping', () => {
    it('does nothing when every row is still referenced', async () => {
        const { repository, forget } = makeRepository([artifact('sha256:aa', 'cover')], []);
        const removeCovers = vi.fn(async () => undefined);

        const result = await sweepOrphanArtifacts(repository, removeCovers);

        expect(result).toEqual({ orphans: 0, removed: 0 });
        expect(removeCovers).not.toHaveBeenCalled();
        expect(forget).not.toHaveBeenCalled();
    });

    it('hands cover orphans to the cover sweep, which owns their bytes', async () => {
        const { repository, forget } = makeRepository(
            [artifact('sha256:aa', 'cover'), artifact('sha256:bb', 'cover')],
            ['sha256:aa'],
        );
        const removeCovers = vi.fn(async () => undefined);

        const result = await sweepOrphanArtifacts(repository, removeCovers);

        expect(result).toEqual({ orphans: 1, removed: 1 });
        expect(removeCovers).toHaveBeenCalledWith(['sha256:aa']);
        expect(forget).not.toHaveBeenCalled();
    });

    it('drops the rows of other kinds without asking the cover path', async () => {
        const { repository, forget } = makeRepository(
            [artifact('sha256:cc', 'lyrics'), artifact('sha256:dd', 'stems')],
            ['sha256:cc', 'sha256:dd'],
        );
        const removeCovers = vi.fn(async () => undefined);

        const result = await sweepOrphanArtifacts(repository, removeCovers);

        expect(result).toEqual({ orphans: 2, removed: 2 });
        expect(removeCovers).not.toHaveBeenCalled();
        expect(forget).toHaveBeenCalledWith('sha256:cc');
        expect(forget).toHaveBeenCalledWith('sha256:dd');
    });

    it('keeps the two paths apart when both kinds are orphaned', async () => {
        const { repository, forget } = makeRepository(
            [artifact('sha256:aa', 'cover'), artifact('sha256:cc', 'lyrics')],
            ['sha256:aa', 'sha256:cc'],
        );
        const removeCovers = vi.fn(async () => undefined);

        const result = await sweepOrphanArtifacts(repository, removeCovers);

        expect(result).toEqual({ orphans: 2, removed: 2 });
        expect(removeCovers).toHaveBeenCalledWith(['sha256:aa']);
        expect(forget).toHaveBeenCalledWith('sha256:cc');
    });
});
