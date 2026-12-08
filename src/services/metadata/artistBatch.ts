import type { ArtistPhotoCandidate } from '../artistInfo';

// src/services/metadata/artistBatch.ts
// 批量联网找图时「从一批候选里挑几张能用的」。纯函数，UI 只负责发请求、落盘与显示。

/** 比例太奇怪（长条、宽幅截图）的候选图不适合当歌手肖像。 */
export const MIN_ARTIST_PHOTO_EDGE = 500;
const MIN_ASPECT = 0.62;
const MAX_ASPECT = 1.62;

const isPlausiblePhoto = (candidate: ArtistPhotoCandidate): boolean => {
    const width = candidate.width;
    const height = candidate.height;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false;
    if (Math.min(width, height) < MIN_ARTIST_PHOTO_EDGE) return false;
    const aspect = width / height;
    return aspect >= MIN_ASPECT && aspect <= MAX_ASPECT;
};

/**
 * 从候选里挑几张能用的：先筛掉太小的与比例奇怪的，再随机取。
 *
 * 为什么随机：同一个歌手在不同来源里翻来覆去就是那几张，如果总取前几张，
 * 批量跑一轮下来所有歌手都会拿到同一批索引位置的图片。
 */
export const pickPlausiblePhotos = (
    candidates: readonly ArtistPhotoCandidate[],
    options: { limit?: number; random?: () => number } = {},
): ArtistPhotoCandidate[] => {
    const limit = Math.max(1, options.limit ?? 5);
    const random = options.random ?? Math.random;
    const pool = candidates.filter(isPlausiblePhoto);
    for (let index = pool.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(random() * (index + 1));
        [pool[index], pool[swap]] = [pool[swap], pool[index]];
    }
    return pool.slice(0, limit);
};
