import { describe, expect, it } from 'vitest';
import { diffLyrics, formatLyricsDiff } from '../../../src/utils/lyrics/lyricsDraftDiff';

describe('diffLyrics', () => {
    it('treats a song with no lyrics as a fresh write', () => {
        expect(diffLyrics(null, ['a', 'b', 'c'])).toEqual({ added: 3, removed: 0, changed: 0, fresh: true });
    });

    it('reports nothing when the draft repeats the current lines', () => {
        expect(diffLyrics(['a', 'b'], ['a', 'b'])).toEqual({ added: 0, removed: 0, changed: 0, fresh: false });
    });

    it('counts appended lines as added', () => {
        expect(diffLyrics(['a', 'b'], ['a', 'b', 'c', 'd'])).toMatchObject({ added: 2, removed: 0, fresh: false });
    });

    it('counts dropped lines as removed', () => {
        expect(diffLyrics(['a', 'b', 'c'], ['a'])).toMatchObject({ added: 0, removed: 2 });
    });

    it('counts rewritten lines at the same position', () => {
        expect(diffLyrics(['a', 'b', 'c'], ['a', 'B', 'c'])).toMatchObject({ changed: 1, added: 0, removed: 0 });
    });

    it('ignores blank lines and collapses whitespace on both sides', () => {
        expect(diffLyrics(['  a  ', '', 'b'], ['a', 'b'])).toEqual({ added: 0, removed: 0, changed: 0, fresh: false });
    });

    it('does not call an empty draft fresh', () => {
        expect(diffLyrics(null, [])).toEqual({ added: 0, removed: 0, changed: 0, fresh: false });
    });
});

describe('formatLyricsDiff', () => {
    it('shows only additions for a fresh write', () => {
        expect(formatLyricsDiff({ added: 12, removed: 0, changed: 0, fresh: true })).toBe('+12');
    });

    it('shows additions, removals and rewrites for a replacement', () => {
        expect(formatLyricsDiff({ added: 12, removed: 3, changed: 5, fresh: false })).toBe('+12 −3 ~5');
    });
});
