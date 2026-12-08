import type { LibraryHomeCard } from './homeModel.contract';
import { LOCAL_ALL_SONGS_ID } from './localHomeModel';

// src/library/core/home/homeSpecialCards.ts
// 首页卡片里的「特殊集合」：曲库自带、不是用户自建也不是普通条目的那几张（本地的全部歌曲与「我喜欢」）。
// 判断只看身份字段——卡片 id、type、isVirtual——不看显示名。纯函数，任何 suite 都能用。
// 离线版没有在线来源，所以「我喜欢的音乐 / 云盘 / 私人 FM / 每日推荐 / 电台」这些种类不再存在。
// 不算特殊的：本地的「未知专辑 / 未知歌手」（也是 isVirtual，但只是兜底分组）。

// Navidrome 的随机 / 收藏两张特殊卡随 Navidrome 支持一起下线了，这里保留它们的 id，
// 只为让仍按来源分派的历史类型（LibraryHomeSpecialKind）保持完整；离线版没有代码再产出这两种卡。
const NAVIDROME_RANDOM_PLAYLIST_ID = 'navidrome-random';
const NAVIDROME_FAVORITES_PLAYLIST_ID = 'navidrome-favorites';

/** 特殊集合的种类。 */
export type LibraryHomeSpecialKind =
    | 'all-songs'
    | 'local-favorites'
    | 'navidrome-random'
    | 'navidrome-favorites';

/** 卡片来自哪个来源（同一种身份字段在不同来源里含义不同）。 */
export type LibraryHomeCardSource = 'local' | 'navidrome';

/** 固定的先后（直达入口按它排）。 */
export const LIBRARY_HOME_SPECIAL_ORDER: readonly LibraryHomeSpecialKind[] = [
    'all-songs',
    'local-favorites',
    'navidrome-random',
    'navidrome-favorites',
];

type SpecialCardFields = Pick<LibraryHomeCard, 'id' | 'type' | 'isVirtual'>;

/** 一张首页卡片是不是特殊集合、是哪一种；普通卡片为 null。 */
export const resolveLibraryHomeSpecial = (card: SpecialCardFields, source: LibraryHomeCardSource): LibraryHomeSpecialKind | null => {
    switch (source) {
        case 'local':
            if (card.type === 'folder' && card.id === LOCAL_ALL_SONGS_ID) return 'all-songs';
            // 本地歌单里只有「我喜欢」是 isVirtual（localHomeModel：isVirtual = playlist.isFavorite）。
            if (card.type === 'playlist' && card.isVirtual === true) return 'local-favorites';
            return null;
        case 'navidrome':
            if (card.id === NAVIDROME_RANDOM_PLAYLIST_ID) return 'navidrome-random';
            if (card.id === NAVIDROME_FAVORITES_PLAYLIST_ID) return 'navidrome-favorites';
            return null;
    }
    return null;
};
