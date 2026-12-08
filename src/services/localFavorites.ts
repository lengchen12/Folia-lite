import type { LocalSong } from '../types';
import { getLocalSongs } from './db';
import {
    buildCanonicalLocalSongIdIndex,
    getLocalPlaylists,
} from './localPlaylistService';
import type { SongRating } from './ratingNames';
import { collectSongRatings, getLastSongRating, nextSongRating, normalizeSongRatings, rateSong } from './songRating';

// src/services/localFavorites.ts
// 「我喜欢」的只读快照 + 切换写入：列表行、悬浮队列、播放器三处共用同一份数据。
//
// 为什么不是 React state：阅读端（集合页的列表、悬浮队列）与写入端（胶囊里的红心、
// 播放器的 handleLike）不在同一棵子树里，App 的 localSongs/localPlaylists 又下不到
// 每一个列表。这里用模块级快照 + window 事件（播放器写完盘会广播同一个事件）保持一致，
// 组件侧只用 src/hooks/useLocalFavorites.ts 那层 useSyncExternalStore 绑定。

/** 收藏变了就广播（播放器的 handleLike 与 setLocalSongFavorite 都会发这一个）。 */
export const LOCAL_FAVORITES_CHANGED = 'folia-local-favorites-changed';

export type LocalFavoritesSnapshot = {
    /** 5 心（原来的收藏歌单）里的歌，已按 canonical id 归一。 */
    liked: ReadonlySet<string>;
    /** 曲库记录。 */
    songs: ReadonlyMap<string, LocalSong>;
    /** 每首歌评了几颗心；空心不在表里。列表、队列、历史都按它画图标。 */
    ratings: ReadonlyMap<string, SongRating>;
};

const EMPTY: LocalFavoritesSnapshot = { liked: new Set(), songs: new Map(), ratings: new Map() };

let snapshot: LocalFavoritesSnapshot = EMPTY;
let loading: Promise<void> | null = null;
/** 旧库里一首歌可能站在多个星货架上；每次启动第一次读到时收一次，之后不再扫。 */
let ratingsNormalized = false;
const listeners = new Set<() => void>();

const publish = (next: LocalFavoritesSnapshot) => {
    snapshot = next;
    listeners.forEach(listener => listener());
};

export const subscribeLocalFavorites = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

export const readLocalFavorites = () => snapshot;

/** 重新读曲库与收藏歌单（并发调用只跑一次）。 */
export const refreshLocalFavorites = (): Promise<void> => {
    if (loading) return loading;
    loading = (async () => {
        try {
            const [songs, loadedPlaylists] = await Promise.all([getLocalSongs(), getLocalPlaylists()]);
            let playlists = loadedPlaylists;
            if (!ratingsNormalized) {
                ratingsNormalized = true;
                try {
                    if (await normalizeSongRatings() > 0) {
                        playlists = await getLocalPlaylists();
                    }
                } catch (error) {
                    console.warn('[Favorites] the rating shelves could not be normalized', error);
                }
            }
            const favorite = playlists.find(playlist => playlist.kind === 'favorite' || playlist.isFavorite);
            const songMap = new Map(songs.map(song => [song.id, song]));
            // 不为了看一眼红心就建出「我喜欢」：收藏歌单不存在时就是全部空心，等用户真的点了喜爱再建。
            if (!favorite) {
                publish({ liked: new Set(), songs: songMap, ratings: new Map() });
                return;
            }
            const canonical = buildCanonicalLocalSongIdIndex(songs);
            // 评级就是「在哪个心货架里」：一张表算出来，再按 canonical id 摊到等价 id 上，
            // 这样列表里出现的旧 id 也能读到同一档。
            const ratings = new Map(collectSongRatings(playlists));
            canonical.forEach((canonicalId, songId) => {
                const rating = ratings.get(canonicalId);
                if (rating !== undefined && !ratings.has(songId)) ratings.set(songId, rating);
            });
            const liked = new Set<string>();
            ratings.forEach((rating, songId) => { if (rating === 5) liked.add(songId); });
            publish({ liked, songs: songMap, ratings });
        } catch (error) {
            console.error('[Favorites] failed to load the favorite playlist', error);
        } finally {
            loading = null;
        }
    })();
    return loading;
};

/**
 * 切换一首歌的喜爱。乐观更新：先把红心点亮／熄灭，写盘失败再退回并把错误报给用户。
 * 写盘走 setLocalSongFavorite（与播放器同一个函数），成功后广播，让各处那颗跟着变。
 */
/**
 * 点一下心：走评级那套循环（空心 → 5 → 空心 → 1 → 2 → 3 → 4 → 5 …），不再单独维护「收藏」。
 *
 * 队列、列表、历史三处的心共用这里，所以它们和播放器面板是同一套语义：一歌一档、写歌单。
 * 乐观更新只改内存快照，写盘交给 rateSong；失败回滚快照。
 */
export const toggleLocalFavorite = async (songId: string): Promise<void> => {
    if (!snapshot.songs.has(songId)) return;
    const current = snapshot.ratings.get(songId) ?? null;
    const next = nextSongRating(current, getLastSongRating(songId));
    const ratings = new Map(snapshot.ratings);
    if (next === null) ratings.delete(songId);
    else ratings.set(songId, next);
    const liked = new Set(snapshot.liked);
    if (next === 5) liked.add(songId);
    else liked.delete(songId);
    // 乐观更新前留一份：catch 里必须 publish 它，而不是 publish(snapshot)——
    // 那时 snapshot 已经被 publish 换成了点亮的那版，回滚会变成空操作（2026-12-04 修）。
    const beforeWrite = snapshot;
    publish({ ...snapshot, ratings, liked });

    try {
        // rateSong 落盘后会自己广播 LOCAL_FAVORITES_CHANGED，这里不再补一次，
        // 否则一次点击会让三个列表各读两遍曲库。
        await rateSong(songId, next);
    } catch (error) {
        console.error('[Favorites] failed to rate the song', error);
        publish(beforeWrite);
    }
};

export const localFavoritesEmpty = () => EMPTY;
