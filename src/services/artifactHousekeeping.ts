import { artifactRepository, type ArtifactRepository } from './repositories/artifactRepository';
import { deleteUnreferencedLocalCoverAssets } from './localCoverAssetService';
import type { LocalSong } from '../types';

export interface ArtifactSweepResult {
    /** Rows no song points at, before anything was touched. */
    orphans: number;
    /** Rows that are gone after the sweep. */
    removed: number;
}

/**
 * 一次回收：找出没有任何歌曲引用的 artifact 行，把行和它占的字节一起删掉。
 *
 * 行与字节是分开的（`local_artifacts` 里是元数据，`local-cover-assets/` 里是内容寻址的文件），
 * 所以两边都要走一遍。封面走已有的 `deleteUnreferencedLocalCoverAssets`——它自己会再按
 * `local_music.localCoverAssetId` 数一遍引用，正好挡住「刚好又被引用了」的竞态。
 *
 * 判据是「遍历歌曲」而不是引用计数：重扫会重建歌曲行，计数器留着迟早会歪。
 */
export const sweepOrphanArtifacts = async (
    repository: ArtifactRepository = artifactRepository,
    removeCovers: (ids: Iterable<string>) => Promise<void> = deleteUnreferencedLocalCoverAssets,
    /** 已经读在手里的曲库摘要行；不给就由仓库自己分批扫 `local_music`。 */
    songs?: readonly LocalSong[],
): Promise<ArtifactSweepResult> => {
    const orphans = await repository.findOrphans(songs);
    if (orphans.length === 0) return { orphans: 0, removed: 0 };

    const orphanSet = new Set(orphans);
    const rows = await repository.list();
    const coverIds = rows
        .filter(row => row.kind === 'cover' && orphanSet.has(row.id))
        .map(row => row.id);
    const otherIds = rows
        .filter(row => row.kind !== 'cover' && orphanSet.has(row.id))
        .map(row => row.id);

    if (coverIds.length > 0) await removeCovers(coverIds);
    for (const id of otherIds) await repository.forget(id);

    return { orphans: orphans.length, removed: coverIds.length + otherIds.length };
};
