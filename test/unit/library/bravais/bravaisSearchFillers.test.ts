import { describe, expect, it } from 'vitest';

import { appendSearchFillers, isSearchFillerKey, SEARCH_FILLER_TARGET } from '@/library/suites/bravais/bravaisSearchProjection';
import type { BravaisItem } from '@/library/suites/bravais/bravaisLayer';

const album = (key: string): BravaisItem => ({ key, kind: 'album', title: key, subtitle: '陈奕迅', badge: '专辑 · 1' });

describe('search wall fillers', () => {
    it('补齐到目标张数，且真结果排在前面', () => {
        const items = appendSearchFillers([album('album:a'), album('album:b')]);
        expect(items).toHaveLength(SEARCH_FILLER_TARGET);
        expect(items.slice(0, 2).map(item => item.key)).toEqual(['album:a', 'album:b']);
        expect(items.slice(2).every(item => isSearchFillerKey(item.key))).toBe(true);
    });

    it('已经够多就不补', () => {
        const items = Array.from({ length: SEARCH_FILLER_TARGET }, (_, i) => album(`album:${i}`));
        expect(appendSearchFillers(items)).toHaveLength(SEARCH_FILLER_TARGET);
        expect(appendSearchFillers(items).some(item => isSearchFillerKey(item.key))).toBe(false);
    });

    it('一条都没有时不补——空墙有自己的画法', () => {
        expect(appendSearchFillers([])).toEqual([]);
    });

    it('占位卡是满版海报形状、没有文字、点了不会播放', () => {
        const filler = appendSearchFillers([album('album:a')]).at(-1);
        expect(filler).toMatchObject({ kind: 'feed', direct: true, title: '', subtitle: '', badge: '' });
    });

    it('同一个查询补出来的 key 每次都一样', () => {
        const first = appendSearchFillers([album('album:a')]).map(item => item.key);
        const second = appendSearchFillers([album('album:a')]).map(item => item.key);
        expect(first).toEqual(second);
    });
});
