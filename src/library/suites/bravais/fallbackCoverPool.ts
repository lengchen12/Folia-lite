import type { BravaisItem } from './bravaisLayer';

// src/library/suites/bravais/fallbackCoverPool.ts
// 缺图卡片用哪几张回退封面。
//
// 为什么不每张卡各用各的封面：缺图的卡往往成片出现（一张专辑里整轨没有内嵌封面），
// 每张都拿不同封面反而更像"摆错图"；限制在少量几张、模糊到只剩色调，才像一块底。
// 上限取 5：再多也看不出区别，却要多解码几张大图（每张解到 256px 是 256×256×4 ≈ 262 KB）。

export const FALLBACK_COVER_LIMIT = 5;

/** 从候选里挑出可用的回退封面：去重、丢掉空值、截到上限。顺序就是优先级。 */
export const buildFallbackCoverPool = (
    sources: readonly (string | null | undefined)[],
    limit: number = FALLBACK_COVER_LIMIT,
): string[] => {
    const pool: string[] = [];
    for (const source of sources) {
        if (!source) continue;
        if (pool.includes(source)) continue;
        pool.push(source);
        if (pool.length >= limit) break;
    }
    return pool;
};

/**
 * 从墙上已有的条目里等距抽几张封面，作为「正在播放 + 队列」之外的来源。
 * 等距而不是随机：同一次挂载里每条卡拿到的都是同一批，滚动时不会突然换色。
 */
export const sampleItemCovers = (items: readonly BravaisItem[], wanted: number): string[] => {
    const covers = items.map(item => item.coverUrl).filter((url): url is string => Boolean(url));
    if (covers.length === 0 || wanted <= 0) return [];
    const unique = [...new Set(covers)];
    if (unique.length <= wanted) return unique;
    const step = unique.length / wanted;
    const picked: string[] = [];
    for (let i = 0; i < wanted; i += 1) {
        const index = Math.min(unique.length - 1, Math.floor(i * step));
        if (!picked.includes(unique[index])) picked.push(unique[index]);
    }
    return picked;
};

/** FNV-1a：key → 稳定的桶号。同一张卡刷新多少次都是同一张回退图。 */
const hashKey = (key: string): number => {
    let hash = 0x811c9dc5;
    for (let i = 0; i < key.length; i += 1) {
        hash ^= key.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
};

export const pickFallbackCover = (pool: readonly string[], key: string): string | undefined => (
    pool.length === 0 ? undefined : pool[hashKey(key) % pool.length]
);
