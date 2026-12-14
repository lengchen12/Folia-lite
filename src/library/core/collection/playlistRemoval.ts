// src/library/core/collection/playlistRemoval.ts
// 歌单「批量移除」的纯逻辑：一次移除要拍什么快照、撤销要写回什么。
//
// 两类歌单的「移除」不是同一件事：
// - 评分歌单（五档心，`ratingOfPlaylist` 认得出来的那五张）是评级的投影，成员由评级决定，所以「移除」是
//   把评分清零（`rateSong(id, null)`），不是从歌单里摘 id；撤销就是把原档位写回。
// - 外部歌单（用户自己建的）是真正的成员表：移除就是摘 id，撤销是加回来再按移除前的顺序重排。
//
// 这个文件只做「算什么」（纯函数，单测直接喂快照）；真正碰库的那一层在
// suites/bravais/playlistRemovalRun（core 的 model 是叶子，不调 service——dedicatus D203）。

import type { SongRating } from '../../../services/ratingNames';

export type PlaylistRemovalKind = 'rating' | 'external';

/** 移除前拍了什么，撤销就按它还原。 */
export type RatingRemovalSnapshot = {
    kind: 'rating';
    playlistId: string;
    /** 实际清零的歌（去重、换过 canonical id、且原本真有评级）。 */
    songIds: readonly string[];
    /** 清零前的档位，撤销时逐个写回。 */
    ratingBySong: Readonly<Record<string, SongRating>>;
};

export type ExternalRemovalSnapshot = {
    kind: 'external';
    playlistId: string;
    /** 实际移出成员的歌。 */
    songIds: readonly string[];
    /** 移除前整份顺序：撤销时先加回再按它重排，位置才不会跑到末尾。 */
    order: readonly string[];
};

export type PlaylistRemovalSnapshot = RatingRemovalSnapshot | ExternalRemovalSnapshot;

const dedupe = (songIds: readonly string[]): string[] => [...new Set(songIds.filter(songId => Boolean(songId)))];

/**
 * 评分歌单的要清零清单：只留原本真有评级的歌（已经在空档上的不在清单里，写回也写不出东西）。
 * 空清单返回 null——调用方据此说「没有可移除的」，不弹撤销。
 */
export const planRatingRemoval = (
    playlistId: string,
    songIds: readonly string[],
    ratings: ReadonlyMap<string, SongRating>,
): RatingRemovalSnapshot | null => {
    const targets = dedupe(songIds).filter(songId => ratings.has(songId));
    if (targets.length === 0) return null;
    const ratingBySong: Record<string, SongRating> = {};
    for (const songId of targets) {
        const rating = ratings.get(songId);
        if (rating !== undefined) ratingBySong[songId] = rating;
    }
    return { kind: 'rating', playlistId, songIds: targets, ratingBySong };
};

/**
 * 外部歌单的要摘清单：只留原本就在歌单里的歌。空清单返回 null。
 * `order` 收的是**移除前**的整份顺序（撤销照抄）。
 */
export const planExternalRemoval = (
    playlistId: string,
    songIds: readonly string[],
    order: readonly string[],
): ExternalRemovalSnapshot | null => {
    const targets = dedupe(songIds).filter(songId => order.includes(songId));
    if (targets.length === 0) return null;
    return { kind: 'external', playlistId, songIds: targets, order: [...order] };
};

/** 撤销评分歌单时逐个写回的 (songId, rating)，按移除顺序。 */
export const planRatingUndo = (snapshot: RatingRemovalSnapshot): { songId: string; rating: SongRating }[] => (
    snapshot.songIds.map(songId => ({ songId, rating: snapshot.ratingBySong[songId] }))
);

/** 撤销外部歌单：先加回这些 id，再按这份顺序重排。 */
export const planExternalUndo = (snapshot: ExternalRemovalSnapshot): { add: string[]; order: string[] } => ({
    add: [...snapshot.songIds],
    order: [...snapshot.order],
});
