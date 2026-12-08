import { describe, expect, it } from 'vitest';
import { activeLineIndexAt, formatTestClock } from '../../../src/components/lyrics-workspace/testTiming';
import type { EditableDraftLine } from '../../../src/utils/lyrics/lyricsDraftEdit';

const line = (index: number, startMs: number): EditableDraftLine => ({
    index,
    text: `line ${index}`,
    startMs,
    endMs: startMs + 2000,
});

describe('testTiming', () => {
    describe('formatTestClock', () => {
        it('writes milliseconds as m:ss', () => {
            expect(formatTestClock(0)).toBe('--:--');
            expect(formatTestClock(61_000)).toBe('1:01');
            expect(formatTestClock(9_000)).toBe('0:09');
            expect(formatTestClock(3_599_000)).toBe('59:59');
        });

        it('shows a dash for values that cannot be timed', () => {
            expect(formatTestClock(-5)).toBe('--:--');
            expect(formatTestClock(Number.NaN)).toBe('--:--');
        });
    });

    describe('activeLineIndexAt', () => {
        const lines = [line(0, 1000), line(1, 4000), line(2, 9000)];

        it('lights nothing before the first line starts', () => {
            expect(activeLineIndexAt(lines, 0)).toBe(-1);
            expect(activeLineIndexAt(lines, 0.999)).toBe(-1);
        });

        it('lights a line at the exact moment it starts', () => {
            expect(activeLineIndexAt(lines, 1)).toBe(0);
            expect(activeLineIndexAt(lines, 4)).toBe(1);
        });

        it('keeps the previous line lit between lines', () => {
            expect(activeLineIndexAt(lines, 6.5)).toBe(1);
        });

        it('keeps the last line lit to the end of the song', () => {
            expect(activeLineIndexAt(lines, 500)).toBe(2);
        });

        it('ignores lines that have no start time yet', () => {
            const mixed = [line(0, 0), line(1, 3000), line(2, 0)];
            expect(activeLineIndexAt(mixed, 0.5)).toBe(-1);
            expect(activeLineIndexAt(mixed, 3.5)).toBe(1);
        });

        it('returns -1 when there is nothing to light', () => {
            expect(activeLineIndexAt([], 10)).toBe(-1);
            expect(activeLineIndexAt([line(0, 0), line(1, 0)], 10)).toBe(-1);
        });
    });
});
