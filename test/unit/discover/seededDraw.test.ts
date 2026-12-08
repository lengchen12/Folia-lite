import { describe, expect, it } from 'vitest';

import {
    dayKeyOf,
    drawSeeded,
    hashSeed,
    seededRandom,
    seededShuffle,
} from '../../../src/services/discover/seededDraw';

// test/unit/discover/seededDraw.test.ts
// The reproducibility promise of the discovery page: a seed in, the same draw out, every time.

const range = (count: number): number[] => Array.from({ length: count }, (_, index) => index);

describe('hashSeed', () => {
    it('gives the same hash for the same parts', () => {
        expect(hashSeed(['2026-01-15', 0, 'shuffle', 40])).toBe(hashSeed(['2026-01-15', 0, 'shuffle', 40]));
    });

    it('separates part boundaries so different part lists cannot collide', () => {
        expect(hashSeed(['ab', 'c'])).not.toBe(hashSeed(['a', 'bc']));
    });

    it('returns an unsigned 32-bit integer', () => {
        const seed = hashSeed(['anything']);
        expect(Number.isInteger(seed)).toBe(true);
        expect(seed).toBeGreaterThanOrEqual(0);
        expect(seed).toBeLessThanOrEqual(0xffffffff);
    });
});

describe('seededRandom', () => {
    it('repeats its sequence for the same seed', () => {
        const first = seededRandom(42);
        const second = seededRandom(42);
        expect([first(), first(), first()]).toEqual([second(), second(), second()]);
    });

    it('gives a different sequence for a different seed', () => {
        const first = seededRandom(42);
        const second = seededRandom(43);
        expect(first()).not.toBe(second());
    });

    it('stays within [0, 1)', () => {
        const random = seededRandom(7);
        for (let index = 0; index < 100; index += 1) {
            const value = random();
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThan(1);
        }
    });
});

describe('drawSeeded', () => {
    it('draws the same items in the same order for the same seed', () => {
        const items = range(200);
        expect(drawSeeded(items, 30, 1234)).toEqual(drawSeeded(items, 30, 1234));
    });

    it('draws a different order for a different seed', () => {
        const items = range(200);
        expect(drawSeeded(items, 30, 1234)).not.toEqual(drawSeeded(items, 30, 1235));
    });

    it('draws at most the asked-for count, without repeats', () => {
        const drawn = drawSeeded(range(100), 30, 99);
        expect(drawn).toHaveLength(30);
        expect(new Set(drawn).size).toBe(30);
    });

    it('hands back the whole library in seeded order when it is smaller than the batch', () => {
        const items = range(5);
        const drawn = drawSeeded(items, 30, 3);
        expect(drawn).toHaveLength(5);
        expect([...drawn].sort((left, right) => left - right)).toEqual(items);
    });

    it('draws nothing for a zero or negative count', () => {
        expect(drawSeeded(range(10), 0, 1)).toEqual([]);
        expect(drawSeeded(range(10), -3, 1)).toEqual([]);
    });

    it('never mutates the input', () => {
        const items = range(10);
        const before = items.slice();
        drawSeeded(items, 5, 11);
        expect(items).toEqual(before);
    });
});

describe('seededShuffle', () => {
    it('is the same sequence as drawing the whole list', () => {
        const items = range(40);
        expect(seededShuffle(items, 2026)).toEqual(drawSeeded(items, items.length, 2026));
    });

    it('repeats for the same seed and keeps every item', () => {
        const items = range(40);
        const shuffled = seededShuffle(items, 5);
        expect(shuffled).toEqual(seededShuffle(items, 5));
        expect([...shuffled].sort((left, right) => left - right)).toEqual(items);
    });
});

describe('dayKeyOf', () => {
    it('reads the local calendar day', () => {
        const noon = new Date(2026, 0, 15, 12, 0, 0).getTime();
        expect(dayKeyOf(noon)).toBe('2026-01-15');
    });

    it('pads month and day to two digits', () => {
        const early = new Date(2026, 2, 4, 9, 0, 0).getTime();
        expect(dayKeyOf(early)).toBe('2026-03-04');
    });
});
