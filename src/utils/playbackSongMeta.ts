import type { SongResult } from '../types';
import { getProviderSongMetadata } from '../services/songFacts';

// src/utils/playbackSongMeta.ts
// 播放发布侧共用的曲目展示字段，供当前曲目与队列邻居走同一套取值规则。

export type PlaybackSongMetaSource = {
    name?: string | null;
    artists?: ReadonlyArray<{ name: string }> | null;
} | null | undefined;

/** 艺术家：取曲目的元数据里的艺术家名 */
export const resolvePlaybackSongArtist = (song: PlaybackSongMetaSource): string | null => {
    if (!song) {
        return null;
    }

    const artists: ReadonlyArray<{ name?: string | null }> = Array.isArray(song.artists)
        ? song.artists as ReadonlyArray<{ name?: string | null }>
        : [];
    const primaryArtists = artists.map(artist => (artist.name ?? '').trim()).filter(Boolean);
    return primaryArtists.length > 0 ? primaryArtists.join(', ') : null;
};

/** 播放条主标题的展示文本：歌曲名 + 艺术家，艺术家缺失时只有歌曲名。 */
export const joinPlaybackSongTitle = (name: string | null | undefined, artist: string | null | undefined): string => {
    const title = (name ?? '').trim();
    if (!title) {
        return '';
    }
    const artistName = (artist ?? '').trim();
    return artistName ? `${title} - ${artistName}` : title;
};

/** 当前曲目的播放条标题（歌曲名 - 艺术家）；没有曲目时用 fallback。 */
export const formatPlaybackSongTitle = (song: PlaybackSongMetaSource, fallback = ''): string => (
    joinPlaybackSongTitle(song?.name, resolvePlaybackSongArtist(song)) || fallback
);

/** 封面：只取曲目自身元数据，不含播放器当前的实时/缓存封面，邻居曲目同样适用 */
export const resolvePlaybackSongCoverUrl = (song: SongResult | null | undefined): string | null => (
    getProviderSongMetadata(song).coverUrl || null
);
