import { describe, expect, it } from 'vitest';
import {
    normalizeRandomVisualizerBackgroundModes,
    pickRandomVisualizerBackground,
} from '../../../src/utils/randomVisualizerBackgrounds';
import type { VisualizerBackgroundMode } from '../../../src/types';

// src/utils/randomVisualizerBackgrounds.ts 的行为契约：
// 抽签是确定性的 —— 同一首歌永远是同一个背景，切页、重放严格模式都不会重摇；
// 池子空的时候不给答案（调用方保持原背景），只有一首的时候就是它。
const modes = ['radial', 'clouds', 'static', 'ripple'] as unknown as VisualizerBackgroundMode[];

describe('normalizing the pool', () => {
    it('keeps only non-empty strings, once each, in order', () => {
        expect(normalizeRandomVisualizerBackgroundModes(['b', 'a', 'b', '', null, 3, 'a', 'c']))
            .toEqual(['b', 'a', 'c']);
    });

    it('gives an empty pool for anything that is not an array', () => {
        expect(normalizeRandomVisualizerBackgroundModes(null)).toEqual([]);
        expect(normalizeRandomVisualizerBackgroundModes('a,b')).toEqual([]);
        expect(normalizeRandomVisualizerBackgroundModes({ 0: 'a' })).toEqual([]);
    });
});

describe('picking one for a song', () => {
    it('has no answer for an empty pool', () => {
        expect(pickRandomVisualizerBackground([], 'local:a')).toBeNull();
    });

    it('takes the only mode without hashing', () => {
        expect(pickRandomVisualizerBackground(['clouds'], null)).toBe('clouds');
    });

    it('always gives the same song the same background', () => {
        for (const songKey of ['local:a', 'local:b', 'local:c', '']) {
            const first = pickRandomVisualizerBackground(modes, songKey);
            const again = pickRandomVisualizerBackground(modes, songKey);
            expect(again).toBe(first);
            expect(modes).toContain(first);
        }
    });

    it('spreads different songs over the pool', () => {
        const picked = new Set(
            Array.from({ length: 40 }, (_unused, index) => pickRandomVisualizerBackground(modes, `local:song-${index}`)),
        );
        expect(picked.size).toBeGreaterThan(1);
    });

    it('treats "no song" as a key of its own, so the first frame does not flicker', () => {
        expect(pickRandomVisualizerBackground(modes, null)).toBe(pickRandomVisualizerBackground(modes, ''));
    });

    it('changes with the pool without needing a re-roll', () => {
        const key = 'local:steady';
        const before = pickRandomVisualizerBackground(modes, key);
        const after = pickRandomVisualizerBackground([...modes, 'newmode' as VisualizerBackgroundMode], key);
        expect(modes).toContain(before);
        expect(after).not.toBeUndefined();
    });
});
