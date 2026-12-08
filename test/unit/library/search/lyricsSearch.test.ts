import { describe, expect, it } from 'vitest';
import {
    LYRICS_SEARCH_MAX_LINES,
    LYRICS_SEARCH_MAX_SONGS,
    matchLyricLines,
    runLyricsSearchScan,
    searchLyrics,
    stripLyricMarkup,
    type LyricsSearchInput,
} from '../../../../src/library/search/lyricsSearch';

const song = (songId: string, text: string | null): LyricsSearchInput => ({ songId, text });

describe('lyrics search: stripping the markup', () => {
    it('drops lrc metadata tags and keeps the line times', () => {
        const lines = stripLyricMarkup([
            '[ti:Some Song]',
            '[ar:Somebody]',
            '[offset:+120]',
            '[00:12.30]first line',
            '[01:05.500]second line',
        ].join('\n'));

        expect(lines).toEqual([
            { text: 'first line', startTime: 12.3 },
            { text: 'second line', startTime: 65.5 },
        ]);
    });

    it('strips enhanced-lrc word tags and keeps the line start', () => {
        const lines = stripLyricMarkup('[00:10.00]<00:10.00>Hel<00:10.40>lo <00:10.90>world<00:11.50>');

        expect(lines).toEqual([{ text: 'Hello world', startTime: 10 }]);
    });

    it('strips qrc, yrc and krc per-character tags', () => {
        expect(stripLyricMarkup('[1234,2500]一(1234,400)二(1634,400)三(2034,400)')).toEqual([
            { text: '一二三', startTime: 1.234 },
        ]);
        expect(stripLyricMarkup('[2500,1200](2500,300,0)你(2800,300,0)好(3100,300,0)')).toEqual([
            { text: '你好', startTime: 2.5 },
        ]);
        expect(stripLyricMarkup('[3000,900]再<3000,300,0>见<3300,300,0>')).toEqual([
            { text: '再见', startTime: 3 },
        ]);
    });

    it('strips ttml markup, vtt timings and entities', () => {
        const ttml = stripLyricMarkup([
            '<p begin="00:00:05.000" end="00:00:08.000">Tom &amp; Jerry</p>',
        ].join('\n'));
        expect(ttml).toEqual([{ text: 'Tom & Jerry', startTime: null }]);

        const vtt = stripLyricMarkup([
            'WEBVTT',
            '',
            '00:00:01.000 --> 00:00:04.000 align:start',
            'a line',
            '',
            'NOTE this is a comment',
            'another line',
        ].join('\n'));
        expect(vtt).toEqual([
            { text: 'a line', startTime: null },
            { text: 'another line', startTime: null },
        ]);
    });

    it('keeps the plain text of a line that has no tags', () => {
        expect(stripLyricMarkup('nothing to strip\nexcept this')).toEqual([
            { text: 'nothing to strip', startTime: null },
            { text: 'except this', startTime: null },
        ]);
    });
});

describe('lyrics search: matching one song', () => {
    const lines = stripLyricMarkup([
        '[00:01.00]夜色落在窗前',
        '[00:05.00]想起了你的名字',
        '[00:09.00]窗前又是一年',
    ].join('\n'));

    it('needs every token somewhere in the song', () => {
        expect(matchLyricLines(lines, ['窗前', '名字'])).not.toBeNull();
        expect(matchLyricLines(lines, ['窗前', '月亮'])).toBeNull();
    });

    it('reports the matched lines with their times, strongest first', () => {
        const match = matchLyricLines(lines, ['窗前']);
        expect(match?.hitCount).toBe(2);
        expect(match?.lines).toEqual([
            { text: '夜色落在窗前', startTime: 1 },
            { text: '窗前又是一年', startTime: 9 },
        ]);
    });

    it('counts a line holding the whole query as a strong hit', () => {
        const match = matchLyricLines(lines, ['想起', '名字']);
        expect(match?.strongHitCount).toBe(1);
        expect(match?.lines).toHaveLength(1);
        expect(match?.lines[0]?.text).toBe('想起了你的名字');
    });

    it('keeps at most two lines and returns them in file order', () => {
        const more = stripLyricMarkup([
            '[00:03.00]爱',
            '[00:02.00]爱',
            '[00:01.00]爱',
        ].join('\n'));
        const match = matchLyricLines(more, ['爱']);
        expect(match?.hitCount).toBe(3);
        expect(match?.lines).toHaveLength(LYRICS_SEARCH_MAX_LINES);
        expect(match?.lines.map(line => line.startTime)).toEqual([1, 2]);
    });

    it('matches through case and width differences', () => {
        const latin = stripLyricMarkup('Ｈｅｌｌｏ Ａｇａｉｎ');
        expect(matchLyricLines(latin, ['hello again'])).not.toBeNull();
    });

    it('returns null for an empty song or an empty query', () => {
        expect(matchLyricLines([], ['爱'])).toBeNull();
        expect(matchLyricLines(lines, [])).toBeNull();
    });
});

describe('lyrics search: the whole scan', () => {
    const songs = [
        song('1', '[00:01.00]月光落在窗台'),
        song('2', '[00:02.00]月光下的人'),
        song('3', '月光'),
        song('4', null),
        song('5', '没有关系'),
    ];

    it('skips songs without lyrics and songs that do not match', () => {
        const results = searchLyrics(songs, '月光');
        expect(results.map(result => result.songId).sort()).toEqual(['1', '2', '3']);
    });

    it('orders a one-line hit before a song that only has the same words on separate lines', () => {
        const split = song('6', ['[00:01.00]月光', '[00:02.00]落在窗台'].join('\n'));
        const results = searchLyrics([split, ...songs], '月光 窗台');
        // The split song holds both tokens but never on one line; the single line does, so it wins.
        expect(results[0]?.songId).toBe('1');
        expect(results.map(result => result.songId)).toContain('6');
    });

    it('returns nothing below two characters', () => {
        expect(searchLyrics(songs, '月')).toEqual([]);
        expect(searchLyrics(songs, '  ')).toEqual([]);
    });

    it('caps the list and reports how many matched before the cap', () => {
        const many = Array.from({ length: LYRICS_SEARCH_MAX_SONGS + 7 }, (_, index) => (
            song(String(index + 1).padStart(3, '0'), '同一句歌词')
        ));
        const scan = runLyricsSearchScan(many, '同一句');
        expect(scan.results).toHaveLength(LYRICS_SEARCH_MAX_SONGS);
        expect(scan.matched).toBe(LYRICS_SEARCH_MAX_SONGS + 7);
        expect(scan.scanned).toBe(LYRICS_SEARCH_MAX_SONGS + 7);
    });

    it('counts only the songs that actually carried lyric text', () => {
        const scan = runLyricsSearchScan(songs, '月光');
        expect(scan.scanned).toBe(4);
        expect(scan.matched).toBe(3);
    });

    it('is case and width insensitive across a whole library', () => {
        const mixed = [song('10', 'ＳＵＤＤＥＮＬＹ'), song('11', 'suddenly')];
        expect(searchLyrics(mixed, 'Suddenly').map(result => result.songId).sort()).toEqual(['10', '11']);
    });
});
