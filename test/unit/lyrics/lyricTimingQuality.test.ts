import { describe, expect, it } from 'vitest';
import { MIN_LINE_MS, assessLineTimings } from '../../../src/utils/lyrics/lyricTimingQuality';

const line = (startMs: number, endMs: number) => ({ startMs, endMs });

describe('assessLineTimings', () => {
    it('accepts an ordered timeline inside the song', () => {
        const result = assessLineTimings([line(1000, 2500), line(2500, 4000)], 240_000);
        expect(result.status).toBe('ok');
        expect(result.issues).toEqual([]);
    });

    it('flags negative timestamps as fatal to the line', () => {
        const result = assessLineTimings([line(-10, 500)], 240_000);
        expect(result.issues).toEqual([{ kind: 'negative', line: 0 }]);
    });

    it('flags a line whose end precedes its start', () => {
        const result = assessLineTimings([line(5000, 4000)], 240_000);
        expect(result.issues).toEqual([{ kind: 'zero-length', line: 0 }]);
    });

    it('flags a zero-length line as crowded', () => {
        const result = assessLineTimings([line(5000, 5000)], 240_000);
        expect(result.issues.map(issue => issue.kind)).toContain('crowded');
    });

    it('flags a line squeezed below the minimum length', () => {
        const result = assessLineTimings([line(5000, 5000 + MIN_LINE_MS - 1)], 240_000);
        expect(result.issues.map(issue => issue.kind)).toContain('crowded');
    });

    it('flags lines that start after the song ends', () => {
        const result = assessLineTimings([line(240_500, 241_000)], 240_000);
        expect(result.issues.map(issue => issue.kind)).toContain('beyond-duration');
    });

    it('skips the duration rule when the length is unknown', () => {
        const result = assessLineTimings([line(10_000_000, 10_001_000)], 0);
        expect(result.status).toBe('ok');
    });

    it('flags a start that moves backwards', () => {
        const result = assessLineTimings([line(9000, 9500), line(8000, 8800)], 240_000);
        expect(result.issues.map(issue => issue.kind)).toEqual(
            expect.arrayContaining(['backwards', 'overlap']),
        );
    });

    it('flag order follows the line index', () => {
        const result = assessLineTimings(
            [line(1000, 2000), line(1500, 1800), line(3000, 3000)],
            240_000,
        );
        expect(result.issues).toEqual([
            { kind: 'overlap', line: 1 },
            { kind: 'crowded', line: 2 },
        ]);
    });
});
