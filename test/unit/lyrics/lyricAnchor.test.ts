import { describe, expect, it } from 'vitest';
import { resolveAnchorLine, type LyricAnchor } from '../../../src/services/lyrics/lyricAnchor';

// The stored anchor is a line of text, not a number: the line number is a hint that an edit above the
// anchor invalidates. These cases are the ones a draft goes through - reordering, a repeated chorus,
// deleting the marked line - and each has one right answer.

const lines = (...texts: string[]) => texts.map((text, index) => ({ index, text }));

const anchor = (lineIndex: number, text: string): LyricAnchor => ({ lineIndex, text });

describe('resolveAnchorLine', () => {
    it('finds the same line when nothing moved', () => {
        expect(resolveAnchorLine(anchor(1, 'second'), lines('first', 'second', 'third'))).toBe(1);
    });

    it('follows the text when lines were inserted above it', () => {
        // The mark said index 1; an edit added two lines, so the same words are now at index 3.
        expect(resolveAnchorLine(anchor(1, 'second'), lines('a', 'b', 'c', 'second', 'third'))).toBe(3);
    });

    it('picks the occurrence nearest the old index in a repeated chorus line', () => {
        // Same words twice; the listener marked the first one, and "nearest" must not jump to the second.
        const repeated = lines('verse', 'chorus', 'verse', 'chorus');
        expect(resolveAnchorLine(anchor(1, 'chorus'), repeated)).toBe(1);
        expect(resolveAnchorLine(anchor(3, 'chorus'), repeated)).toBe(3);
    });

    it('returns null when the marked line is gone', () => {
        expect(resolveAnchorLine(anchor(1, 'deleted line'), lines('first', 'second'))).toBeNull();
    });

    it('returns null for a missing, empty or whitespace-only anchor', () => {
        expect(resolveAnchorLine(null, lines('first'))).toBeNull();
        expect(resolveAnchorLine(anchor(0, '   '), lines('first'))).toBeNull();
    });

    it('compares trimmed text so a stray space does not lose the mark', () => {
        expect(resolveAnchorLine(anchor(0, '  first  '), lines(' first ', 'second'))).toBe(0);
    });
});
