import type { TextTimingLine } from '../../services/lyrics/textTimingRun';

// src/utils/lyrics/lyricTimingQuality.ts
// The aligner always answers. A timestamp list that is monotonic, inside the song and free of
// zero-length lines is still not proof of correctness, but a list that breaks those rules is proof of
// a bad run — and today nothing in the workspace notices.
//
// This module only reports. It never edits the model's output: a long note is not an error, and a
// "fixed" timestamp would be a guess wearing the model's clothes.
export type TimingIssueKind =
    | 'negative'
    | 'zero-length'
    | 'crowded'
    | 'beyond-duration'
    | 'backwards'
    | 'overlap';

export interface TimingIssue {
    kind: TimingIssueKind;
    /** 0-based index of the offending line. */
    line: number;
}

export interface TimingAssessment {
    status: 'ok' | 'review';
    issues: TimingIssue[];
}

/** Lines shorter than this are almost always two lines squeezed onto one timestamp. */
export const MIN_LINE_MS = 40;

type TimingLike = Pick<TextTimingLine, 'startMs' | 'endMs'>;

/**
 * Checks a line-level timeline. `durationMs` may be 0 when the song's length is unknown, in which case
 * the "inside the song" rule is skipped rather than failing every line.
 */
export const assessLineTimings = (
    lines: ReadonlyArray<TimingLike>,
    durationMs: number,
): TimingAssessment => {
    const issues: TimingIssue[] = [];
    let previousStart = -1;
    let previousEnd = -1;
    lines.forEach((line, index) => {
        const { startMs, endMs } = line;
        if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < 0 || endMs < 0) {
            issues.push({ kind: 'negative', line: index });
            return;
        }
        if (endMs < startMs) {
            issues.push({ kind: 'zero-length', line: index });
            return;
        }
        if (startMs === endMs || endMs - startMs < MIN_LINE_MS) {
            issues.push({ kind: 'crowded', line: index });
        }
        if (durationMs > 0 && startMs >= durationMs) {
            issues.push({ kind: 'beyond-duration', line: index });
        }
        if (previousStart >= 0 && startMs < previousStart) {
            issues.push({ kind: 'backwards', line: index });
        }
        if (previousEnd >= 0 && startMs < previousEnd) {
            issues.push({ kind: 'overlap', line: index });
        }
        previousStart = startMs;
        previousEnd = endMs;
    });
    return { status: issues.length > 0 ? 'review' : 'ok', issues };
};
