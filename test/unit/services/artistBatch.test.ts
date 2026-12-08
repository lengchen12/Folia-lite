import { describe, expect, it } from 'vitest';
import { pickPlausiblePhotos } from '../../../src/services/metadata/artistBatch';
import type { ArtistPhotoCandidate } from '../../../src/services/artistInfo';

// test/unit/services/artistBatch.test.ts
// 批量联网找图：从候选里挑几张能用的（尺寸、比例、随机）。

const candidate = (url: string, width: number, height: number): ArtistPhotoCandidate => ({
    title: url,
    url,
    width,
    height,
    provider: 'wikipedia',
});

describe('pickPlausiblePhotos', () => {
    it('drops images that are too small or shaped like a banner', () => {
        const picked = pickPlausiblePhotos([
            candidate('tiny', 300, 300),
            candidate('banner', 1200, 300),
            candidate('poster', 400, 900),
            candidate('good', 800, 800),
        ], { limit: 5, random: () => 0.5 });
        expect(picked.map(item => item.url)).toEqual(['good']);
    });

    it('keeps at most the requested number, in the order the injected random produces', () => {
        const pool = ['a', 'b', 'c', 'd'].map(name => candidate(name, 800, 800));
        // 每次都取「自己」，Fisher–Yates 一步不换，于是顺序不变、只截前 limit 张。
        expect(pickPlausiblePhotos(pool, { limit: 2, random: () => 0.99 }).map(item => item.url)).toEqual(['a', 'b']);
        // random 恒为 0 时每次都和第一位交换，结果可预测地被打乱。
        expect(pickPlausiblePhotos(pool, { limit: 2, random: () => 0 }).map(item => item.url)).toEqual(['b', 'c']);
    });

    it('treats a missing size as unusable', () => {
        const picked = pickPlausiblePhotos([
            candidate('unknown', 0, 0),
            candidate('good', 1024, 1024),
            candidate('odd', 500, 800),
        ], { random: () => 0.5 });
        expect(picked.map(item => item.url)).toEqual(['good', 'odd']);
    });
});
