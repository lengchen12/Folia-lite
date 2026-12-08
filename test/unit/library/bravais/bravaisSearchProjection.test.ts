import { describe, expect, it } from 'vitest';
import type { LocalSong, SongResult } from '../../../../src/types';
import type { SearchResults, SearchTrackResult } from '../../../../src/library/search/searchLocalLibrary';
import { projectSearchResults } from '../../../../src/library/suites/bravais/bravaisSearchProjection';
import type { TrackDescription } from '../../../../src/library/suites/bravais/bravaisProjection';
import { formatYearBadge } from '../../../../src/library/suites/bravais/bravaisProjection';

// test/unit/library/bravais/bravaisSearchProjection.test.ts
// 搜索结果的墙投影（M3-07 部分）：歌词命中的磁贴徽标与列表行里的命中行。

const LABELS = {
    best: '最佳匹配',
    tracks: '单曲',
    albums: '专辑',
    artists: '艺术家',
    trackCount: (count: number) => `${count} 首`,
    album: '专辑',
    artist: '艺术家',
    lyricsHit: '歌词命中',
};

const makeSong = (id: string, title: string, year?: number): LocalSong => ({
    id,
    fileName: `${title}.flac`,
    filePath: `/music/${title}.flac`,
    duration: 240_000,
    fileSize: 2048,
    mimeType: 'audio/flac',
    addedAt: 1_000,
    title,
    titleOrigin: 'import',
    importedMetadata: { title, titleSource: 'embedded', artistNames: ['Someone'] },
    ...(year ? { releaseYear: year } : {}),
} as LocalSong);

const describeTrack = (song: SongResult): TrackDescription => ({
    artists: ['Someone'],
    album: 'An Album',
    durationMs: 240_000,
    year: 2019,
    playbackKey: `local:${(song as unknown as { id?: string }).id ?? ''}`,
    unavailable: false,
});

const toResult = (song: LocalSong): SongResult => song as unknown as SongResult;

const resultsOf = (tracks: SearchTrackResult[], query = 'midnight'): SearchResults => ({
    query,
    mode: 'all',
    sort: 'title',
    tracks,
    albums: [],
    artists: [],
    matchedTotal: tracks.length,
    truncated: false,
});

const trackOf = (song: LocalSong, extra: Partial<SearchTrackResult> = {}): SearchTrackResult => ({
    kind: 'track',
    key: `song:${song.id}`,
    song,
    year: 2019,
    addedAt: 1_000,
    score: 0,
    ...extra,
});

describe('the lyric hits in the search projection', () => {
    it('gives the tile the lyric badge and the row the first hit line, split on the tokens', () => {
        const song = makeSong('a', 'Night Drive', 2019);
        const projection = projectSearchResults({
            results: resultsOf([trackOf(song, {
                lyricsHit: {
                    hitCount: 2,
                    strongHitCount: 1,
                    lines: [
                        { text: 'we drove through the midnight rain', startTime: 42 },
                        { text: 'midnight again', startTime: 88 },
                    ],
                },
            })]),
            songsById: new Map([['a', song]]),
            labels: LABELS,
            toResult,
            describeTrack,
            lyricTokens: ['midnight'],
        });

        const item = projection.items[0];
        expect(item.badge).toBe('歌词命中');
        expect(item.lyricsLines).toHaveLength(1);
        expect(item.lyricsLines?.[0].segments).toEqual([
            { text: 'we drove through the ', hit: false },
            { text: 'midnight', hit: true },
            { text: ' rain', hit: false },
        ]);
    });

    it('keeps the year badge and no hit line when the song matched on metadata only', () => {
        const song = makeSong('b', 'Year Song', 2019);
        const projection = projectSearchResults({
            results: resultsOf([trackOf(song)]),
            songsById: new Map([['b', song]]),
            labels: LABELS,
            toResult,
            describeTrack,
            lyricTokens: ['midnight'],
        });

        const item = projection.items[0];
        expect(item.badge).toBe(formatYearBadge(2019));
        expect(item.lyricsLines).toBeUndefined();
    });

    it('works without the label or the tokens, so old callers keep their tiles', () => {
        const song = makeSong('c', 'Night Drive');
        const projection = projectSearchResults({
            results: resultsOf([trackOf(song, {
                lyricsHit: { hitCount: 1, strongHitCount: 0, lines: [{ text: 'midnight', startTime: null }] },
            })]),
            songsById: new Map([['c', song]]),
            labels: { ...LABELS, lyricsHit: undefined },
            toResult,
            describeTrack,
        });

        const item = projection.items[0];
        expect(item.badge).toBe('');
        expect(item.lyricsLines?.[0].segments).toEqual([{ text: 'midnight', hit: false }]);
    });
});
