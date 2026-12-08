import { describe, expect, it } from 'vitest';
import type { LyricData } from '../../../src/types';
import {
    serializeKrc,
    serializePlainText,
    serializeQrc,
    serializeTtml,
    serializeVtt,
    serializeYrc,
} from '../../../src/services/lyricExport/lyricFormatSerializers';

// test/unit/lyrics/lyricFormatSerializers.test.ts
// These builders write the files other players read, so the contract is the format itself: timing
// arithmetic, relative word offsets (QRC/YRC/KRC count from the line, not the song), escaping in
// TTML, and never emitting an untimed cue at 00:00:00.

const lyrics = (): LyricData => ({
    lines: [
        {
            fullText: '第一句 <tag>',
            startTime: 1.5,
            endTime: 3.2,
            translation: 'first line',
            words: [
                { text: '第一句', startTime: 1.5, endTime: 2.4 },
                { text: '<tag>', startTime: 2.4, endTime: 3.2 },
            ],
        },
        {
            fullText: '第二句',
            startTime: 3.2,
            endTime: 5,
            words: [],
        },
        {
            // No timing: a line that cannot be placed must not become a 00:00:00 cue.
            fullText: '没有时间轴',
            startTime: 0,
            endTime: 0,
            words: [],
        },
    ],
});

const WITH_TRANSLATION = { includeTranslation: true };
const WITHOUT_TRANSLATION = { includeTranslation: false };

describe('serializeVtt', () => {
    it('writes one cue per timed line and skips untimed ones', () => {
        const text = serializeVtt(lyrics(), WITHOUT_TRANSLATION);
        expect(text.startsWith('WEBVTT')).toBe(true);
        expect(text).toContain('00:00:01.500 --> 00:00:03.200');
        expect(text).toContain('00:00:03.200 --> 00:00:05.000');
        expect(text).not.toContain('没有时间轴');
        expect(text).not.toContain('first line');
    });

    it('puts the translation inside the same cue', () => {
        const text = serializeVtt(lyrics(), WITH_TRANSLATION);
        expect(text).toContain('第一句 <tag>\nfirst line');
    });
});

describe('serializeTtml', () => {
    it('escapes text and emits word spans only when word timing exists', () => {
        const text = serializeTtml(lyrics(), { title: 'T & T', artist: 'A' }, WITHOUT_TRANSLATION);
        expect(text).toContain('<tt xmlns="http://www.w3.org/ns/ttml"');
        expect(text).toContain('<ttm:title>T &amp; T</ttm:title>');
        expect(text).toContain('<span begin="00:00:01.500" end="00:00:02.400">第一句</span>');
        expect(text).toContain('&lt;tag&gt;');
        // The second line has no words: it is one text run, not a span per character.
        expect(text).toContain('<p begin="00:00:03.200" end="00:00:05.000">第二句</p>');
    });

    it('writes the translation as a labelled run', () => {
        const text = serializeTtml(lyrics(), {}, WITH_TRANSLATION);
        expect(text).toContain('ttm:role="x-translation">first line</span>');
    });
});

describe('serializeQrc', () => {
    it('writes absolute line times and line-relative word offsets', () => {
        const text = serializeQrc(lyrics(), { title: '歌', artist: '人' }, WITHOUT_TRANSLATION);
        expect(text).toContain('[ti:歌]');
        expect(text).toContain('[ar:人]');
        // Line 1 starts at 1500 ms; word 1 is at 1500 (offset 0, 900 ms long), word 2 at 2400 (offset 900).
        expect(text).toContain('[1500,1700](0,900)第一句(900,800)<tag>');
        // A line with no word timing is written as plain text at its line offset.
        expect(text).toContain('[3200,1800]第二句');
    });

    it('appends a translation line with the same line timing', () => {
        const text = serializeQrc(lyrics(), {}, WITH_TRANSLATION);
        expect(text).toContain('[1500,1700]first line');
    });
});

describe('serializeYrc', () => {
    it('uses the reserved third field and relative word starts', () => {
        const text = serializeYrc(lyrics(), {}, WITHOUT_TRANSLATION);
        expect(text).toContain('[1500,1700](0,900,0)第一句(900,800,0)<tag>');
    });
});

describe('serializeKrc', () => {
    it('marks the format and stamps the total length', () => {
        const text = serializeKrc(lyrics(), { title: '歌' }, WITHOUT_TRANSLATION);
        expect(text.startsWith('[krc]')).toBe(true);
        expect(text).toContain('[total:5000]');
        expect(text).toContain('[1500,1700]<0,900,0>第一句<900,800,0><tag>');
    });
});

describe('serializePlainText', () => {
    it('lists the lines in order without timing', () => {
        const text = serializePlainText(lyrics(), { includeTranslation: false });
        expect(text).toBe('第一句 <tag>\n第二句\n');
    });
});
