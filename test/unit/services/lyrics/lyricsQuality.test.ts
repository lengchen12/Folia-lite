import { describe, expect, it } from 'vitest';
import type { LyricData } from '../../../../src/types';
import {
    describeLyricsSheet,
    lyricsQualityIssues,
    sameLyricsContent,
    REBUILD_QUALITY_THRESHOLDS,
    type LyricsSheetFacts,
} from '../../../../src/services/lyrics/lyricsQuality';

// src/services/lyrics/lyricsQuality 的单元测试：只测纯函数与阈值边界。

const line = (text: string, start: number, translation?: string) => ({
    fullText: text,
    startTime: start,
    endTime: start + 900,
    words: [],
    translation,
});

const sheet = (patch: Partial<LyricsSheetFacts>): LyricsSheetFacts => ({
    tier: 'line',
    lines: 10,
    timedLines: 10,
    translatedLines: 0,
    emptyRatio: 0,
    backwardsTimes: 0,
    signature: 'a\nb',
    text: 'a\nb',
    ...patch,
});

describe('describeLyricsSheet', () => {
    it('calls a sheet with no times plain', () => {
        const parsed: LyricData = { lines: [line('a', 0), line('b', 0)] };
        const facts = describeLyricsSheet(parsed, '[00:00.00]a\n[00:00.00]b');
        expect(facts.tier).toBe('plain');
        expect(facts.lines).toBe(2);
        expect(facts.timedLines).toBe(0);
    });

    it('calls a sheet with line times line-level', () => {
        const parsed: LyricData = { lines: [line('a', 1000), line('b', 2000)] };
        const facts = describeLyricsSheet(parsed, 'x');
        expect(facts.tier).toBe('line');
        expect(facts.timedLines).toBe(2);
    });

    it('calls a parsed word-by-word sheet word-level', () => {
        const parsed: LyricData = { lines: [line('a', 1000)], isWordByWord: true };
        expect(describeLyricsSheet(parsed, 'x').tier).toBe('word');
    });

    it('counts backwards starts and empty lines', () => {
        const parsed: LyricData = {
            lines: [line('a', 3000), line('b', 1000), line('c', 2000), line('', 2500)],
        };
        const facts = describeLyricsSheet(parsed, 'x');
        expect(facts.backwardsTimes).toBe(1);
        expect(facts.emptyRatio).toBeCloseTo(0.25);
    });

    it('falls back to raw text when parsing failed', () => {
        const facts = describeLyricsSheet(null, 'one\ntwo\n\nthree');
        expect(facts.tier).toBe('plain');
        expect(facts.lines).toBe(3);
    });

    it('is empty when neither side has text', () => {
        expect(describeLyricsSheet(null, null).tier).toBe('none');
    });

    it('normalizes whitespace for idempotency', () => {
        const a = describeLyricsSheet({ lines: [line('hello  world', 1000)] }, 'hello  world');
        const b = describeLyricsSheet({ lines: [line('hello world', 1000)] }, 'hello world');
        expect(sameLyricsContent(a, b)).toBe(true);
    });
});

describe('plain → plain stays comparable', () => {
    it('flags a much thinner plain sheet instead of waves it through', () => {
        const current = sheet({ tier: 'plain', lines: 6, timedLines: 0, signature: 'a\nb\nc\nd\ne\nf' });
        const next = sheet({ tier: 'plain', lines: 1, timedLines: 0, signature: 'a' });
        expect(lyricsQualityIssues(current, next)).toContain('fewer-lines');
    });

    it('does not flag a same-size plain sheet', () => {
        const current = sheet({ tier: 'plain', lines: 6, timedLines: 0, signature: 'a\nb\nc\nd\ne\nf' });
        const next = sheet({ tier: 'plain', lines: 6, timedLines: 0, signature: 'a\nb\nc\nd\ne\ng' });
        expect(lyricsQualityIssues(current, next)).toHaveLength(0);
    });
});

describe('lyricsQualityIssues', () => {
    it('flags a tier downgrade', () => {
        const issues = lyricsQualityIssues(sheet({ tier: 'word' }), sheet({ tier: 'line' }));
        expect(issues).toContain('downgrade');
    });

    it('flags a line count at exactly half, not one above', () => {
        const current = sheet({ lines: 10 });
        expect(lyricsQualityIssues(current, sheet({ lines: 5 }))).toContain('fewer-lines');
        expect(lyricsQualityIssues(current, sheet({ lines: 6 }))).not.toContain('fewer-lines');
    });

    it('ignores tiny sheets where half is meaningless', () => {
        const current = sheet({ lines: 3 });
        expect(lyricsQualityIssues(current, sheet({ lines: 1 }))).not.toContain('fewer-lines');
    });

    it('flags fewer timed lines', () => {
        const current = sheet({ timedLines: 10 });
        expect(lyricsQualityIssues(current, sheet({ timedLines: 4 }))).toContain('fewer-timed-lines');
    });

    it('flags a mostly empty sheet', () => {
        const current = sheet({ emptyRatio: 0.1 });
        expect(lyricsQualityIssues(current, sheet({ emptyRatio: 0.6 }))).toContain('empty-lines');
        expect(lyricsQualityIssues(current, sheet({ emptyRatio: 0.5 }))).not.toContain('empty-lines');
    });

    it('flags new backwards times', () => {
        expect(lyricsQualityIssues(sheet({ backwardsTimes: 0 }), sheet({ backwardsTimes: 2 })))
            .toContain('backwards-times');
    });

    it('says nothing when the next sheet is better', () => {
        const issues = lyricsQualityIssues(
            sheet({ tier: 'line', lines: 4, timedLines: 4 }),
            sheet({ tier: 'word', lines: 40, timedLines: 40 }),
        );
        expect(issues).toEqual([]);
    });

    it('exposes half as the published scale', () => {
        expect(REBUILD_QUALITY_THRESHOLDS.lineCountRatio).toBe(0.5);
        expect(REBUILD_QUALITY_THRESHOLDS.timedLineRatio).toBe(0.5);
    });
});
