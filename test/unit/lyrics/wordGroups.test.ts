import { describe, expect, it } from 'vitest';
import { groupIndexAt, groupLineWords, groupWordRange, WORD_GROUP_GAP_MS } from '@/utils/lyrics/wordGroups';

// test/unit/lyrics/wordGroups.test.ts
// Purely structural grouping of a line's word timing blocks: consecutive words whose
// end/start gap is under 40 ms came out of the same aligned word (one block per
// character), wider gaps are real word boundaries.

const word = (text: string, startTime: number, endTime: number) => ({ text, startTime, endTime });

describe('wordGroups.groupLineWords', () => {
    it('merges the characters of one word when the gaps are under 40 ms', () => {
        const groups = groupLineWords({
            fullText: '你好',
            words: [word('你', 1000, 1180), word('好', 1190, 1360)],
        });

        expect(groups).toHaveLength(1);
        expect(groups[0]).toEqual({
            text: '你好',
            words: [word('你', 1000, 1180), word('好', 1190, 1360)],
            startTime: 1000,
            endTime: 1360,
        });
    });

    it('treats a gap of exactly 40 ms as a word boundary', () => {
        const groups = groupLineWords({
            words: [word('我', 0, 500), word('们', 540, 900)],
        });

        expect(groups).toHaveLength(2);
        expect(groups.map(group => group.text)).toEqual(['我', '们']);
        expect(WORD_GROUP_GAP_MS).toBe(40);
    });

    it('gives every word its own group when the gaps are wide', () => {
        const groups = groupLineWords({
            words: [word('one', 0, 400), word('two', 800, 1200), word('three', 2000, 2400)],
        });

        expect(groups).toHaveLength(3);
        expect(groups[1]).toEqual({ text: 'two', words: [word('two', 800, 1200)], startTime: 800, endTime: 1200 });
    });

    it('keeps a single-token line as one group', () => {
        expect(groupLineWords({ words: [word('啊', 2000, 2600)] })).toEqual([
            { text: '啊', words: [word('啊', 2000, 2600)], startTime: 2000, endTime: 2600 },
        ]);
    });

    it('returns nothing for a line with no words, so callers never invent a group', () => {
        expect(groupLineWords({ fullText: '只有文本' })).toEqual([]);
        expect(groupLineWords({ words: [] })).toEqual([]);
    });

    it('merges overlapping blocks and covers the union of their times', () => {
        const groups = groupLineWords({
            words: [word('a', 100, 300), word('b', 250, 500)],
        });

        expect(groups).toHaveLength(1);
        expect(groups[0].startTime).toBe(100);
        expect(groups[0].endTime).toBe(500);
        expect(groups[0].words).toHaveLength(2);
    });

    it('does not mutate the source words array', () => {
        const words = [word('你', 0, 40), word('好', 60, 100)];
        const snapshot = JSON.parse(JSON.stringify(words)) as typeof words;

        groupLineWords({ words });

        expect(words).toEqual(snapshot);
    });
});

describe('wordGroups.groupIndexAt', () => {
    const groups = groupLineWords({
        words: [word('你', 0, 40), word('好', 50, 90), word('world', 400, 900), word('!', 910, 950)],
    });

    it('maps each word index to the group that contains it', () => {
        expect(groups).toHaveLength(2);
        expect([0, 1, 2, 3].map(index => groupIndexAt(groups, index))).toEqual([0, 0, 1, 1]);
    });

    it('returns -1 for indexes outside the line', () => {
        expect(groupIndexAt(groups, -1)).toBe(-1);
        expect(groupIndexAt(groups, 4)).toBe(-1);
        expect(groupIndexAt(groups, 1.5)).toBe(-1);
        expect(groupIndexAt([], 0)).toBe(-1);
    });
});

describe('wordGroups.groupWordRange', () => {
    const groups = groupLineWords({
        words: [word('a', 0, 10), word('b', 20, 30), word('c', 300, 330)],
    });

    it('returns the closed word-index interval of a group', () => {
        expect(groupWordRange(groups, 0)).toEqual({ from: 0, to: 1 });
        expect(groupWordRange(groups, 1)).toEqual({ from: 2, to: 2 });
    });

    it('returns null for a group index that does not exist', () => {
        expect(groupWordRange(groups, -1)).toBeNull();
        expect(groupWordRange(groups, 2)).toBeNull();
    });
});
