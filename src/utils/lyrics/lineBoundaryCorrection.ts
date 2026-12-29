import type { Word } from '../../types';
import {
    nearestVocalOnset,
    trimLineEnd,
    type VocalEnvelope,
} from './vocalActivity';

/** 行首最多允许因测量结果挪动多少秒；超过就认为对齐器没有把握，保留原歌词时间。 */
export const MAX_LINE_START_SHIFT_SECONDS = 1.5;
/** 行尾最多允许越过原歌词时间多少秒（对齐器窗口自己带的搜索余量是 0.3 s）。 */
export const MAX_LINE_END_EXTEND_SECONDS = 0.35;
/** 校正后的行至少要能装下这么长的人声。 */
export const MIN_CORRECTED_LINE_SECONDS = 0.08;
/** 行首吸附到人声起音的最大距离。 */
export const LINE_START_SNAP_RADIUS_SECONDS = 0.2;
/** 行与行之间至少留的间隔。 */
export const LINE_BOUNDARY_GAP_SECONDS = 0.08;
/** 对齐器没把握保留原时间时，只有人声包络能明确削掉这么长的多余尾巴才收尾。 */
export const FALLBACK_END_TRIM_MIN_SECONDS = 0.5;

export interface LineWindow {
    start: number;
    end: number;
}

export interface LineCorrectionCandidate {
    start: number;
    end: number;
    corrected: LineWindow | null;
}

const roundMs = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * Turns the aligner's first/last word into a corrected line window.
 *
 * The search is still bounded by the sheet's own `[start, end]` (the aligner pads it by 0.3 s).
 * No text is generated or replaced here: the words only tell us where the sung line actually
 * starts and ends. If the measured boundary is not trustworthy (missing words, non-monotonic or
 * absurdly far from the original timestamp), return null so the caller keeps the original time.
 */
export const correctLineWindow = (
    original: LineWindow,
    words: ReadonlyArray<Word> | null,
    envelope: VocalEnvelope | null,
): LineWindow | null => {
    if (!words || words.length === 0) return null;
    if (!(original.end > original.start)) return null;
    const rawStart = words[0].startTime;
    const rawEnd = words[words.length - 1].endTime;
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) return null;

    let start = rawStart;
    if (envelope) {
        const onset = nearestVocalOnset(envelope, rawStart, LINE_START_SNAP_RADIUS_SECONDS);
        if (onset !== null) start = onset;
    }

    let end = rawEnd;
    if (envelope) {
        const acousticEnd = trimLineEnd(envelope, Math.max(0, start), original.end);
        if (acousticEnd !== null) end = acousticEnd;
    }

    start = Math.max(0, start);
    if (end - start < MIN_CORRECTED_LINE_SECONDS) {
        // The aligner only found a sliver of a line: its boundaries carry no usable evidence.
        // Keep the sheet's own window (unless the sliver is also far from it), and let the word
        // spreading step decide how to place the words inside that window.
        if (
            Math.abs(rawStart - original.start) > MAX_LINE_START_SHIFT_SECONDS
            || rawEnd > original.end + MAX_LINE_END_EXTEND_SECONDS
            || rawEnd < original.start
        ) return null;
        return { start: roundMs(original.start), end: roundMs(original.end) };
    }
    if (Math.abs(start - original.start) > MAX_LINE_START_SHIFT_SECONDS) return null;
    if (end > original.end + MAX_LINE_END_EXTEND_SECONDS) return null;
    // Do not move the line end later than the sheet's own end. A sheet with accurate
    // timestamps keeps its end; a sheet with an already-stretched end is only ever shortened.
    if (end > original.end) end = original.end;
    return { start: roundMs(start), end: roundMs(end) };
};

/**
 * Fallback for lines whose aligner result was rejected: keep the sheet's original start and
 * avoid rewriting words, but use the vocal envelope to shorten an obviously over-extended end.
 * Only acts when the trim is substantial, so an already-accurate line is left alone.
 */
export const trimRejectedLineEnd = (
    original: LineWindow,
    envelope: VocalEnvelope | null,
    nextStart: number | null = null,
): number | null => {
    if (!envelope || !(original.end > original.start)) return null;
    const acousticEnd = trimLineEnd(envelope, Math.max(0, original.start), original.end);
    if (acousticEnd === null) return null;
    let end = acousticEnd;
    if (nextStart !== null) end = Math.min(end, nextStart - LINE_BOUNDARY_GAP_SECONDS);
    if (original.end - end < FALLBACK_END_TRIM_MIN_SECONDS) return null;
    if (end - original.start < MIN_CORRECTED_LINE_SECONDS) return null;
    return roundMs(end);
};

/**
 * Applies corrected windows in song order, enforcing:
 *  - lines are monotonic with at least `gap` seconds between them;
 *  - a corrected line never crosses the original timestamp of an unaccepted neighbour;
 *  - a correction that has to be pushed too far is rejected and the original timestamp stays.
 *
 * Returns the accepted window per input, or null for lines that must keep their original time.
 */
export const fitCorrectedLines = (
    candidates: ReadonlyArray<LineCorrectionCandidate>,
    gap: number = LINE_BOUNDARY_GAP_SECONDS,
): Array<LineWindow | null> => {
    const accepted = candidates.map(candidate => candidate.corrected !== null);
    const original = candidates.map(candidate => ({ start: candidate.start, end: candidate.end }));
    const corrected = candidates.map(candidate => candidate.corrected ? { ...candidate.corrected } : null);

    const windowsForPass = (): LineWindow[] => candidates.map((candidate, index) => (
        accepted[index] && corrected[index] ? { ...corrected[index] } : { ...original[index] }
    ));

    for (let pass = 0; pass < 4; pass += 1) {
        const windows = windowsForPass();
        let changed = false;

        let prevEnd: number | null = null;
        for (let index = 0; index < candidates.length; index += 1) {
            if (accepted[index]) {
                const lower = prevEnd === null ? 0 : prevEnd + gap;
                if (windows[index].start < lower) {
                    windows[index].start = lower;
                    if (
                        windows[index].start - original[index].start > MAX_LINE_START_SHIFT_SECONDS
                        || windows[index].end - windows[index].start < MIN_CORRECTED_LINE_SECONDS
                    ) {
                        accepted[index] = false;
                        changed = true;
                        windows[index] = { ...original[index] };
                    }
                }
            }
            prevEnd = Math.max(prevEnd ?? 0, windows[index].end);
        }

        let nextStart: number | null = null;
        for (let index = candidates.length - 1; index >= 0; index -= 1) {
            if (accepted[index]) {
                if (nextStart !== null && windows[index].end > nextStart - gap) {
                    windows[index].end = nextStart - gap;
                    if (
                        windows[index].end - windows[index].start < MIN_CORRECTED_LINE_SECONDS
                        || windows[index].end > original[index].end + MAX_LINE_END_EXTEND_SECONDS
                    ) {
                        accepted[index] = false;
                        changed = true;
                        windows[index] = { ...original[index] };
                    }
                }
            }
            nextStart = windows[index].start;
        }

        if (!changed) {
            return windows.map((window, index) => (
                accepted[index]
                    ? { start: roundMs(window.start), end: roundMs(window.end) }
                    : null
            ));
        }
    }

    return candidates.map(() => null);
};
