import { describe, expect, it } from 'vitest';
import {
    advanceCursor,
    buildManualRows,
    clampOffset,
    clearRowFrom,
    deriveDraftWords,
    emptyStamps,
    retreatCursor,
    stampAt,
    stepRate,
    tokenizeManualLine,
    tokenCount,
    stampCount,
} from '../../../src/services/lyrics/manualTiming';

// src/services/lyrics/manualTiming.ts 的约定：中文一个字一个 token、字母语言一个词一个 token、
// 回车打的是起点，终点和行级时间都由后面的起点推出来。
describe('tokenizeManualLine', () => {
    it('splits Chinese into single characters', () => {
        expect(tokenizeManualLine('春风十里')).toEqual(['春', '风', '十', '里']);
    });

    it('keeps English words whole and attaches trailing punctuation', () => {
        expect(tokenizeManualLine('Hello, cruel world!')).toEqual(['Hello,', 'cruel', 'world!']);
    });

    it('keeps contractions and hyphenated words as one token', () => {
        expect(tokenizeManualLine("don't rock-and-roll")).toEqual(["don't", 'rock-and-roll']);
    });

    it('mixes scripts without splitting letters into characters', () => {
        expect(tokenizeManualLine('我爱 rock 乐')).toEqual(['我', '爱', 'rock', '乐']);
    });

    it('drops punctuation that has nothing before it and keeps the closing one', () => {
        // 行首的「没有前一个字可跟，丢掉；行尾的」跟着「好」，时间还是落在那个字上。
        expect(tokenizeManualLine('「你好」')).toEqual(['你', '好」']);
    });

    it('returns nothing for a line with no words', () => {
        expect(tokenizeManualLine('   ')).toEqual([]);
    });
});

describe('buildManualRows', () => {
    it('keeps the line index and leaves empty lines empty', () => {
        const rows = buildManualRows([
            { index: 0, text: '第一行' },
            { index: 1, text: '' },
            { index: 2, text: 'second line' },
        ]);
        expect(rows.map(row => row.tokens)).toEqual([['第', '一', '行'], [], ['second', 'line']]);
        expect(rows.map(row => row.lineIndex)).toEqual([0, 1, 2]);
        expect(emptyStamps(rows)).toEqual([[null, null, null], [], [null, null]]);
    });
});

describe('stampAt', () => {
    const rows = buildManualRows([{ index: 0, text: '春风' }]);
    const stamps = emptyStamps(rows);

    it('takes the heard time for the first token', () => {
        const result = stampAt(stamps, 0, 0, 1234);
        expect(result.value).toBe(1234);
        expect(result.clamped).toBe(false);
        expect(result.stamps[0][0]).toBe(1234);
    });

    it('pushes a token that is earlier than the one before it', () => {
        const first = stampAt(stamps, 0, 0, 1000).stamps;
        const second = stampAt(first, 0, 1, 900);
        expect(second.clamped).toBe(true);
        expect(second.value).toBe(1040);
    });

    it('does not mutate the array it was given', () => {
        const first = stampAt(stamps, 0, 0, 500).stamps;
        expect(stamps[0][0]).toBeNull();
        expect(first).not.toBe(stamps);
    });

    it('counts the stamps it has', () => {
        const first = stampAt(stamps, 0, 0, 500).stamps;
        const both = stampAt(first, 0, 1, 900).stamps;
        expect(stampCount(both)).toBe(2);
        expect(tokenCount(both)).toBe(2);
    });
});

describe('cursor movement', () => {
    const rows = buildManualRows([
        { index: 0, text: '春' },
        { index: 1, text: '' },
        { index: 2, text: 'two words' },
    ]);

    it('skips empty lines when moving forward', () => {
        expect(advanceCursor(rows, { row: 0, token: 0 })).toEqual({ row: 2, token: 0 });
    });

    it('walks within a line before changing lines', () => {
        expect(advanceCursor(rows, { row: 2, token: 0 })).toEqual({ row: 2, token: 1 });
    });

    it('returns null at the end and at the start', () => {
        expect(advanceCursor(rows, { row: 2, token: 1 })).toBeNull();
        expect(retreatCursor(rows, { row: 0, token: 0 })).toBeNull();
        expect(retreatCursor(rows, { row: 2, token: 0 })).toEqual({ row: 0, token: 0 });
    });

    it('clears from a token to the end of its line', () => {
        const rows2 = buildManualRows([{ index: 0, text: '春风十里' }]);
        let stamps = emptyStamps(rows2);
        for (let token = 0; token < 4; token += 1) stamps = stampAt(stamps, 0, token, 1000 + token * 200).stamps;
        const cleared = clearRowFrom(stamps, 0, 2);
        expect(cleared[0]).toEqual([1000, 1200, null, null]);
    });
});

describe('deriveDraftWords', () => {
    const rows = buildManualRows([
        { index: 0, text: '春 风' },
        { index: 1, text: '十 里' },
    ]);

    const stampAll = (from: number, step: number) => {
        let stamps = emptyStamps(rows);
        let at = from;
        for (const row of [0, 1]) {
            for (const token of [0, 1]) {
                stamps = stampAt(stamps, row, token, at).stamps;
                at += step;
            }
        }
        return stamps;
    };

    it('gives every word a start and pushes the line end from the next line', () => {
        const stamps = stampAll(1000, 500);
        const derived = deriveDraftWords(rows, stamps, 0, 120000);
        const first = derived.wordsByLine.get(0);
        expect(first?.map(word => word.startMs)).toEqual([1000, 1500]);
        expect(first?.map(word => word.text)).toEqual(['春', '风']);
        expect(first?.[0].endMs).toBe(1500);
        // 第二行的起点就是第一行最后一个词的终点。
        expect(first?.[1].endMs).toBe(2000);
        expect(derived.completedRows.has(0)).toBe(true);
        expect(derived.lineStarts.get(1)).toBe(2000);
    });

    it('falls back to the song duration for the last line', () => {
        const stamps = stampAll(1000, 500);
        const derived = deriveDraftWords(rows, stamps, 0, 5000);
        const last = derived.wordsByLine.get(1);
        expect(last?.[1].endMs).toBe(5000);
    });

    it('shifts every start by the offset', () => {
        const stamps = stampAll(1000, 500);
        const derived = deriveDraftWords(rows, stamps, -120, 120000);
        expect(derived.wordsByLine.get(0)?.[0].startMs).toBe(880);
    });

    it('leaves a half-stamped line alone instead of eating its words', () => {
        let stamps = emptyStamps(rows);
        stamps = stampAt(stamps, 0, 0, 1000).stamps;
        const derived = deriveDraftWords(rows, stamps, 0, 60000);
        expect(derived.wordsByLine.size).toBe(0);
        expect(derived.completedRows.size).toBe(0);
    });

    it('never lets an offset put a word before the one above it', () => {
        let stamps = emptyStamps(rows);
        stamps = stampAt(stamps, 0, 0, 1000).stamps;
        stamps = stampAt(stamps, 0, 1, 1000).stamps;
        const derived = deriveDraftWords(rows, stamps, -400, 60000);
        const words = derived.wordsByLine.get(0);
        expect(words?.[1].startMs).toBeGreaterThan(words?.[0].startMs ?? 0);
    });
});

describe('offset and rate helpers', () => {
    it('keeps the offset inside its range', () => {
        expect(clampOffset(-999)).toBe(-400);
        expect(clampOffset(999)).toBe(400);
        expect(clampOffset(Number.NaN)).toBe(0);
    });

    it('walks the rate ladder', () => {
        expect(stepRate(1, 1)).toBe(1.25);
        expect(stepRate(1, -1)).toBe(0.75);
        expect(stepRate(1.5, 1)).toBe(1.5);
        expect(stepRate(0.5, -1)).toBe(0.5);
    });
});
