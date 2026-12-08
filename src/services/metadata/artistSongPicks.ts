import type { LocalSong } from '../../types';
import { readLocalFavorites, refreshLocalFavorites } from '../localFavorites';

// 写歌手简介时喂给模型的那几首歌：先收藏，再按听过多少次、播完多少次排。
// 为什么不是直接取曲库前五首：模型需要知道「这个人常听哪几首」，而不是「这个歌手有哪些歌」；
// 排序口径挑的都是本地已有的数据（收藏歌单 + 播放统计），不引入新的评分概念。
export interface ArtistSongPick {
    songId: string;
    title: string;
    playCount: number;
    completedCount: number;
    liked: boolean;
}

/** 给模型的歌名最多五首，再多就是噪音，也挤占简介的字数。 */
export const ARTIST_BIO_SONG_LIMIT = 5;

/** 曲库太薄时也得说清「只有这几首」，所以另给一个更宽的上限。 */
export const ARTIST_BIO_LIBRARY_SONG_LIMIT = 12;

const playCountOf = (song: LocalSong): number => Math.max(0, song.playCount ?? 0);
const completedCountOf = (song: LocalSong): number => Math.max(0, song.completedCount ?? 0);

// 收藏 > 播完次数 > 播放次数 > 累计听时 > 最近一次。
const comparePicks = (left: ArtistSongPick, right: ArtistSongPick, leftSong: LocalSong, rightSong: LocalSong): number => {
    if (left.liked !== right.liked) return left.liked ? -1 : 1;
    if (left.completedCount !== right.completedCount) return right.completedCount - left.completedCount;
    if (left.playCount !== right.playCount) return right.playCount - left.playCount;
    const heard = (rightSong.totalHeardMs ?? 0) - (leftSong.totalHeardMs ?? 0);
    if (heard !== 0) return heard;
    const recent = (rightSong.lastPlayedAt ?? 0) - (leftSong.lastPlayedAt ?? 0);
    if (recent !== 0) return recent;
    return left.title.localeCompare(right.title);
};

/**
 * 一个歌手的曲目里，按「用户喜欢程度」排出前 `limit` 首。
 *
 * 同名歌（同一张专辑的重复记录、Live 与录音室版共用标题）只留排得最高的那首：
 * 简介里出现两次同一个歌名，模型会当成两首不同的作品来写。
 */
export const pickArtistSongs = (
    songs: readonly LocalSong[],
    liked: ReadonlySet<string>,
    limit = ARTIST_BIO_SONG_LIMIT,
): ArtistSongPick[] => {
    const byTitle = new Map<string, { pick: ArtistSongPick; song: LocalSong }>();
    for (const song of songs) {
        const title = song.title.trim();
        if (!title) continue;
        const pick: ArtistSongPick = {
            songId: song.id,
            title,
            playCount: playCountOf(song),
            completedCount: completedCountOf(song),
            liked: liked.has(song.id),
        };
        const previous = byTitle.get(title);
        if (!previous || comparePicks(pick, previous.pick, song, previous.song) < 0) {
            byTitle.set(title, { pick, song });
        }
    }
    return [...byTitle.values()]
        .sort((left, right) => comparePicks(left.pick, right.pick, left.song, right.song))
        .slice(0, Math.max(1, limit))
        .map(entry => entry.pick);
};

/** 歌名列表；曲库只有一两首时用来告诉模型「这就是全部」。 */
export const librarySongTitles = (
    songs: readonly LocalSong[],
    limit = ARTIST_BIO_LIBRARY_SONG_LIMIT,
): string[] => {
    const titles: string[] = [];
    const seen = new Set<string>();
    for (const song of songs) {
        const title = song.title.trim();
        if (!title || seen.has(title)) continue;
        seen.add(title);
        titles.push(title);
        if (titles.length >= limit) break;
    }
    return titles;
};

/** 组件侧取「这位歌手在本地最常听的几首」：先保证收藏快照已加载。 */
export const loadArtistSongPicks = async (
    songs: readonly LocalSong[],
    limit = ARTIST_BIO_SONG_LIMIT,
): Promise<ArtistSongPick[]> => {
    try {
        await refreshLocalFavorites();
    } catch (error) {
        console.warn('[ArtistSongs] Failed to load favourites; ranking by plays only', error);
    }
    return pickArtistSongs(songs, readLocalFavorites().liked, limit);
};
