import { describe, expect, it } from 'vitest';
import type { LyricData } from '../../../src/types';
import {
    DEFAULT_LYRICS_SOURCE_ORDER,
    LYRICS_SOURCE_ORDER_OPTIONS,
    deriveLyricsProvenance,
    granularityOfLyrics,
    normalizeLyricsSourceOrder,
    rankLyricsCandidates,
} from '../../../src/utils/lyrics/lyricsStatus';

const lyricsOf = (isWordByWord: boolean | undefined, lines = 2): LyricData => ({
    lines: Array.from({ length: lines }, (_, index) => ({
        startTime: index,
        endTime: index + 1,
        text: 'x',
        words: [],
    })),
    isWordByWord,
} as unknown as LyricData);

describe('normalizeLyricsSourceOrder', () => {
    it('falls back to the default order for garbage', () => {
        expect(normalizeLyricsSourceOrder(null)).toEqual([...DEFAULT_LYRICS_SOURCE_ORDER]);
        expect(normalizeLyricsSourceOrder('nope')).toEqual(['app', 'sidecar', 'embedded']);
        expect(normalizeLyricsSourceOrder(['weird', 42])).toEqual(['app', 'sidecar', 'embedded']);
    });

    it('keeps the stored order but drops duplicates', () => {
        expect(normalizeLyricsSourceOrder(['embedded', 'embedded', 'app', 'sidecar']))
            .toEqual(['embedded', 'app', 'sidecar']);
    });

    it('appends whatever is missing, so a half-saved value still works', () => {
        expect(normalizeLyricsSourceOrder(['sidecar'])).toEqual(['sidecar', 'app', 'embedded']);
    });

    it('offers every arrangement in the settings picker', () => {
        expect(LYRICS_SOURCE_ORDER_OPTIONS).toHaveLength(6);
        const keys = new Set(LYRICS_SOURCE_ORDER_OPTIONS.map(order => order.join(',')));
        expect(keys.size).toBe(6);
    });
});

describe('deriveLyricsProvenance', () => {
    it('trusts the explicit field when the record carries one', () => {
        expect(deriveLyricsProvenance({
            localLyricsOrigin: 'upload',
            localLyricsContent: '{"format":"folia-lyricdata"}',
            localLyricsProvenance: 'external',
        })).toBe('external');
    });

    it('reads a folia document as our own product', () => {
        expect(deriveLyricsProvenance({
            localLyricsOrigin: 'upload',
            localLyricsContent: '{"format":"folia-lyricdata","lines":[]}',
        })).toBe('app');
    });

    it('reads an uploaded plain lyric file as external', () => {
        expect(deriveLyricsProvenance({
            localLyricsOrigin: 'upload',
            localLyricsContent: '[00:01.00] hello',
        })).toBe('external');
    });

    it('reads a sidecar copy as external, and no copy as unknown', () => {
        expect(deriveLyricsProvenance({ localLyricsOrigin: 'sidecar', localLyricsContent: 'x' })).toBe('external');
        expect(deriveLyricsProvenance({})).toBeNull();
    });
});

describe('granularityOfLyrics', () => {
    it('is unknown until something is parsed', () => {
        expect(granularityOfLyrics(null)).toBeNull();
        expect(granularityOfLyrics(lyricsOf(undefined, 0))).toBeNull();
    });

    it('only calls it word timing when the parser said so', () => {
        expect(granularityOfLyrics(lyricsOf(true))).toBe('word');
        expect(granularityOfLyrics(lyricsOf(false))).toBe('line');
        expect(granularityOfLyrics(lyricsOf(undefined))).toBe('line');
    });
});

describe('rankLyricsCandidates', () => {
    const embeddedLine = { kind: 'embedded' as const, granularity: 'line' as const };
    const appWord = { kind: 'app' as const, granularity: 'word' as const };
    const sidecarLine = { kind: 'sidecar' as const, granularity: 'line' as const };

    it('puts word timing ahead of the user order while the switch is on', () => {
        const ranked = rankLyricsCandidates([embeddedLine, appWord], ['embedded', 'app', 'sidecar'], true);
        expect(ranked[0]).toBe(appWord);
    });

    it('follows the user order for ties', () => {
        const appLine = { kind: 'app' as const, granularity: 'line' as const };
        const ranked = rankLyricsCandidates([appLine, sidecarLine], ['sidecar', 'app', 'embedded'], true);
        expect(ranked[0]).toBe(sidecarLine);
    });

    it('ignores granularity when the switch is off', () => {
        const ranked = rankLyricsCandidates([appWord, embeddedLine], ['embedded', 'app', 'sidecar'], false);
        expect(ranked[0]).toBe(embeddedLine);
    });

    it('stays stable when everything ties', () => {
        const ranked = rankLyricsCandidates([embeddedLine, sidecarLine], ['app', 'sidecar', 'embedded'], false);
        expect(ranked.map(entry => entry.kind)).toEqual(['sidecar', 'embedded']);
    });
});
