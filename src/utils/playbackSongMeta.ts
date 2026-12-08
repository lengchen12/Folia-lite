import type { SongResult } from '../types';
import { getProviderSongMetadata } from '../services/songFacts';

// src/utils/playbackSongMeta.ts
// 播放发布侧共用的曲目展示字段，供当前曲目与队列邻居走同一套取值规则。

/** 艺术家：取曲目的元数据里的艺术家名 */
export const resolvePlaybackSongArtist = (song: SongResult | null | undefined): string | null => {
    if (!song) {
        return null;
    }

    const primaryArtists = getProviderSongMetadata(song).artists.map(artist => artist.name).filter(Boolean);
    return primaryArtists.length > 0 ? primaryArtists.join(', ') : null;
};

/** 封面：只取曲目自身元数据，不含播放器当前的实时/缓存封面，邻居曲目同样适用 */
export const resolvePlaybackSongCoverUrl = (song: SongResult | null | undefined): string | null => (
    getProviderSongMetadata(song).coverUrl || null
);
