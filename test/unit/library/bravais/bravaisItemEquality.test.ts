import { describe, expect, it } from 'vitest';
import { sameBravaisItem } from '@/library/suites/bravais/bravaisLayer';
import type { BravaisItem } from '@/library/suites/bravais/bravaisLayer';

// 层每次重建都会造新的 BravaisItem 对象；磁贴的 memo 靠这个函数判「内容没变就别重渲染」。
// 实测换层那一下有 207 次「只有 item 变了」的 memo 失效（69 张卡各三遍），改成按内容比之后降到 69。

const item = (overrides: Partial<BravaisItem> = {}): BravaisItem => ({
    key: 'card:album:1',
    kind: 'album',
    title: 'Kind of Blue',
    subtitle: 'Miles Davis',
    badge: '专辑',
    ...overrides,
});

describe('sameBravaisItem', () => {
    it('treats a rebuilt object with the same fields as the same item', () => {
        expect(sameBravaisItem(item(), item())).toBe(true);
    });

    it('notices each field that changes what the tile draws', () => {
        expect(sameBravaisItem(item(), item({ title: 'Bitches Brew' }))).toBe(false);
        expect(sameBravaisItem(item(), item({ coverUrl: 'folia-cover://asset/a' }))).toBe(false);
        expect(sameBravaisItem(item(), item({ badge: '专辑 · 9' }))).toBe(false);
        expect(sameBravaisItem(item(), item({ playbackKey: 'local:7' }))).toBe(false);
        expect(sameBravaisItem(item(), item({ unavailable: true }))).toBe(false);
        expect(sameBravaisItem(item(), item({ dimmed: true }))).toBe(false);
        expect(sameBravaisItem(item(), item({ special: 'all-songs' }))).toBe(false);
    });

    it('compares the nested cover art and artist list by value', () => {
        const mosaic = item({ coverArt: { mode: 'mosaic', url: 'folia-cover://asset/m' } });
        expect(sameBravaisItem(mosaic, item({ coverArt: { mode: 'mosaic', url: 'folia-cover://asset/m' } }))).toBe(true);
        expect(sameBravaisItem(mosaic, item({ coverArt: { mode: 'shard', url: 'folia-cover://asset/m' } }))).toBe(false);

        const artists = item({ artists: ['Miles Davis', 'John Coltrane'] });
        expect(sameBravaisItem(artists, item({ artists: ['Miles Davis', 'John Coltrane'] }))).toBe(true);
        expect(sameBravaisItem(artists, item({ artists: ['Miles Davis'] }))).toBe(false);
        expect(sameBravaisItem(artists, item({ artists: ['Miles Davis', 'Bill Evans'] }))).toBe(false);
    });

    it('keeps an absent item apart from a present one', () => {
        expect(sameBravaisItem(null, null)).toBe(true);
        expect(sameBravaisItem(undefined, undefined)).toBe(true);
        expect(sameBravaisItem(item(), null)).toBe(false);
        expect(sameBravaisItem(null, item())).toBe(false);
    });
});
