import { describe, expect, it } from 'vitest';
import {
    ASR_MAX_HAN_PER_LINE,
    ASR_MAX_WORDS_PER_LINE,
    asrDraftChars,
    asrDraftLines,
    asrDraftLyrics,
    asrTextUnits,
    splitAsrChunkText,
} from '../../../src/utils/lyrics/asrLyrics';

// test/unit/lyrics/asrLyrics.test.ts
// M3-23 的行切分：听写只给「一个窗口一段文本」，这些纯函数决定歌词行长什么样、每行占多少秒。
// 没有模型、没有音频，所以这里的断言就是这条链路能被单测的那一半。

describe('asrTextUnits', () => {
    it('counts one Han character as a unit and a Latin word as two', () => {
        expect(asrTextUnits('我们走在回家的路上')).toBe(9);
        expect(asrTextUnits('the quick brown fox')).toBe(8);
        expect(asrTextUnits('我们 the 路')).toBe(1 + 2 + 2);
        expect(asrTextUnits('，。！')).toBe(0);
        expect(asrTextUnits('')).toBe(0);
    });
});

describe('splitAsrChunkText', () => {
    it('breaks at sentence punctuation and keeps it with the line', () => {
        expect(splitAsrChunkText('我们走在回家的路上，看着天边的晚霞。风从山那边吹过来，带着青草的味道。')).toEqual([
            '我们走在回家的路上，看着天边的晚霞。',
            '风从山那边吹过来，带着青草的味道。',
        ]);
    });

    it('only breaks at a clause mark once the line has some length', () => {
        // 短句里的逗号不该切：否则「温柔的星空，」这种半句会被切成一行。
        expect(splitAsrChunkText('温柔的星空，掩盖着你感动。')).toEqual(['温柔的星空，掩盖着你感动。']);
        const long = `${'温'.repeat(20)}，${'柔'.repeat(10)}`;
        expect(splitAsrChunkText(long)).toEqual([`${'温'.repeat(20)}，`, '柔'.repeat(10)]);
    });

    it('breaks a run without punctuation at the length limit', () => {
        const text = '一'.repeat(ASR_MAX_HAN_PER_LINE * 2 + 3);
        const lines = splitAsrChunkText(text);
        expect(lines).toHaveLength(3);
        expect(lines[0]).toHaveLength(ASR_MAX_HAN_PER_LINE);
        expect(lines[1]).toHaveLength(ASR_MAX_HAN_PER_LINE);
        expect(lines[2]).toHaveLength(3);
    });

    it('never cuts a Latin word in half', () => {
        const words = Array.from({ length: 24 }, (_, index) => `word${index}`);
        const lines = splitAsrChunkText(words.join(' '));
        expect(lines.length).toBeGreaterThan(1);
        for (const line of lines) {
            for (const word of line.split(' ')) expect(word).toMatch(/^word\d+$/);
            expect(line.split(' ').length).toBeLessThanOrEqual(ASR_MAX_WORDS_PER_LINE);
        }
    });

    it('drops empty windows and normalises whitespace', () => {
        expect(splitAsrChunkText('')).toEqual([]);
        expect(splitAsrChunkText('   ')).toEqual([]);
        expect(splitAsrChunkText('hello    world')).toEqual(['hello world']);
    });

    it('treats a full-width question or exclamation as a line end', () => {
        expect(splitAsrChunkText('你还记得吗？我记得。')).toEqual(['你还记得吗？', '我记得。']);
    });
});

describe('asrDraftLines', () => {
    it('gives each line the share of the window its text deserves, and covers the window', () => {
        const chunks = [{ startSec: 10, endSec: 14, text: '一二三四五六七八九十。短句。' }];
        const lines = asrDraftLines(chunks);
        expect(lines.map(line => line.fullText)).toEqual(['一二三四五六七八九十。', '短句。']);
        expect(lines[0].startTime).toBe(10);
        // 长行分到的时间必须多于短行，且最后一行收在窗口末尾。
        expect(lines[0].endTime - lines[0].startTime).toBeGreaterThan(lines[1].endTime - lines[1].startTime);
        expect(lines[lines.length - 1].endTime).toBe(14);
        for (const line of lines) {
            expect(line.endTime).toBeGreaterThan(line.startTime);
            expect(line.words.length).toBeGreaterThan(0);
        }
    });

    it('keeps lines monotonic across windows and at millisecond precision', () => {
        const chunks = [
            { startSec: 0, endSec: 25, text: '第一句。第二句。' },
            { startSec: 24, endSec: 49, text: '第三句。第四句。' },
        ];
        const lines = asrDraftLines(chunks);
        for (let index = 1; index < lines.length; index += 1) {
            expect(lines[index].startTime).toBeGreaterThanOrEqual(lines[index - 1].endTime - 0.001);
        }
        for (const line of lines) {
            expect(line.startTime).toBe(Math.round(line.startTime * 1000) / 1000);
            expect(line.endTime).toBe(Math.round(line.endTime * 1000) / 1000);
        }
    });

    it('skips windows with no text at all', () => {
        const lines = asrDraftLines([
            { startSec: 0, endSec: 10, text: '有词。' },
            { startSec: 10, endSec: 20, text: '' },
        ]);
        expect(lines.map(line => line.fullText)).toEqual(['有词。']);
    });

    it('does not claim word-by-word timing: these are estimates', () => {
        const lyrics = asrDraftLyrics([{ startSec: 0, endSec: 5, text: '一句。' }]);
        expect(lyrics.isWordByWord).toBeUndefined();
        expect(asrDraftChars(lyrics.lines)).toBe(3);
    });
});
