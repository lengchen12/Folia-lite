import { describe, expect, it } from 'vitest';
import { untimedLyricDataFromText, withPlainTextFallback } from '@/utils/lyrics/untimedLyricText';

// test/unit/lyrics/untimedLyricText.test.ts
// A payload can carry words without a timeline: the timed parsers return nothing for it, but the
// words are still readable and the timing step can measure a timeline for them.

describe('untimedLyricDataFromText', () => {
    it('turns each non-empty line into a line with no timing', () => {
        const lyrics = untimedLyricDataFromText('第一行\n\n第二行\n');

        expect(lyrics.lines.map(line => line.fullText)).toEqual(['第一行', '第二行']);
        expect(lyrics.lines.every(line => line.startTime === 0 && line.endTime === 0)).toBe(true);
        expect(lyrics.isWordByWord).toBe(false);
    });

    it('drops LRC metadata tags and the byte-order mark', () => {
        const lyrics = untimedLyricDataFromText('\uFEFF[ar:某人]\n[ti:歌名]\n[offset:0]\n实际歌词');

        expect(lyrics.lines.map(line => line.fullText)).toEqual(['实际歌词']);
    });

    it('returns no lines for whitespace only', () => {
        expect(untimedLyricDataFromText('   \n\n\t').lines).toEqual([]);
    });
});

describe('withPlainTextFallback', () => {
    it('keeps the parser answer when it read any line', async () => {
        const parsed = { lines: [{ fullText: '有时间轴', startTime: 1, endTime: 2, words: [] }], isWordByWord: false };

        const lyrics = await withPlainTextFallback(Promise.resolve(parsed), '[00:01.00]有时间轴');

        expect(lyrics).toBe(parsed);
    });

    it('falls back to the raw text when the parser returned nothing', async () => {
        const lyrics = await withPlainTextFallback(Promise.resolve({ lines: [] }), '没有时间轴的第一行\n第二行');

        expect(lyrics?.lines.map(line => line.fullText)).toEqual(['没有时间轴的第一行', '第二行']);
    });

    it('returns null when there is nothing readable', async () => {
        expect(await withPlainTextFallback(Promise.resolve(null), '   ')).toBeNull();
    });
});
