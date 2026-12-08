import type { ArtistPhoto } from '../types/artistInfo';
import { ARTIST_BIO_SUMMARY_CHARS } from '../types/artistInfo';

// src/services/artistPhotoPick.ts
// 歌手照片的「挑哪一张」是一道纯函数题：同一帧里要稳定，换页面/过一会儿要换一张。
// 抽成纯函数是为了能在单测里直接把 salt 钉死，不用等时钟。

export const ARTIST_PHOTO_ROTATION_MS = 30_000;

/** 32 位 FNV-1a：只用来把「实体 id + salt」摊成一个稳定的下标。 */
export const hashArtistSeed = (seed: string): number => {
    let hash = 0x811c9dc5;
    for (let index = 0; index < seed.length; index += 1) {
        hash ^= seed.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash >>> 0;
};

export const artistRotationSalt = (now: number, generation = 0): number => (
    Math.floor(now / ARTIST_PHOTO_ROTATION_MS) ^ Math.imul(generation + 1, 2654435761)
) >>> 0;

/**
 * 选一张：钉住（pinned）的优先；否则按 `entityId + salt` 摊开取模。
 * 只有一张时永远是它——单图歌手不该在切页面时闪。
 */
export const pickArtistPhoto = (
    photos: readonly ArtistPhoto[] | undefined,
    { entityId, salt }: { entityId: string; salt: number },
): ArtistPhoto | null => {
    if (!photos || photos.length === 0) return null;
    if (photos.length === 1) return photos[0];
    const pinned = photos.find(photo => photo.pinned);
    if (pinned) return pinned;
    const index = hashArtistSeed(`${entityId}#${salt}`) % photos.length;
    return photos[index] ?? photos[0];
};

/**
 * 卡片上的一行简介：去掉换行、压掉多余空白，超长按字符数截断并补省略号。
 * 中文按字符算（不按 UTF-16 单元），避免把 emoji/生僻字劈成两半。
 */
export const artistBioSummary = (bio: string | null | undefined, limit = ARTIST_BIO_SUMMARY_CHARS): string | null => {
    const flat = (bio ?? '').replace(/\s+/g, ' ').trim();
    if (!flat) return null;
    const characters = Array.from(flat);
    if (characters.length <= limit) return flat;
    return `${characters.slice(0, Math.max(1, limit - 1)).join('').trimEnd()}…`;
};
