import type { LyricData } from '../../types';
import { granularityOfLyrics } from '../../utils/lyrics/lyricsStatus';

// src/services/lyrics/lyricsQuality.ts
// What makes one lyric sheet better than another, as a handful of pure checks.
//
// The rebuild panel has to say "this copy is clearly worse" without guessing. Tiers (none / plain /
// line / word) say what kind of times a sheet has; these checks say whether the content itself got
// thinner — fewer lines, fewer timed lines, lines that are mostly empty, times that run backwards.
// A sheet that is worse on any of these is a decision for the listener, never a silent overwrite.
//
// Thresholds ("clearly") are relative: half is the scale the product owner fixed for the first
// version. One check alone is not enough to block a write — the panel shows which ones fired.

export type LyricsTier = 'none' | 'plain' | 'line' | 'word';

export type LyricsQualityIssue =
    | 'fewer-lines'
    | 'fewer-timed-lines'
    | 'empty-lines'
    | 'backwards-times'
    | 'downgrade'
    /** Same tier on both sides, but the library copy was made in the lyrics workspace. */
    | 'inAppWordSheet';

export interface LyricsSheetFacts {
    tier: LyricsTier;
    /** Non-empty lines. */
    lines: number;
    /** Lines that carry a start time. */
    timedLines: number;
    /** Lines that carry their own translation. */
    translatedLines: number;
    /** Non-empty line count over all lines, 0–1. */
    emptyRatio: number;
    /** Longest run of lines whose start times go backwards (0 = monotonic). */
    backwardsTimes: number;
    /** Every line's text, normalized: what an idempotent write compares. */
    signature: string;
    /** Raw text, for the preview pane. */
    text: string;
}

export const NO_SHEET_FACTS: LyricsSheetFacts = {
    tier: 'none',
    lines: 0,
    timedLines: 0,
    translatedLines: 0,
    emptyRatio: 0,
    backwardsTimes: 0,
    signature: '',
    text: '',
};

/**
 * Half is the scale of "clearly worse". Kept in one object so a test can pin each boundary and a
 * later version can raise one number without touching the checks.
 */
export const REBUILD_QUALITY_THRESHOLDS = {
    /** Next line count at or below this fraction of the current one is thinner. */
    lineCountRatio: 0.5,
    /** Same, for lines that carry a start time. */
    timedLineRatio: 0.5,
    /** Empty-line ratio above this is mostly whitespace. */
    emptyRatio: 0.5,
} as const;

const normalizeLineText = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Lines as the panel sees them: its own parse, or (when parsing failed) the raw text's lines. */
const sheetsFromParse = (parsed: LyricData | null): Array<{ text: string; start: number; end: number; translated: boolean }> => {
    if (!parsed) return [];
    return parsed.lines.map(line => ({
        text: line.fullText,
        start: Number.isFinite(line.startTime) ? line.startTime : 0,
        end: Number.isFinite(line.endTime) ? line.endTime : 0,
        translated: typeof line.translation === 'string' && line.translation.trim() !== '',
    }));
};

/** How far a count of backwards steps goes; the panel only needs to know it is not zero. */
const countBackwards = (starts: number[]): number => {
    let worst = 0;
    let run = 0;
    let previous = Number.NEGATIVE_INFINITY;
    for (const start of starts) {
        if (start <= 0) continue;
        if (start < previous) {
            run += 1;
            worst = Math.max(worst, run);
        } else {
            run = 0;
        }
        previous = start;
    }
    return worst;
};

/** Describe one sheet, parsed or not. Pure: no storage, no parsing. */
export const describeLyricsSheet = (
    parsed: LyricData | null,
    rawText: string | null | undefined,
): LyricsSheetFacts => {
    const fallbackLines = (rawText ?? '').split(/\r?\n/).map(line => line.trim());
    const lines = sheetsFromParse(parsed);
    const sourceLines = lines.length > 0
        ? lines
        : fallbackLines.map(text => ({ text, start: 0, end: 0, translated: false }));
    const nonEmpty = sourceLines.filter(line => normalizeLineText(line.text) !== '');
    if (nonEmpty.length === 0) return NO_SHEET_FACTS;

    const timedLines = nonEmpty.filter(line => line.start > 0).length;
    const translatedLines = nonEmpty.filter(line => line.translated).length;
    const emptyRatio = sourceLines.length === 0 ? 0 : 1 - nonEmpty.length / sourceLines.length;
    const backwardsTimes = countBackwards(nonEmpty.map(line => line.start));
    const tier = lines.length === 0
        ? 'plain'
        : granularityOfLyrics(parsed) === 'word'
            ? 'word'
            : timedLines > 0 ? 'line' : 'plain';

    return {
        tier,
        lines: nonEmpty.length,
        timedLines,
        translatedLines,
        emptyRatio,
        backwardsTimes,
        signature: nonEmpty.map(line => normalizeLineText(line.text)).join('\n'),
        text: (rawText ?? nonEmpty.map(line => line.text).join('\n')).trim(),
    };
};

export const TIER_RANK: Record<LyricsTier, number> = {
    none: 0,
    plain: 1,
    line: 2,
    word: 3,
};

/** Which checks fired for `next` against `current`. Empty array means "not clearly worse". */
export const lyricsQualityIssues = (
    current: LyricsSheetFacts,
    next: LyricsSheetFacts,
): LyricsQualityIssue[] => {
    const issues: LyricsQualityIssue[] = [];
    const { lineCountRatio, timedLineRatio, emptyRatio } = REBUILD_QUALITY_THRESHOLDS;

    if (next.tier === 'none') return issues;

    if (TIER_RANK[next.tier] < TIER_RANK[current.tier]) issues.push('downgrade');

    if (current.lines >= 4 && next.lines <= current.lines * lineCountRatio) issues.push('fewer-lines');
    if (current.timedLines >= 4 && next.timedLines <= current.timedLines * timedLineRatio) {
        issues.push('fewer-timed-lines');
    }
    if (next.emptyRatio > emptyRatio) issues.push('empty-lines');
    if (next.backwardsTimes > Math.max(1, current.backwardsTimes)) issues.push('backwards-times');

    return issues;
};

/** Idempotency: the two sheets say the same words in the same lines. */
export const sameLyricsContent = (a: LyricsSheetFacts, b: LyricsSheetFacts): boolean => (
    a.signature !== '' && a.signature === b.signature
);

/** Human-readable reason, used by the panel and by the log; keys live in i18n. */
export const QUALITY_ISSUE_KEYS: Record<LyricsQualityIssue, string> = {
    'fewer-lines': 'options.lyricsRebuildIssueFewerLines',
    'fewer-timed-lines': 'options.lyricsRebuildIssueFewerTimed',
    'empty-lines': 'options.lyricsRebuildIssueEmpty',
    'backwards-times': 'options.lyricsRebuildIssueBackwards',
    downgrade: 'options.lyricsRebuildIssueDowngrade',
    inAppWordSheet: 'options.lyricsRebuildIssueInAppWordSheet',
};
