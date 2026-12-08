import { describe, expect, it } from 'vitest';
import { buildFallbackCoverPool, FALLBACK_COVER_LIMIT, pickFallbackCover, sampleItemCovers } from '../../../../src/library/suites/bravais/fallbackCoverPool';
import type { BravaisItem } from '../../../../src/library/suites/bravais/bravaisLayer';

const item = (key: string, coverUrl?: string): BravaisItem => ({
    key,
    kind: 'track',
    title: key,
    subtitle: '',
    badge: '',
    coverUrl,
});

describe('fallback cover pool', () => {
    it('keeps the priority order and drops empties and repeats', () => {
        const pool = buildFallbackCoverPool([undefined, 'a', '', 'b', 'a', null, 'c']);
        expect(pool).toEqual(['a', 'b', 'c']);
    });

    it('never goes past the limit', () => {
        const pool = buildFallbackCoverPool(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
        expect(pool).toHaveLength(FALLBACK_COVER_LIMIT);
        expect(FALLBACK_COVER_LIMIT).toBe(5);
    });

    it('takes the playback covers before the wall ones', () => {
        const played = ['now', 'next'];
        const wall = sampleItemCovers([item('1', 'x'), item('2', 'y')], 2);
        expect(buildFallbackCoverPool([...played, ...wall])).toEqual(['now', 'next', 'x', 'y']);
    });

    it('samples the wall evenly instead of taking the first few', () => {
        const items = Array.from({ length: 10 }, (_, index) => item(`k${index}`, `cover-${index}`));
        expect(sampleItemCovers(items, 3)).toEqual(['cover-0', 'cover-3', 'cover-6']);
    });

    it('returns everything when the wall has fewer covers than wanted', () => {
        expect(sampleItemCovers([item('1', 'x'), item('2')], 5)).toEqual(['x']);
    });

    it('hands every card the same cover for the same key', () => {
        const pool = ['a', 'b', 'c'];
        expect(pickFallbackCover(pool, 'song:1')).toBe(pickFallbackCover(pool, 'song:1'));
        expect(new Set(['song:1', 'song:2', 'song:3', 'song:4']).size).toBe(4);
    });

    it('spreads keys over the whole pool', () => {
        const pool = ['a', 'b', 'c'];
        const used = new Set(Array.from({ length: 40 }, (_, index) => pickFallbackCover(pool, `song:${index}`)));
        expect([...used].sort()).toEqual(['a', 'b', 'c']);
    });

    it('has nothing to hand out when the pool is empty', () => {
        expect(pickFallbackCover([], 'song:1')).toBeUndefined();
    });
});
