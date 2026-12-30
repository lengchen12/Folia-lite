import { describe, expect, it } from 'vitest';
import type { Line, LyricData } from '../../../src/types';
import {
    buildFoliaLyricDocument,
    parseFoliaLyricDocument,
    serializeFoliaLyricDocument,
} from '../../../src/utils/lyrics/foliaLyricDocument';
import { applyDraftEditsPreservingWords, readDraftLines, reviseDraftFia, swapTranslationLines, writeLineShifts, writeLineTimings, writeWordTimings } from '../../../src/utils/lyrics/lyricsDraftEdit';

const line = (text: string, start: number, end: number): Line => ({
    fullText: text,
    startTime: start,
    endTime: end,
    words: [{ text, startTime: start, endTime: end }],
});

const draft = (lyrics: LyricData): string => serializeFoliaLyricDocument(
    buildFoliaLyricDocument(lyrics, { source: 'asr', song: { title: 'Song', artist: 'Someone' } }),
);

const threeLines = draft({
    lines: [line('one', 0, 2), line('two', 2, 4), line('three', 4, 6)],
});

const textsOf = (fia: string): string[] => (parseFoliaLyricDocument(fia)?.lines ?? []).map(entry => entry.fullText);

describe('readDraftLines', () => {
    it('reads the line texts with millisecond times', () => {
        expect(readDraftLines(threeLines)).toEqual([
            { index: 0, text: 'one', startMs: 0, endMs: 2000, words: [{ text: 'one', startMs: 0, endMs: 2000 }] },
            { index: 1, text: 'two', startMs: 2000, endMs: 4000, words: [{ text: 'two', startMs: 2000, endMs: 4000 }] },
            { index: 2, text: 'three', startMs: 4000, endMs: 6000, words: [{ text: 'three', startMs: 4000, endMs: 6000 }] },
        ]);
    });

    it('returns nothing for text that is not a document', () => {
        expect(readDraftLines('not json')).toEqual([]);
    });

    // 逐字时间是这一页唯一要「看见」的东西：读不出来，界面上就永远只有行。
    it('carries the per-word timings as milliseconds', () => {
        const worded = draft({
            lines: [{
                fullText: '甲乙',
                startTime: 1,
                endTime: 3,
                words: [
                    { text: '甲', startTime: 1, endTime: 1.8 },
                    { text: '乙', startTime: 1.8, endTime: 3 },
                ],
            }],
        });
        expect(readDraftLines(worded)[0].words).toEqual([
            { text: '甲', startMs: 1000, endMs: 1800 },
            { text: '乙', startMs: 1800, endMs: 3000 },
        ]);
    });

    it('leaves words undefined for a line that is timed as a whole', () => {
        const plain = draft({ lines: [{ fullText: '整行', startTime: 0, endTime: 2, words: [] }] });
        expect(readDraftLines(plain)[0].words).toBeUndefined();
    });
});

describe('reviseDraftFia', () => {
    it('rewrites one line and keeps the rest', () => {
        const next = reviseDraftFia(threeLines, new Map([[1, 'TWO words']]), new Set(), new Set());
        expect(next).not.toBeNull();
        expect(textsOf(next as string)).toEqual(['one', 'TWO words', 'three']);
    });

    it('deletes a line', () => {
        const next = reviseDraftFia(threeLines, new Map(), new Set([1]), new Set());
        expect(textsOf(next as string)).toEqual(['one', 'three']);
    });

    it('merges a line into the next one and keeps the later end time', () => {
        const next = reviseDraftFia(threeLines, new Map(), new Set(), new Set([0]));
        const lyrics = parseFoliaLyricDocument(next as string);
        expect(textsOf(next as string)).toEqual(['one two', 'three']);
        expect(lyrics?.lines[0].endTime).toBe(4);
    });

    it('keeps the asr source on the document', () => {
        const next = reviseDraftFia(threeLines, new Map([[0, 'ONE']]), new Set(), new Set());
        expect(JSON.parse(next as string).source).toBe('asr');
    });

    it('drops word timing after an edit so glyphs cannot be misplaced', () => {
        const next = reviseDraftFia(threeLines, new Map([[0, 'ONE']]), new Set(), new Set());
        expect(parseFoliaLyricDocument(next as string)?.isWordByWord).toBe(false);
    });

    it('returns null when every line is deleted', () => {
        expect(reviseDraftFia(threeLines, new Map(), new Set([0, 1, 2]), new Set())).toBeNull();
    });
});

describe('writeLineTimings', () => {
    it('writes both ends of a line and keeps the text', () => {
        const next = writeLineTimings(threeLines, new Map([[1, { startMs: 2100, endMs: 3900 }]]));
        const lines = readDraftLines(next as string);
        expect(lines.map(entry => entry.text)).toEqual(['one', 'two', 'three']);
        expect(lines[1]).toEqual({
            index: 1,
            text: 'two',
            startMs: 2100,
            endMs: 3900,
            // 写回行时间时逐字退化成「整行一个词」，界面照样能画，只是粗。
            words: [{ text: 'two', startMs: 2100, endMs: 3900 }],
        });
    });

    it('never lets a start fall before the previous line', () => {
        const next = writeLineTimings(threeLines, new Map([[2, { startMs: 0, endMs: 1000 }]]));
        const lines = readDraftLines(next as string);
        expect(lines[2].startMs).toBeGreaterThanOrEqual(lines[1].startMs);
    });

    it('keeps an end at least fifty milliseconds after the start', () => {
        const next = writeLineTimings(threeLines, new Map([[0, { startMs: 1000, endMs: 900 }]]));
        expect(readDraftLines(next as string)[0].endMs).toBe(1050);
    });

    it('drops word timing and keeps the source', () => {
        const next = writeLineTimings(threeLines, new Map([[0, { startMs: 100, endMs: 900 }]]));
        expect(parseFoliaLyricDocument(next as string)?.isWordByWord).toBe(false);
        expect(JSON.parse(next as string).source).toBe('asr');
    });

    it('ignores an empty change set and unparseable text', () => {
        expect(writeLineTimings(threeLines, new Map())).toBeNull();
        expect(writeLineTimings('not json', new Map([[0, { startMs: 0, endMs: 1 }]]))).toBeNull();
    });
});

// 上下键挪一行时必须把这一行的字一起挪：否则每按一次，逐字就退化成「整行一个词」。
describe('writeLineShifts', () => {
    const worded = draft({
        lines: [{
            fullText: '甲乙',
            startTime: 1,
            endTime: 3,
            words: [
                { text: '甲', startTime: 1, endTime: 1.8 },
                { text: '乙', startTime: 1.8, endTime: 3 },
            ],
        }, line('下一行', 4, 6)],
    });

    it('moves the words by the same amount as the line', () => {
        const next = writeLineShifts(worded, new Map([[0, 1500]]));
        expect(readDraftLines(next as string)[0].words).toEqual([
            { text: '甲', startMs: 1500, endMs: 2300 },
            { text: '乙', startMs: 2300, endMs: 3500 },
        ]);
    });

    it('keeps the document word-by-word when the lines still have several words', () => {
        const next = writeLineShifts(worded, new Map([[0, 1200]]));
        expect(parseFoliaLyricDocument(next as string)?.isWordByWord).toBe(true);
    });

    it('keeps the row order: a start can never fall before the line above', () => {
        const next = writeLineShifts(threeLines, new Map([[1, 0]]));
        const lines = readDraftLines(next as string);
        expect(lines[1].startMs).toBe(lines[0].startMs);
    });

    it('gives a whole-line row one word so the strip still draws', () => {
        const next = writeLineShifts(threeLines, new Map([[2, 4200]]));
        const lines = readDraftLines(next as string);
        // 整行搬走时行时长跟着走：起点 +200，终点也从 6000 到 6200，字不会伸出行外。
        expect(lines[2].startMs).toBe(4200);
        expect(lines[2].endMs).toBe(6200);
        expect(lines[2].words).toEqual([{ text: 'three', startMs: 4200, endMs: 6200 }]);
    });

    it('ignores an empty change set and unparseable text', () => {
        expect(writeLineShifts(threeLines, new Map())).toBeNull();
        expect(writeLineShifts('not json', new Map([[0, 100]]))).toBeNull();
    });
});

describe('writeWordTimings', () => {
    const twoWords = draft({
        lines: [{
            fullText: '甲乙',
            startTime: 1,
            endTime: 3,
            words: [
                { text: '甲', startTime: 1, endTime: 1.8 },
                { text: '乙', startTime: 1.8, endTime: 3 },
            ],
        }, line('第二行', 4, 6)],
    });

    it('writes the words and lets the line follow them', () => {
        const next = writeWordTimings(twoWords, new Map([[
            0,
            [
                { text: '甲', startMs: 1200, endMs: 2000 },
                { text: '乙', startMs: 2000, endMs: 3100 },
            ],
        ]]));
        const lines = readDraftLines(next as string);
        expect(lines[0].words).toEqual([
            { text: '甲', startMs: 1200, endMs: 2000 },
            { text: '乙', startMs: 2000, endMs: 3100 },
        ]);
        expect(lines[0].startMs).toBe(1200);
        expect(lines[0].endMs).toBe(3100);
    });

    it('keeps the words monotonic instead of reordering them', () => {
        const next = writeWordTimings(twoWords, new Map([[
            0,
            [
                { text: '甲', startMs: 1200, endMs: 2000 },
                // 乙 要求从 1500 开始，但甲已经占到 2000：起点夹到 2000，时长（1100）保留。
                { text: '乙', startMs: 1500, endMs: 2600 },
            ],
        ]]));
        expect(readDraftLines(next as string)[0].words).toEqual([
            { text: '甲', startMs: 1200, endMs: 2000 },
            { text: '乙', startMs: 2000, endMs: 3100 },
        ]);
    });

    it('keeps a word at least forty milliseconds long', () => {
        const next = writeWordTimings(twoWords, new Map([[
            0,
            [{ text: '甲', startMs: 1000, endMs: 1000 }],
        ]]));
        expect(readDraftLines(next as string)[0].words).toEqual([{ text: '甲', startMs: 1000, endMs: 1040 }]);
    });

    it('leaves lines that were not updated alone', () => {
        const next = writeWordTimings(twoWords, new Map([[
            0,
            [{ text: '甲', startMs: 1000, endMs: 2000 }],
        ]]));
        expect(readDraftLines(next as string)[1]).toEqual({
            index: 1,
            text: '第二行',
            startMs: 4000,
            endMs: 6000,
            words: [{ text: '第二行', startMs: 4000, endMs: 6000 }],
        });
    });

    it('ignores an empty change set and unknown line indexes', () => {
        expect(writeWordTimings(twoWords, new Map())).toBeNull();
        expect(writeWordTimings(twoWords, new Map([[9, [{ text: 'x', startMs: 0, endMs: 100 }]]]))).toBeNull();
    });
});
describe('applyDraftEditsPreservingWords', () => {
    const wordedDraft = draft({
        lines: [
            {
                fullText: '甲乙',
                startTime: 1,
                endTime: 3,
                words: [
                    { text: '甲', startTime: 1, endTime: 1.8 },
                    { text: '乙', startTime: 1.8, endTime: 3 },
                ],
            },
            line('整行', 3, 5),
        ],
    });

    it('writes a translation without touching the word timings', () => {
        const next = applyDraftEditsPreservingWords(wordedDraft, {
            translations: new Map([[1, '整行译文']]),
        });
        expect(parseFoliaLyricDocument(next as string)?.lines[1].translation).toBe('整行译文');
        expect(readDraftLines(next as string)[0].words).toEqual([
            { text: '甲', startMs: 1000, endMs: 1800 },
            { text: '乙', startMs: 1800, endMs: 3000 },
        ]);
    });

    it('edits a source line while keeping its translation and untouched lines', () => {
        const source = draft({
            lines: [
                { ...line('水面に散った 琥珀の枯れ叶を', 0, 2), translation: '若能抵达你身边' },
                line('月の雫を 左手に', 2, 4),
            ],
        });
        const next = applyDraftEditsPreservingWords(source, { texts: new Map([[0, '水面に散った 琥珀の枯れ葉を']]) });
        const lines = parseFoliaLyricDocument(next as string)?.lines ?? [];
        expect(lines[0].fullText).toBe('水面に散った 琥珀の枯れ葉を');
        expect(lines[0].translation).toBe('若能抵达你身边');
        expect(lines[1].fullText).toBe('月の雫を 左手に');
    });

    // 保留行内 words 却把文档级 isWordByWord 写成 false，下游会把它当行级稿（审计 P3）。
    it('keeps the document word-by-word flag when the words survive', () => {
        const next = applyDraftEditsPreservingWords(wordedDraft, {
            translations: new Map([[0, '译文']]),
        });
        expect(parseFoliaLyricDocument(next as string)?.isWordByWord).toBe(true);
    });
});

describe('swapTranslationLines', () => {
    it('swaps text and translation for the lines that have one', () => {
        const source = draft({
            lines: [
                { ...line('Every night in my dreams', 0, 2), translation: '每个夜晚' },
                line('no translation here', 2, 4),
            ],
        });
        const swapped = swapTranslationLines(source);
        expect(swapped).not.toBeNull();
        const lines = parseFoliaLyricDocument(swapped ?? '')?.lines ?? [];
        expect(lines[0].fullText).toBe('每个夜晚');
        expect(lines[0].translation).toBe('Every night in my dreams');
        expect(lines[1].fullText).toBe('no translation here');
        expect(lines[1].translation).toBeUndefined();
    });

    it('returns null when no line has a translation', () => {
        expect(swapTranslationLines(threeLines)).toBeNull();
    });

    it('swaps back to the original when run twice', () => {
        const source = draft({ lines: [{ ...line('Every night in my dreams', 0, 2), translation: '每个夜晚' }] });
        const once = swapTranslationLines(source) ?? '';
        const twice = swapTranslationLines(once) ?? '';
        expect(textsOf(twice)).toEqual(['Every night in my dreams']);
        expect((parseFoliaLyricDocument(twice)?.lines ?? [])[0].translation).toBe('每个夜晚');
    });
});
