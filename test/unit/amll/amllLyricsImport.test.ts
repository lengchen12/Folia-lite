import { describe, expect, it } from 'vitest';
import {
    parseAmllRawLyrics,
    rankAmllCandidates,
    filterAmllCandidates,
    dedupeRawLyrics,
    scoreAmllCandidate,
} from '@/services/amll/amllLyricsImport';
import type { AmllSearchCandidate } from '@/services/amll/amllApi';

const TTML = [
    '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="Line">',
    '<body><div>',
    '<p begin="00:01.000" end="00:03.000">First line</p>',
    '<p begin="00:03.000" end="00:05.000">Second line</p>',
    '</div></body></tt>',
].join('');

const makeCandidate = (overrides: Partial<AmllSearchCandidate>): AmllSearchCandidate => ({
    key: overrides.key ?? 'ncm:1',
    sourceLabel: 'NCM',
    platform: 'ncm',
    platformId: '1',
    title: 'Track',
    artists: ['Artist'],
    albums: [],
    musicNames: ['Track'],
    artistNames: ['Artist'],
    albumNames: [],
    ncmMusicIds: ['1'],
    qqMusicIds: [],
    ...overrides,
});

describe('parseAmllRawLyrics', () => {
    it('converts valid TTML into an online .fia document', () => {
        const result = parseAmllRawLyrics(TTML, { key: 'song-1', title: 'Track', artist: 'Artist', album: 'Album' });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.data.lines).toBe(2);
        expect(result.data.chars).toBe('First line'.length + 'Second line'.length);
        const parsed = JSON.parse(result.data.fia);
        expect(parsed.source).toBe('online');
        expect(parsed.song).toMatchObject({ key: 'song-1', title: 'Track', artist: 'Artist', album: 'Album' });
        expect(parsed.lyrics.lines).toHaveLength(2);
        expect(parsed.lyrics.lines[0]).toMatchObject({ startTime: 1, endTime: 3, fullText: 'First line' });
    });

    it('rejects empty raw content', () => {
        expect(parseAmllRawLyrics('   ')).toEqual({ ok: false, reason: 'empty' });
        expect(parseAmllRawLyrics('')).toEqual({ ok: false, reason: 'empty' });
    });

    it('rejects malformed XML / no lines', () => {
        const malformed = parseAmllRawLyrics('<tt><body><div>');
        expect(malformed.ok).toBe(false);
        if (!malformed.ok) expect(['parse-failed', 'no-lines']).toContain(malformed.reason);

        const noLines = parseAmllRawLyrics(
            '<tt xmlns="http://www.w3.org/ns/ttml"><body><div></div></body></tt>',
        );
        expect(noLines).toEqual({ ok: false, reason: 'no-lines' });
    });

    it('rejects lines without valid timing', () => {
        const untimed = '<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p>No timing</p></div></body></tt>';
        const result = parseAmllRawLyrics(untimed);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(['untimed', 'no-lines', 'parse-failed']).toContain(result.reason);
    });
});

describe('AMLL candidate selection helpers', () => {
    it('filters out candidates without usable platform ids', () => {
        const withIds = makeCandidate({ key: 'a' });
        const noIds = makeCandidate({ key: 'b', ncmMusicIds: [], qqMusicIds: [] });
        const emptyPlatformId = makeCandidate({ key: 'c', platformId: ' ' });
        expect(filterAmllCandidates([withIds, noIds, emptyPlatformId]).map(item => item.key)).toEqual(['a']);
    });

    it('sorts by normalized title/artist similarity and truncates to top 3', () => {
        const candidates = [
            makeCandidate({ key: 'low', title: 'Other Song', musicNames: ['Other Song'], artistNames: ['Nobody'], artists: ['Nobody'], platformId: '1', ncmMusicIds: ['1'] }),
            makeCandidate({ key: 'title-only', title: 'Target Song', musicNames: ['Target Song'], artistNames: ['Other'], artists: ['Other'], platformId: '2', ncmMusicIds: ['2'] }),
            makeCandidate({ key: 'exact', title: 'ＴＡＲＧＥＴ  SONG', musicNames: ['target song'], artistNames: ['Target Artist'], artists: ['Target Artist'], platformId: '3', ncmMusicIds: ['3'] }),
            makeCandidate({ key: 'partial', title: 'Target Song Live', musicNames: ['Target Song Live'], artistNames: ['Target Artist'], artists: ['Target Artist'], platformId: '4', ncmMusicIds: ['4'] }),
        ];
        const ranked = rankAmllCandidates(candidates, { title: 'Target Song', artist: 'Target Artist' }, 3);
        expect(ranked).toHaveLength(3);
        expect(ranked[0].key).toBe('exact');
        expect(ranked.map(item => item.key)).not.toContain('low');
        expect(scoreAmllCandidate(candidates[2], { title: 'Target Song', artist: 'Target Artist' }))
            .toBeGreaterThan(scoreAmllCandidate(candidates[1], { title: 'Target Song', artist: 'Target Artist' }));
    });

    it('dedupes raw content by normalized text', () => {
        const items = [
            { key: 'a', raw: '<tt>A</tt>\r\n' },
            { key: 'b', raw: '<tt>A</tt>' },
            { key: 'c', raw: '<tt>B</tt>' },
            { key: 'd', raw: '   ' },
        ];
        expect(dedupeRawLyrics(items).map(item => item.key)).toEqual(['a', 'c']);
    });
});
