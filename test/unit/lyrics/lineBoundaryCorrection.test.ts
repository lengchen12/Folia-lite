import { describe, expect, test } from 'vitest';
import type { Word } from '../../../src/types';
import {
    correctLineWindow,
    FALLBACK_END_TRIM_MIN_SECONDS,
    fitCorrectedLines,
    MAX_LINE_END_EXTEND_SECONDS,
    MAX_LINE_START_SHIFT_SECONDS,
    trimRejectedLineEnd,
} from '../../../src/utils/lyrics/lineBoundaryCorrection';
import type { VocalEnvelope } from '../../../src/utils/lyrics/vocalActivity';

const words = (start: number, end: number): Word[] => [
    { text: '测', startTime: start, endTime: start + 0.2 },
    { text: '试', startTime: end - 0.2, endTime: end },
];

const envelope = (levels: ReadonlyArray<number>, hop = 0.01, frame = 0.02): VocalEnvelope => ({
    hop,
    frame,
    levels: Float32Array.from(levels),
    duration: (levels.length - 1) * hop + frame,
});

describe('correctLineWindow', () => {
    test('uses the aligned words when there is no vocal envelope', () => {
        expect(correctLineWindow({ start: 1, end: 4 }, words(1.25, 3.7), null)).toEqual({
            start: 1.25,
            end: 3.7,
        });
    });

    test('snaps the start to a nearby vocal onset and trims the end to the last voiced frame', () => {
        const levels = new Array<number>(502).fill(0);
        for (let index = 120; index <= 249; index += 1) levels[index] = 1;
        expect(correctLineWindow({ start: 1, end: 4 }, words(1.28, 3.8), envelope(levels))).toEqual({
            start: 1.2,
            end: 2.51,
        });
    });

    test('rejects a start that moved farther than the allowed limit', () => {
        const start = 1 + MAX_LINE_START_SHIFT_SECONDS + 0.01;
        expect(correctLineWindow({ start: 1, end: 5 }, words(start, 4), null)).toBeNull();
    });

    test('rejects an end that extends past the padded original window', () => {
        const end = 4 + MAX_LINE_END_EXTEND_SECONDS + 0.01;
        expect(correctLineWindow({ start: 1, end: 4 }, words(1.2, end), null)).toBeNull();
    });

    test('clamps a small end extension back to the original line end', () => {
        expect(correctLineWindow({ start: 1, end: 4 }, words(1.2, 4.2), null)).toEqual({
            start: 1.2,
            end: 4,
        });
    });

    test('rejects a collapsed window or missing/garbage words', () => {
        expect(correctLineWindow({ start: 1, end: 4 }, null, null)).toBeNull();
        expect(correctLineWindow({ start: 1, end: 4 }, words(3.5, 3.55), null)).toBeNull();
        expect(correctLineWindow({ start: 4, end: 4 }, words(4, 5), null)).toBeNull();
        expect(correctLineWindow({ start: 1, end: 4 }, [
            { text: '测', startTime: Number.NaN, endTime: 2 },
        ], null)).toBeNull();
    });

    test('keeps a sane correction when the envelope has no usable onset or end', () => {
        const silent = envelope(new Array<number>(502).fill(0));
        expect(correctLineWindow({ start: 1, end: 4 }, words(1.2, 3.6), silent)).toEqual({
            start: 1.2,
            end: 3.6,
        });
    });
});

describe('fitCorrectedLines', () => {
    test('enforces monotonic line boundaries with a gap and keeps untouched neighbors', () => {
        const fitted = fitCorrectedLines([
            { start: 0, end: 2, corrected: { start: 0.2, end: 1.8 } },
            { start: 2, end: 4, corrected: { start: 1.8, end: 3.8 } },
            { start: 4, end: 6, corrected: { start: 3.9, end: 5.8 } },
            { start: 7, end: 9, corrected: null },
        ]);
        expect(fitted).toEqual([
            { start: 0.2, end: 1.8 },
            { start: 1.88, end: 3.8 },
            { start: 3.9, end: 5.8 },
            null,
        ]);
    });

    test('rejects a corrected line that cannot fit before the next line', () => {
        const fitted = fitCorrectedLines([
            { start: 1.9, end: 2, corrected: { start: 1.95, end: 2.5 } },
            { start: 2, end: 3, corrected: null },
        ]);
        expect(fitted).toEqual([null, null]);
    });

    test('clamps an end before the next line when the gap still leaves room', () => {
        const fitted = fitCorrectedLines([
            { start: 0, end: 2, corrected: { start: 0.1, end: 2.2 } },
            { start: 2, end: 4, corrected: null },
        ]);
        expect(fitted).toEqual([{ start: 0.1, end: 1.92 }, null]);
    });
});

describe('trimRejectedLineEnd', () => {
    test('trims a substantial silent tail from a rejected line', () => {
        const levels = new Array<number>(452).fill(0);
        for (let index = 0; index <= 99; index += 1) levels[index] = 1;
        const trimmed = trimRejectedLineEnd({ start: 0, end: 4.5 }, envelope(levels));
        expect(trimmed).not.toBeNull();
        expect(trimmed!).toBeCloseTo(1.01, 2);
        expect(4.5 - (trimmed ?? 4.5)).toBeGreaterThanOrEqual(FALLBACK_END_TRIM_MIN_SECONDS);
    });

    test('leaves a nearly accurate end untouched', () => {
        const levels = new Array<number>(452).fill(0);
        for (let index = 0; index <= 119; index += 1) levels[index] = 1;
        expect(trimRejectedLineEnd({ start: 0, end: 1.25 }, envelope(levels))).toBeNull();
    });

    test('does not trim past the next line start and needs an envelope', () => {
        const levels = new Array<number>(452).fill(0);
        for (let index = 0; index <= 99; index += 1) levels[index] = 1;
        expect(trimRejectedLineEnd({ start: 0, end: 4.5 }, null)).toBeNull();
        expect(trimRejectedLineEnd({ start: 0, end: 4.5 }, envelope(levels), 0.5)).toBe(0.42);
    });
});
