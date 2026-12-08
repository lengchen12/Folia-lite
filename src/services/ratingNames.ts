// src/services/ratingNames.ts
// 评级货架的命名：五档心，标题就是这么多颗不带颜色的心（U+2665 是文本样式，不会按 emoji 配色渲染）。
// 单独成一个模块是为了让「建货架」那一层不必把口味训练库（affinityStore）拖进 node 单测环境。

export type SongRating = 1 | 2 | 3 | 4 | 5;

export const RATING_HEART = '\u2665';

export const ratingShelfName = (rating: SongRating): string => RATING_HEART.repeat(rating);

/**
 * 这条歌单是不是五档心货架之一（1–5），不是就返回 null。
 *
 * 放在这个不依赖任何东西的模块里，是为了让「写歌单」那一层也能认档位：加法要先知道
 * 「目标是个评级货架」，才能把歌从别的档里摘掉；反过来从 songRating 引会成环。
 * 名字本身就是档位（♥♥♥）也算——旧库里有些货架只改了名字，没写上 builtinStars。
 */
export const ratingOfShelf = (shelf: { kind?: string; builtinStars?: number; name?: string }): SongRating | null => {
    if (shelf.kind === 'favorite') return 5;
    const stars = shelf.builtinStars;
    if (typeof stars === 'number' && Number.isInteger(stars) && stars >= 1 && stars <= 4) {
        return stars as SongRating;
    }
    const match = /^\u2665+$/.exec((shelf.name ?? '').trim());
    return match ? (match[0].length as SongRating) : null;
};
