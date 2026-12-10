// src/services/songRating.ts
// 一首歌的「评级」就是它落在五颗心里的哪一档。
//
// 这里没有第二套存储：五颗心分别对应五个内置歌单（5 心 = 原来的「收藏」，4/3/2/1 心 = 四个星货架），
// 评级就是「这首歌在哪个歌单里」。互斥由这一层保证——一首歌只允许待在其中之一，写入时把其它四个摘掉。
//
// 之所以不做成 `local_music.rating` 字段：歌单是用户能看见、能直接拖、能导出的东西，
// 把评级放成隐藏字段会让「歌单内容」和「评级」两份数据互相漂移。

import type { LocalPlaylist } from '../types';
import { getLocalSongs } from './db';
import { ratingOfShelf } from './ratingNames';
import {
    addSongIdsToLocalPlaylist,
    buildCanonicalLocalSongIdIndex,
    getFavoriteLocalPlaylist,
    getLocalPlaylists,
    removeSongsFromLocalPlaylist,
} from './localPlaylistService';
import { recordRatingChange } from './taste/affinityStore';
import { getStoredBoolean, setStoredBoolean } from '../stores/storagePrimitives';
import { getStoredJson, setStoredJson } from '../stores/storagePrimitives';

/** 评级变了就广播一次：列表与面板上的心靠它同步（收藏也是五颗心里的一档，沿用老事件名）。 */
const notifySongRatingChanged = (): void => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new Event('folia-local-favorites-changed'));
};

export type { SongRating } from './ratingNames';
export { RATING_HEART, ratingShelfName } from './ratingNames';

import type { SongRating } from './ratingNames';

/** 从强到弱：界面上按这个顺序画。 */
export const SONG_RATINGS: readonly SongRating[] = [5, 4, 3, 2, 1];

/**
 * 一个歌单代表哪一档评级。普通歌单返回 null。
 *
 * 5 心仍然用 `kind === 'favorite'` 表示（旧库、旧代码、导出都认这个），
 * 另外四个用 `builtinStars`。
 */
export const ratingOfPlaylist = (playlist: Pick<LocalPlaylist, 'kind' | 'builtinStars'> & { name?: string }): SongRating | null =>
    ratingOfShelf(playlist);

/** 歌单列表 → 每首歌目前的评级。同一首歌出现在多个货架时取最高的一档（启动时会被归一）。 */
export const collectSongRatings = (playlists: readonly LocalPlaylist[]): Map<string, SongRating> => {
    const ratings = new Map<string, SongRating>();
    for (const playlist of playlists) {
        const rating = ratingOfPlaylist(playlist);
        if (rating === null) continue;
        for (const songId of playlist.songIds) {
            const current = ratings.get(songId);
            if (current === undefined || rating > current) {
                ratings.set(songId, rating);
            }
        }
    }
    return ratings;
};

/** 上一次给过这颗心的档位。空心有两种含义，只有它分得清「第一次点」和「从 5 心点空之后」。 */
const LAST_RATING_KEY = 'song_rating_last_v1';

const readLastRatings = (): Record<string, SongRating> => {
    const parsed = getStoredJson<Record<string, unknown> | null>(LAST_RATING_KEY, null);
    const out: Record<string, SongRating> = {};
    for (const [songId, value] of Object.entries(parsed ?? {})) {
        if (value === 1 || value === 2 || value === 3 || value === 4 || value === 5) out[songId] = value;
    }
    return out;
};

const rememberLastRating = (songId: string, rating: SongRating | null): void => {
    if (rating === null) return;
    try {
        const all = readLastRatings();
        all[songId] = rating;
        setStoredJson(LAST_RATING_KEY, all);
    } catch {
        // 记不住只是让「从 5 心点空」回到 5 而不是 1，不值得让一次评级失败。
    }
};

/** 这首歌上一次的档位（取消评级后仍然记得），供空心时的循环判断用。 */
export const getLastSongRating = (songId: string): SongRating | null => readLastRatings()[songId] ?? null;

/**
 * 点击心时的下一档：空心 → 5 心（或从 5 心点空之后 → 1）→ 2 → 3 → 4 → 5 → 空心 → 1 …
 *
 * 用户的口径是「第一次点给最强，之后逐级降」：从没评过级的歌点了就是 5 心；
 * 刚把 5 心点空之后再点，应该落到 1 心接着往上走，而不是又回到 5。
 */
export const nextSongRating = (current: SongRating | null, lastRated: SongRating | null = null): SongRating | null => {
    if (current === null) return lastRated === 5 ? 1 : 5;
    if (current === 5) return null;
    return (current + 1) as SongRating;
};

const ratingShelfPlaylists = (playlists: readonly LocalPlaylist[]): { playlist: LocalPlaylist; rating: SongRating }[] => (
    playlists.flatMap(playlist => {
        const rating = ratingOfPlaylist(playlist);
        return rating === null ? [] : [{ playlist, rating }];
    })
);

/**
 * 把一首歌放到某一档。`null` 表示取消评级（从所有评级货架里摘掉）。
 *
 * 写入顺序是「先加目标档、再清其它档」：加失败时评级维持原样，不会出现「旧的摘掉了、
 * 新的没写上」这种两头落空的状态。清理失败最多留一条重复——读数取最高档，
 * 下次启动 `normalizeSongRatings` 会把它归一，所以清理只做 best-effort。
 */
export const rateSong = async (rawSongId: string, rating: SongRating | null): Promise<void> => {
    if (!rawSongId) return;
    // 库里可能有同一份文件的两条记录（重复导入：一条 canonical、一条副本）。歌单里记的是
    // canonical id，而正在播放的可能是副本那条——不换算就先写，结果是「货架里写着 5 心、
    // 图标却显示 4 心」，两边各记各的。所有读写都先换成同一把尺子。
    const songs = await getLocalSongs();
    const songId = buildCanonicalLocalSongIdIndex(songs).get(rawSongId) ?? rawSongId;
    const playlists = await getLocalPlaylists();
    const shelves = ratingShelfPlaylists(playlists);
    const before = collectSongRatings(playlists).get(songId) ?? null;

    if (rating === null) {
        for (const shelf of shelves) {
            if (shelf.playlist.songIds.includes(songId)) {
                await removeSongsFromLocalPlaylist(shelf.playlist.id, [songId]);
            }
        }
    } else {
        const target = rating === 5
            ? await getFavoriteLocalPlaylist()
            : shelves.find(shelf => shelf.rating === rating)?.playlist;
        if (!target) throw new Error(`No playlist holds the ${rating}-heart shelf`);
        // 这一句是唯一会「让评级变化」的写：它成功了，用户点的那一档就已经成立。
        await addSongIdsToLocalPlaylist(target.id, [songId]);
        // 新版 add 自己会摘其它档；再读一次是为了兜住旧数据（同一首同时在两档）和失败的清理。
        try {
            for (const shelf of ratingShelfPlaylists(await getLocalPlaylists())) {
                if (shelf.playlist.id === target.id) continue;
                if (shelf.playlist.songIds.includes(songId)) {
                    await removeSongsFromLocalPlaylist(shelf.playlist.id, [songId]);
                }
            }
        } catch (error) {
            if (import.meta.env.DEV) console.warn('[songRating] could not remove the stale copy', error);
        }
    }

    // 收藏（5 心）一直是「最强的手动证据」；离开 5 心时把它撤回。
    // 1–4 心的权重按档位递减，走同一条 best-effort 通道，失败不影响歌单已经写好的结果。
    rememberLastRating(songId, rating);

    // 5 心仍是「收藏」那份证据（+20），1–4 心按档位递减，差量由 recordRatingChange 自己算。
    void recordRatingChange(songId, before, rating);

    notifySongRatingChanged();
};

/** 归一是一次性迁移：跑完一次就够了，不该每次启动都全库读一遍。 */
const RATING_NORMALIZED_STORAGE_KEY = 'song_rating_normalized_v1';

export type NormalizeSongRatingsOptions = {
    /**
     * 启动时那次迁移：成功过一次就记标记，下次启动直接返回。
     * 不带它的是「运行期补净」（例如收藏快照刷新时清理写失败留下的重复项），每次都要真扫。
     */
    once?: boolean;
};

/**
 * 启动时归一：同一首歌在多个货架里时只留最高的一档。
 *
 * 旧版本允许一首歌同时被加到多个星货架（那时它们只是普通歌单），所以第一次跑新逻辑时
 * 库里会有「一首歌在 2 心也在 5 心」这种状态。这里从弱到强扫，弱档里已经属于更强档的 id 摘掉。
 * 返回被改动过的歌单数量，方便调用方决定要不要刷新界面。
 */
export const normalizeSongRatings = async (options: NormalizeSongRatingsOptions = {}): Promise<number> => {
    const once = options.once === true;
    if (once && getStoredBoolean(RATING_NORMALIZED_STORAGE_KEY, false)) return 0;

    const playlists = await getLocalPlaylists();
    const shelves = ratingShelfPlaylists(playlists);
    if (shelves.length === 0) return 0;

    const highest = collectSongRatings(playlists);
    const songs = await getLocalSongs();
    const canonicalIndex = buildCanonicalLocalSongIdIndex(songs);
    const ratedIds = new Set<string>();
    shelves.forEach(shelf => shelf.playlist.songIds.forEach(songId => ratedIds.add(songId)));
    let changed = 0;

    for (const shelf of shelves) {
        const stale = shelf.playlist.songIds.filter((songId) => {
            // 一首歌站了两档：只留最高那档。
            if ((highest.get(songId) ?? 0) > shelf.rating) return true;
            // 副本 id：同一份文件的另一条记录已经在货架里了，这条是重复记账。
            const canonical = canonicalIndex.get(songId);
            return Boolean(canonical && ratedIds.has(canonical));
        });
        if (stale.length === 0) continue;
        await removeSongsFromLocalPlaylist(shelf.playlist.id, stale);
        changed += 1;
    }

    if (changed > 0) {
        notifySongRatingChanged();
    }

    // 成功后记下「已归一」：下次启动不再全库读；中途抛错则不记，下次还会再试一遍。
    if (once) setStoredBoolean(RATING_NORMALIZED_STORAGE_KEY, true);

    return changed;
};
