import type { Album, Artist, SongResult } from '../../../types';

// src/library/core/shared/trackLinks.ts
// 曲目上的歌手 / 专辑链接（P4.3 从 suites/grid/shared/gridTrackNavigation 挪进 core：网格的卡片与 TUI 的行认同一套规则）。
// Resolves clickable collection identities without confusing display-only metadata IDs with source IDs.
// 离线版只剩本机文件：每条曲目都按本地曲库的实体引用（entityId / id）解析，没有平台侧的目录引用。

type TrackLinkArtist = {
    id?: number | string;
    entityId?: string;
};

export const resolveTrackArtistTargetId = (
    _track: SongResult | undefined,
    artist: TrackLinkArtist,
): number | string | undefined => artist.entityId || artist.id;

export const resolveTrackAlbumTargetId = (
    track: SongResult | undefined,
): number | string | undefined => track?.album?.entityId || track?.album?.id;

/** 曲目上的一个歌手：targetId 有值时可以打开（交给宿主的 onOpenArtist）。 */
export type TrackArtistLink = { artist: Artist; targetId: number | string | undefined };

/** 曲目上每个歌手能不能打开、打开时用哪个 id（与网格卡片上可点的歌手名同一条规则）。 */
export const resolveTrackArtistLinks = (track: SongResult): TrackArtistLink[] => (
    (track.artists ?? []).map(artist => {
        const targetId = resolveTrackArtistTargetId(track, artist);
        const openable = targetId !== undefined && targetId !== '';
        return { artist, targetId: openable ? targetId : undefined };
    })
);

/** 曲目的专辑能不能打开；能的话给出专辑与打开时用的 id（与网格卡片上可点的专辑名同一条规则）。 */
export const resolveTrackAlbumLink = (
    track: SongResult,
): { album: Album; targetId: number | string } | null => {
    const album = track.album;
    const targetId = resolveTrackAlbumTargetId(track);
    if (!album || targetId === undefined || targetId === '') return null;
    return { album, targetId };
};
