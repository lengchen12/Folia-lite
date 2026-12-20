import { getLocalCoverAssetUrl } from '../../../services/localCoverAssetUrl';
import { artistBioSummaryOf, artistPhotoUrlOf } from '../../../services/artistInfo';
import { LIST_ROW_COVER_SIZE, applyLocalSongCoverDisplay, buildLocalQueue } from '../../../services/playbackAdapters';
import type { ArtistResourceDeps } from './artistResource.service';

// src/library/core/artist/artistResourceDeps.service.ts
// 歌手资源的默认装配：离线版只剩本机文件，在线与 Navidrome 两条来源答空，本地歌的封面与播放曲目
// 照原 ArtistGridView 的做法（512 的本地封面、优先在线元数据封面；buildLocalQueue 带 catalog 显示名）。
// 翻译由调用方给（宿主的绑定传 i18n 的 t，调用时读当前语言）。单测给 createArtistResource 注入假 deps，不经过这里。

export const createArtistResourceDeps = (t: ArtistResourceDeps['t']): ArtistResourceDeps => ({
    // 在线歌手详情与分页：没有在线来源，答空由资源层当成「没有」。
    getArtistDetail: () => Promise.resolve(null),
    getArtistSongs: () => Promise.resolve({ items: [], hasMore: false, nextOffset: 0 }),
    getArtistAlbums: () => Promise.resolve({ items: [], hasMore: false, nextOffset: 0 }),
    connectNavidrome: () => null,
    local: {
        resolveCoverUrl: (song) => {
            const localCoverUrl = getLocalCoverAssetUrl(song.localCoverAssetId, 512);
            return (song.useOnlineCover ? (song.onlineMetadata?.coverUrl || localCoverUrl) : localCoverUrl) || undefined;
        },
        toTracks: (songs, catalog) => buildLocalQueue(songs, undefined, catalog, LIST_ROW_COVER_SIZE),
        applyCover: (track, coverUrl) => applyLocalSongCoverDisplay(track, coverUrl),
        artistPhotoUrl: entityId => artistPhotoUrlOf(entityId, 1024) ?? undefined,
        artistBio: entityId => artistBioSummaryOf(entityId, 220),
    },
    t,
    wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
});
