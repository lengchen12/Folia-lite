import { describe, expect, it } from 'vitest';
import { nudgeWordBlock } from '@/utils/lyrics/wordNudge';

// test/unit/lyrics/wordNudge.test.ts
// The one push-box implementation shared by single-character nudges and whole-group moves:
// a moved block keeps its internal spacing, neighbours are only pushed when actually touched,
// and the move shrinks to the row's head/tail limits instead of crossing them.

const base = { gapMs: 100, headLimit: 0, tailLimit: 10_000 };

describe('wordNudge.nudgeWordBlock', () => {
    it('moves a single word when there is room and leaves the others alone', () => {
        const result = nudgeWordBlock({ ...base, starts: [0, 1000], from: 0, to: 0, deltaMs: 50 });

        expect(result.moved).toBe(true);
        expect(result.starts).toEqual([50, 1000]);
        expect(result.pushed).toEqual([]);
    });

    it('pushes the following words when a forward move touches them', () => {
        const result = nudgeWordBlock({ ...base, starts: [0, 1000], from: 0, to: 0, deltaMs: 960 });

        expect(result.starts).toEqual([960, 1060]);
        expect(result.pushed).toEqual([1]);
    });

    it('pushes the preceding words when a backward move touches them', () => {
        const result = nudgeWordBlock({ ...base, starts: [300, 1000], from: 1, to: 1, deltaMs: -950 });

        expect(result.starts).toEqual([0, 100]);
        expect(result.pushed).toEqual([0]);
    });

    it('moves a whole block rigidly, keeping the spacing inside the block', () => {
        const result = nudgeWordBlock({
            ...base,
            starts: [0, 500, 2000, 3000],
            from: 0,
            to: 1,
            deltaMs: 400,
        });

        expect(result.starts).toEqual([400, 900, 2000, 3000]);
        expect(result.pushed).toEqual([]);
    });

    it('pushes the words after a moved block so the minimum gap holds', () => {
        const result = nudgeWordBlock({
            ...base,
            starts: [0, 100, 300, 900],
            from: 0,
            to: 1,
            deltaMs: 700,
        });

        expect(result.starts).toEqual([700, 800, 900, 1000]);
        expect(result.pushed).toEqual([2, 3]);
    });

    it('shrinks a forward move to the tail limit instead of crossing the next line', () => {
        const result = nudgeWordBlock({
            ...base,
            starts: [0, 200],
            from: 0,
            to: 1,
            deltaMs: 500,
            tailLimit: 250,
        });

        expect(result.starts).toEqual([50, 250]);
        expect(result.pushed).toEqual([]);
    });

    it('reports no move when the head limit leaves no room', () => {
        const result = nudgeWordBlock({ ...base, starts: [0, 200], from: 0, to: 1, deltaMs: -500 });

        expect(result.moved).toBe(false);
        expect(result.starts).toEqual([0, 200]);
        expect(result.pushed).toEqual([]);
    });

    it('returns a copy unchanged for a bad range or a zero delta', () => {
        const starts = [0, 200];
        expect(nudgeWordBlock({ ...base, starts, from: 2, to: 2, deltaMs: 50 }).starts).toEqual(starts);
        expect(nudgeWordBlock({ ...base, starts, from: 1, to: 0, deltaMs: 50 }).moved).toBe(false);
        expect(nudgeWordBlock({ ...base, starts, from: 0, to: 1, deltaMs: 0 }).moved).toBe(false);
    });
});
