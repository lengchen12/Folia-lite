import { appDatabase } from '../appDatabase';
import { getActiveEntities } from '../../utils/localLibraryIndex';
import type { LocalLibraryEntity } from '../../types/localLibrary';
import type { LocalSong } from '../../types';
import type { ArtistPhoto, ArtistProfile } from '../../types/artistInfo';

// src/services/metadata/artistWorkspace.ts
// 元数据工作台「歌手」分区的数据：每位歌手一首歌数、专辑数、照片数、有没有简介。
// 这里只做「读 + 排序 + 筛」，写路径在 services/artistInfo.ts，组件只管画。

export interface ArtistWorkspaceRow {
    entityId: string;
    name: string;
    songCount: number;
    albumCount: number;
    photoCount: number;
    bioExcerpt: string | null;
    bioUpdatedAt: number | null;
}

export interface ArtistWorkspaceData {
    rows: ArtistWorkspaceRow[];
}

export type ArtistWorkspaceFilter = 'all' | 'without-bio' | 'without-photo';

export const ARTIST_WORKSPACE_FILTERS: readonly ArtistWorkspaceFilter[] = ['all', 'without-bio', 'without-photo'];

/** 纯函数：实体 + 归属 + 照片 + 简介 → 一行一位歌手。导出来是给单测直接造数据用的。 */
export const buildArtistWorkspaceRows = (
    entities: readonly LocalLibraryEntity[],
    assignments: readonly { songId: string; artistEntityIds: readonly string[]; albumEntityId?: string }[],
    photos: readonly ArtistPhoto[],
    profiles: readonly ArtistProfile[],
): ArtistWorkspaceRow[] => {
    const songsByEntity = new Map<string, number>();
    const albumsByEntity = new Map<string, Set<string>>();
    for (const assignment of assignments) {
        for (const entityId of new Set(assignment.artistEntityIds)) {
            songsByEntity.set(entityId, (songsByEntity.get(entityId) ?? 0) + 1);
            // 一张专辑里可能有多首这个人的歌，所以按 albumEntityId 去重，而不是数行。
            if (assignment.albumEntityId) {
                const albums = albumsByEntity.get(entityId) ?? new Set<string>();
                albums.add(assignment.albumEntityId);
                albumsByEntity.set(entityId, albums);
            }
        }
    }
    const photosByEntity = new Map<string, number>();
    for (const photo of photos) photosByEntity.set(photo.entityId, (photosByEntity.get(photo.entityId) ?? 0) + 1);
    const profileByEntity = new Map(profiles.map(profile => [profile.id, profile]));

    return getActiveEntities([...entities], 'artist')
        .map((entity) => {
            const profile = profileByEntity.get(entity.id);
            const bio = profile?.bio.trim() ?? '';
            return {
                entityId: entity.id,
                name: entity.displayName,
                songCount: songsByEntity.get(entity.id) ?? 0,
                albumCount: albumsByEntity.get(entity.id)?.size ?? 0,
                photoCount: photosByEntity.get(entity.id) ?? 0,
                bioExcerpt: bio ? bio.replace(/\s+/g, ' ').slice(0, 80) : null,
                bioUpdatedAt: profile?.updatedAt ?? null,
            };
        })
        // 一首歌都没有的歌手不进清单：改过标签再扫一遍之后，旧的名字（「A & B」、
        // 拼错的、被拆开的）会剩下空壳实体，留在这里就是一行「0 首」的死条目。
        .filter(row => row.songCount > 0)
        .sort((left, right) => right.songCount - left.songCount || left.name.localeCompare(right.name));
};

/** 纯筛选：搜索命中名字或简介，再加上「缺简介 / 缺照片」两个快捷筛。 */
export const filterArtistWorkspaceRows = (
    rows: readonly ArtistWorkspaceRow[],
    { query, filter }: { query: string; filter: ArtistWorkspaceFilter },
): ArtistWorkspaceRow[] => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
        if (filter === 'without-bio' && row.bioExcerpt) return false;
        if (filter === 'without-photo' && row.photoCount > 0) return false;
        if (!needle) return true;
        return row.name.toLowerCase().includes(needle)
            || (row.bioExcerpt ?? '').toLowerCase().includes(needle);
    });
};

export const loadArtistWorkspace = async (): Promise<ArtistWorkspaceData> => {
    const [entities, assignments, photos, profiles] = await Promise.all([
        appDatabase.local_library_entities.toArray(),
        appDatabase.local_library_assignments.toArray(),
        appDatabase.artist_photos.toArray(),
        appDatabase.artist_profiles.toArray(),
    ]);
    const rows = buildArtistWorkspaceRows(entities, assignments, photos, profiles);
    return { rows };
};

/**
 * 一位歌手名下的歌（拆分时要勾选的那批）。只在用户真的展开「拆分」时读一次：
 * 归属表按 artistEntityIds 取行，再按 id 从曲库把整首取回来——过滤要用标题与文件名。
 */
export const loadArtistMemberSongs = async (entityId: string): Promise<LocalSong[]> => {
    const assignments = await appDatabase.local_library_assignments.toArray();
    const songIds = Array.from(new Set(
        assignments
            .filter(assignment => assignment.artistEntityIds.includes(entityId))
            .map(assignment => assignment.songId),
    ));
    if (songIds.length === 0) return [];
    const songs = await appDatabase.local_music.bulkGet(songIds);
    return songs.filter((song): song is LocalSong => Boolean(song));
};
