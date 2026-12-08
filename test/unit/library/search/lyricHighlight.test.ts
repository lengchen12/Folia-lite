import { describe, expect, it } from 'vitest';
import { splitLyricHighlight } from '../../../../src/library/search/lyricHighlight';

// test/unit/library/search/lyricHighlight.test.ts
// 搜索列表里的命中行高亮（M3-07）：纯函数，切片段，不碰 DOM。

const hitsOf = (segments: ReturnType<typeof splitLyricHighlight>) => segments.filter(segment => segment.hit).map(segment => segment.text);

describe('the lyric highlight segments', () => {
    it('splits on every hit and keeps the text in order', () => {
        const segments = splitLyricHighlight('we ran through the midnight rain', ['midnight', 'rain']);
        expect(segments.map(segment => segment.text).join('')).toBe('we ran through the midnight rain');
        expect(hitsOf(segments)).toEqual(['midnight', 'rain']);
        expect(segments[0]).toEqual({ text: 'we ran through the ', hit: false });
    });

    it('matches without regard to case, because the tokens are lowercased', () => {
        expect(hitsOf(splitLyricHighlight('Midnight Train', ['midnight']))).toEqual(['Midnight']);
    });

    it('prefers the longer token, so a short one cannot chop the long one up', () => {
        expect(hitsOf(splitLyricHighlight('lovely love', ['love', 'lovely']))).toEqual(['lovely', 'love']);
    });

    it('leaves the line whole when the query has no tokens', () => {
        expect(splitLyricHighlight('anything at all', [])).toEqual([{ text: 'anything at all', hit: false }]);
    });

    it('treats regex characters in a token as plain text', () => {
        expect(hitsOf(splitLyricHighlight('a (live) take', ['(live)']))).toEqual(['(live)']);
    });

    it('handles an empty line', () => {
        expect(splitLyricHighlight('', ['x'])).toEqual([{ text: '', hit: false }]);
    });
});
