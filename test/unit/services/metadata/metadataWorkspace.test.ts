import { describe, expect, it, vi } from 'vitest';
import type { LocalPlaylist, LocalSong } from '../../../../src/types';
import {
    METADATA_PAGE_SIZE,
    applyCoverSizes,
    artistsOf,
    artistDisplayOf,
    clampMetadataPage,
    genreListOf,
    instrumentalGenreOf,
    bitrateBpsOf,
    losslessOf,
    issuesOf,
    lyricsStateOf,
    matchesIssueFilter,
    metadataFilterOptions,
    metadataIssueCounts,
    metadataRatingsOf,
    metadataPageCount,
    metadataPageRows,
    rowOf,
    selectIssueRows,
    selectMetadataRows,
    orderedIssues,
    type MetadataRow,
} from '../../../../src/services/metadata/metadataWorkspace';

vi.mock('../../../../src/stores/useLyricSettingsStore', () => ({
    useLyricSettingsStore: { getState: () => ({ instrumentalGenres: [] }) },
}));

// src/services/metadata/metadataWorkspace.test.ts
// 元数据工作台的判定都是纯函数，所以这里只喂数据、看结论：什么算「缺」、筛选怎么 AND、
// 排序把谁放前面。界面不测，界面只负责画这些结论。

type SongOverrides = Partial<Omit<LocalSong, 'importedMetadata'>> & {
    importedMetadata?: Partial<LocalSong['importedMetadata']>;
};

const BASE_IMPORTED = {
    title: '晴天',
    titleSource: 'embedded' as const,
    artistNames: ['周杰伦'],
    albumName: '叶惠美',
    comment: '',
};

const song = (overrides: SongOverrides = {}): LocalSong => {
    const { importedMetadata, ...rest } = overrides;
    return {
        id: 'song-1',
        fileName: 'a.flac',
        filePath: 'D:/music/a.flac',
        duration: 180_000,
        fileSize: 10_000_000,
        mimeType: 'audio/flac',
        addedAt: 1_700_000_000_000,
        title: '晴天',
        titleOrigin: 'import',
        releaseYear: 2003,
        localCoverAssetId: 'cover-1',
        ...rest,
        importedMetadata: { ...BASE_IMPORTED, ...importedMetadata },
    } as unknown as LocalSong;
};

const row = (overrides: Partial<MetadataRow> & { issues?: MetadataRow['issues'] } = {}): MetadataRow => ({
    songId: 'song-1',
    title: '晴天',
    artists: ['周杰伦'],
    artistDisplay: '周杰伦',
    album: '叶惠美',
    year: 2003,
    comment: null,
    durationMs: 180_000,
    addedAt: 1,
    modifiedAt: 1,
    coverUrl: null,
    coverAssetId: 'cover-1',
    lyrics: { library: true, embedded: false, sidecar: false },
    lyricsOutdated: false,
    artifacts: { cover: true, lyrics: true, stems: false },
    issues: [],
    bitrateKbps: null,
    lossless: null,
    qualityTier: 'unknown',
    qualitySpec: '',
    rating: null,
    ...overrides,
} as MetadataRow);

describe('artistsOf', () => {
    it('keeps the tag order and drops blanks', () => {
        expect(artistsOf(song({ importedMetadata: { artistNames: ['周杰伦', '  ', '方文山'] } }))).toEqual(['周杰伦', '方文山']);
    });

    it('joins for display', () => {
        expect(artistDisplayOf(song({ importedMetadata: { artistNames: ['A', 'B'] } }))).toBe('A / B');
    });
});

describe('genres', () => {
    it('reads genres in tag order and drops blanks', () => {
        expect(genreListOf(song({ genres: ['Soundtrack', ' ', 'Score'] }))).toEqual(['Soundtrack', 'Score']);
        expect(genreListOf(song())).toEqual([]);
    });

    it('names the marker that made a song instrumental', () => {
        expect(instrumentalGenreOf(song({ genres: ['Original Soundtrack'] }), ['Soundtrack'])).toBe('Original Soundtrack');
        expect(instrumentalGenreOf(song({ genres: ['Pop'] }), ['Soundtrack'])).toBeNull();
        expect(instrumentalGenreOf(song(), ['Soundtrack'])).toBeNull();
    });
});

describe('audio quality issues', () => {
    it('flags a lossy codec, and leaves a lossless one alone', () => {
        expect(issuesOf(song({ fileName: 'a.mp3' }))).toContain('lossy-audio');
        expect(issuesOf(song({ fileName: 'a.m4a', audioFormat: { lossless: false } }))).toContain('lossy-audio');
        expect(issuesOf(song({ fileName: 'a.flac', audioFormat: { lossless: true } }))).not.toContain('lossy-audio');
    });

    it('reads losslessness off the tag first, then the extension', () => {
        expect(losslessOf(song({ fileName: 'a.flac' }))).toBe(true);
        expect(losslessOf(song({ fileName: 'a.mp3' }))).toBe(false);
        expect(losslessOf(song({ fileName: 'track01', audioFormat: { lossless: true } }))).toBe(true);
        expect(losslessOf(song({ fileName: 'track01' }))).toBeNull();
    });

    it('does not call an unrecognised file lossy', () => {
        expect(issuesOf(song({ fileName: 'track01', audioFormat: undefined }))).not.toContain('lossy-audio');
    });

    it('flags a lossless file whose bitrate is too low to be lossless', () => {
        expect(issuesOf(song({ fileName: 'a.flac', audioFormat: { lossless: true }, bitrate: 256_000 }))).toContain('fake-lossless');
        expect(issuesOf(song({ fileName: 'a.flac', audioFormat: { lossless: true }, bitrate: 941_000 }))).not.toContain('fake-lossless');
    });

    it('flags a lossless file at a below-CD sample rate', () => {
        expect(issuesOf(song({ fileName: 'a.flac', audioFormat: { lossless: true, sampleRate: 22_050 }, bitrate: 900_000 })))
            .toContain('fake-lossless');
        expect(issuesOf(song({ fileName: 'a.flac', audioFormat: { lossless: true, sampleRate: 96_000, bitsPerSample: 24 }, bitrate: 3_000_000 })))
            .not.toContain('fake-lossless');
    });

    it('leaves 1-bit DSD alone', () => {
        expect(issuesOf(song({ fileName: 'a.dsf', audioFormat: { lossless: true, sampleRate: 2_822_400, bitsPerSample: 1 } })))
            .not.toContain('fake-lossless');
    });

    it('flags a clip shorter than thirty seconds', () => {
        expect(issuesOf(song({ duration: 12_000 }))).toContain('short-track');
        expect(issuesOf(song({ duration: 180_000 }))).not.toContain('short-track');
        expect(issuesOf(song({ duration: 0 }))).not.toContain('short-track');
    });

    it('falls back to size over duration when the tag has no bitrate', () => {
        expect(bitrateBpsOf(song({ bitrate: 320_000 }))).toBe(320_000);
        // 10 MB over 180 s ≈ 466 kbps
        expect(bitrateBpsOf(song({ fileSize: 10_000_000, duration: 180_000 }))).toBe(444_444);
        expect(bitrateBpsOf(song({ fileSize: 0 }))).toBeNull();
    });
});

describe('rowOf audio quality', () => {
    it('computes the tier and spec string on the workspace row', () => {
        const row = rowOf(song({
            fileName: 'a.flac',
            bitrate: 4_800_000,
            audioFormat: { lossless: true, bitsPerSample: 24, sampleRate: 192_000 },
        }));
        expect(row.qualityTier).toBe('cd-plus-plus');
        expect(row.qualitySpec).toBe('FLAC · 24bit · 192kHz · 4.8Mbps');
    });

    it('marks old records without audio format as unknown', () => {
        const row = rowOf(song({ fileName: 'track01' }));
        expect(row.qualityTier).toBe('unknown');
        expect(row.qualitySpec).toBe('');
    });

    it('uses the newer of addedAt and fileLastModified as modifiedAt', () => {
        expect(rowOf(song({ addedAt: 100, fileLastModified: 250 })).modifiedAt).toBe(250);
        expect(rowOf(song({ addedAt: 300, fileLastModified: 250 })).modifiedAt).toBe(300);
        expect(rowOf(song({ addedAt: 300, fileLastModified: undefined })).modifiedAt).toBe(300);
    });
});

describe('issuesOf', () => {
    const complete = (overrides: SongOverrides = {}) =>
        song({ hasEmbeddedLyrics: true, embeddedLyricsContent: '[00:01.00]晴天', ...overrides });

    it('reports nothing for a complete song', () => {
        expect(issuesOf(complete())).toEqual([]);
    });

    it('reports a missing cover', () => {
        expect(issuesOf(complete({ localCoverAssetId: undefined }))).toContain('no-cover');
    });

    it('only judges cover size when a size is known', () => {
        expect(issuesOf(complete())).not.toContain('cover-small');
        expect(issuesOf(complete(), { 'cover-1': { width: 300, height: 300 } })).toContain('cover-small');
        expect(issuesOf(complete(), { 'cover-1': { width: 1000, height: 1000 } })).not.toContain('cover-small');
        expect(issuesOf(complete(), { 'cover-1': { width: 500, height: 500 } })).not.toContain('cover-small');
        expect(issuesOf(complete(), { 'cover-1': { width: 499, height: 900 } })).toContain('cover-small');
    });

    it('flags an artist name that still carries a separator', () => {
        expect(issuesOf(complete({ importedMetadata: { artistNames: ['周杰伦/方文山'] } }))).toContain('artist-unsplit');
        expect(issuesOf(complete({ importedMetadata: { artistNames: ['A feat. B'] } }))).toContain('artist-unsplit');
        // 名字自带点不算分隔符
        expect(issuesOf(complete({ importedMetadata: { artistNames: ['Mr. Children'] } }))).not.toContain('artist-unsplit');
        // 已经拆成两个的也不算
        expect(issuesOf(complete({ importedMetadata: { artistNames: ['A', 'B'] } }))).not.toContain('artist-unsplit');
    });

    it('flags a song with no lyrics from any source', () => {
        expect(issuesOf(song())).toContain('no-lyrics');
        expect(issuesOf(song({ hasEmbeddedLyrics: true }))).not.toContain('no-lyrics');
        expect(issuesOf(song({ localLyricsContent: '[00:01.00]词', localLyricsOrigin: 'sidecar' }))).not.toContain('no-lyrics');
    });

    it('leaves an instrumental-genre song out of the missing-lyrics hunt', () => {
        expect(issuesOf(song({ genres: ['Soundtrack'] }), {}, ['Soundtrack'])).not.toContain('no-lyrics');
        expect(issuesOf(song({ genres: ['Soundtracks'] }), {}, ['Soundtrack'])).not.toContain('no-lyrics');
        expect(issuesOf(song({ genres: ['Rock'] }), {}, ['Soundtrack'])).toContain('no-lyrics');
        // 名单为空时一切照旧
        expect(issuesOf(song({ genres: ['Soundtrack'] }), {}, [])).toContain('no-lyrics');
    });

    it('flags lyrics that carry text but no timestamps', () => {
        expect(issuesOf(song({ localLyricsContent: '第一行\n第二行', localLyricsOrigin: 'upload' }))).toContain('lyrics-untimed');
        expect(issuesOf(song({ localLyricsContent: '[00:01.00]第一行', localLyricsOrigin: 'upload' }))).not.toContain('lyrics-untimed');
    });

    it('flags each missing key metadata field, and treats a filename title as missing', () => {
        const issues = issuesOf(song({
            title: 'a',
            importedMetadata: { titleSource: 'filename', artistNames: [], albumName: '', comment: '' },
            releaseYear: undefined,
        }));
        expect(issues).toEqual(expect.arrayContaining(['no-title', 'no-artist', 'no-album', 'no-year']));
    });

    it('tells the three lyric sources apart', () => {
        // 内嵌 + 侧车：两种都存在时「没有歌词」不该出现
        const issues = issuesOf(song({ hasEmbeddedLyrics: true, localLyricsContent: '[00:01.00]词', localLyricsOrigin: 'sidecar' }));
        expect(issues).not.toContain('no-lyrics');
    });

    it('flags word-timed lyrics that were written before a lyric source changed', () => {
        const uploaded = {
            hasLocalLyrics: true,
            localLyricsContent: '[00:01.00]逐字稿',
            localLyricsOrigin: 'upload' as const,
        };
        expect(
            issuesOf(song({ ...uploaded, localLyricsIngestedAt: 1_000, localSidecarLyricsChangedAt: 2_000 })),
        ).toContain('system-outdated');
        expect(
            issuesOf(song({ ...uploaded, localLyricsIngestedAt: 1_000, embeddedLyricsChangedAt: 2_000 })),
        ).toContain('system-outdated');
        // 写库晚于两份来源的变化：逐字稿是最新的，不用重做
        expect(issuesOf(song({
            ...uploaded,
            localLyricsIngestedAt: 3_000,
            localSidecarLyricsChangedAt: 2_000,
            embeddedLyricsChangedAt: 2_500,
        }))).not.toContain('system-outdated');
        // 缺时间戳 = 未知（老记录），宁可不报
        expect(
            issuesOf(song({ ...uploaded, localSidecarLyricsChangedAt: 2_000 })),
        ).not.toContain('system-outdated');
        // 没有写库产物时谈不上「逐字稿过期」
        expect(issuesOf(song({
            localLyricsContent: '[00:01.00]外挂',
            localLyricsOrigin: 'sidecar',
            localLyricsIngestedAt: 1_000,
            localSidecarLyricsChangedAt: 2_000,
        }))).not.toContain('system-outdated');
    });

    it('counts the outdated issue in the filters and orders it after the timeline issues', () => {
        const stale = row({ issues: ['no-year', 'system-outdated'] });
        expect(metadataIssueCounts([stale])['system-outdated']).toBe(1);
        expect(orderedIssues(stale)).toEqual(['system-outdated', 'no-year']);
    });
});

describe('lyricsStateOf', () => {
    // 播放槽位就是库：老记录的槽位里装着外挂正文，库里确实存着这份歌词，所以「库」这一盏
    // 也要亮（2026-12-10 之前这里报 false，用户看到的是「数据库没有歌词」而正文就在库里）。
    it('sees the library copy behind a legacy sidecar slot', () => {
        expect(lyricsStateOf(song({
            hasLocalLyrics: true,
            localLyricsContent: '[00:01.00]外挂',
            localLyricsOrigin: 'sidecar',
        }))).toEqual({ library: true, embedded: false, sidecar: true });
    });

    it('keeps the sidecar light on after an upload overwrote the playback slot', () => {
        expect(lyricsStateOf(song({
            hasLocalLyrics: true,
            localLyricsContent: '[00:01.00]写回',
            localLyricsOrigin: 'upload',
            hasLocalSidecarLyrics: true,
            localSidecarLyricsContent: '[00:06.78]Lyrics by: Someone',
        }))).toEqual({ library: true, embedded: false, sidecar: true });
    });

    it('lights all three sources at once when all three are stored', () => {
        expect(lyricsStateOf(song({
            hasEmbeddedLyrics: true,
            embeddedLyricsContent: '[00:01.00]内嵌',
            hasLocalSidecarLyrics: true,
            localSidecarLyricsContent: '[00:02.00]外挂',
            hasLocalLyrics: true,
            localLyricsContent: '[00:03.00]写回',
            localLyricsOrigin: 'upload',
        }))).toEqual({ library: true, embedded: true, sidecar: true });
    });

    it('keeps a summary row (flag only, payload stripped) counted as a source', () => {
        expect(lyricsStateOf(song({
            hasLocalSidecarLyrics: true,
            hasEmbeddedLyrics: true,
        }))).toEqual({ library: false, embedded: true, sidecar: true });
    });

    it('keeps the old rule for records without an origin', () => {
        expect(lyricsStateOf(song({ localLyricsContent: '[00:01.00]旧库' })).library).toBe(true);
        expect(lyricsStateOf(song({ hasLocalLyrics: true })).library).toBe(true);
        expect(lyricsStateOf(song())).toEqual({ library: false, embedded: false, sidecar: false });
    });
});

describe('matchesIssueFilter', () => {
    it('treats key-missing as "any of the four"', () => {
        expect(matchesIssueFilter(row({ issues: ['no-year'] }), 'key-missing')).toBe(true);
        expect(matchesIssueFilter(row({ issues: ['no-cover'] }), 'key-missing')).toBe(false);
        expect(matchesIssueFilter(row({ issues: ['no-cover'] }), 'no-cover')).toBe(true);
    });

    it('all means "has any issue at all"', () => {
        expect(matchesIssueFilter(row({ issues: [] }), 'all')).toBe(false);
        expect(matchesIssueFilter(row({ issues: ['no-lyrics'] }), 'all')).toBe(true);
    });
});

describe('selectMetadataRows', () => {
    const rows = [
        row({ songId: 'a', title: 'A', artistDisplay: '甲', artists: ['甲'], year: 2001, addedAt: 10, modifiedAt: 10, issues: [] }),
        row({ songId: 'b', title: 'B', artistDisplay: '乙', artists: ['乙'], year: 2003, addedAt: 30, modifiedAt: 30, issues: ['no-lyrics', 'no-year'] }),
        row({ songId: 'c', title: 'C', artistDisplay: '甲', artists: ['甲'], year: 2003, addedAt: 20, modifiedAt: 20, issues: ['no-cover'] }),
    ];
    const playlists = [
        { id: 'p1', name: 'P', songIds: ['a', 'c'], kind: 'manual' },
    ] as unknown as LocalPlaylist[];

    it('ands the filters, and an empty one means "any"', () => {
        expect(selectMetadataRows(rows, { artist: '甲' }, 'title', playlists).map(r => r.songId)).toEqual(['a', 'c']);
        expect(selectMetadataRows(rows, { artist: '甲', year: 2003 }, 'title', playlists).map(r => r.songId)).toEqual(['c']);
        expect(selectMetadataRows(rows, { year: 2003 }, 'title', playlists).map(r => r.songId)).toEqual(['b', 'c']);
        expect(selectMetadataRows(rows, { playlistId: 'p1' }, 'title', playlists).map(r => r.songId)).toEqual(['a', 'c']);
        expect(selectMetadataRows(rows, {}, 'title', playlists)).toHaveLength(3);
    });

    it('year 0 means "no year"', () => {
        const noYear = [row({ songId: 'x', year: null }), row({ songId: 'y', year: 2003, issues: [] })];
        expect(selectMetadataRows(noYear, { year: 0 }, 'title', []).map(r => r.songId)).toEqual(['x']);
    });

    it('sorts the worst first by default', () => {
        expect(selectMetadataRows(rows, {}, 'issues', playlists).map(r => r.songId)).toEqual(['b', 'c', 'a']);
    });

    it('sorts by recency and by year', () => {
        expect(selectMetadataRows(rows, {}, 'recent', playlists).map(r => r.songId)).toEqual(['b', 'c', 'a']);
        // 年份相同（b=乙、c=甲）时按歌手名升序，所以 c 在 b 前面。
        expect(selectMetadataRows(rows, {}, 'year', playlists).map(r => r.songId)).toEqual(['c', 'b', 'a']);
    });

    it('sorts recent by the newer of addedAt and file modified time', () => {
        const mixed = [
            row({ songId: 'old-add-new-file', title: 'A', addedAt: 10, modifiedAt: 500 }),
            row({ songId: 'new-add-old-file', title: 'B', addedAt: 400, modifiedAt: 400 }),
            row({ songId: 'middle', title: 'C', addedAt: 200, modifiedAt: 300 }),
        ];
        expect(selectMetadataRows(mixed, {}, 'recent', []).map(r => r.songId)).toEqual([
            'old-add-new-file',
            'new-add-old-file',
            'middle',
        ]);
    });
});

describe('selectIssueRows', () => {
    const rows = [
        row({ songId: 'a', issues: [] }),
        row({ songId: 'b', issues: ['no-lyrics', 'no-year'] }),
        row({ songId: 'c', issues: ['no-cover'] }),
    ];

    it('keeps only the rows that match the picked issue', () => {
        expect(selectIssueRows(rows, 'all', 'issues').map(r => r.songId)).toEqual(['b', 'c']);
        expect(selectIssueRows(rows, 'no-lyrics', 'issues').map(r => r.songId)).toEqual(['b']);
        expect(selectIssueRows(rows, 'key-missing', 'issues').map(r => r.songId)).toEqual(['b']);
    });

    it('filters high-rated low-quality songs without relying on row issues', () => {
        const rows = [
            row({ songId: 'a', rating: 5, qualityTier: 'cd' }),
            row({ songId: 'b', rating: 4, qualityTier: 'lossy', issues: ['lossy-audio'] }),
            row({ songId: 'c', rating: 4, qualityTier: 'cd-plus-plus' }),
            row({ songId: 'd', rating: 3, qualityTier: 'lossy' }),
            row({ songId: 'e', rating: null, qualityTier: 'cd' }),
            row({ songId: 'f', rating: 5, qualityTier: 'unknown' }),
        ];
        expect(selectIssueRows(rows, 'high-rated-low-quality', 'issues').map(r => r.songId).sort()).toEqual(['a', 'b']);
        expect(metadataIssueCounts(rows)['high-rated-low-quality']).toBe(2);
        expect(matchesIssueFilter(rows[0], 'high-rated-low-quality')).toBe(true);
        expect(matchesIssueFilter(rows[2], 'high-rated-low-quality')).toBe(false);
        expect(matchesIssueFilter(rows[4], 'high-rated-low-quality')).toBe(false);
        expect(matchesIssueFilter(rows[5], 'high-rated-low-quality')).toBe(false);
    });
});

describe('metadataRatingsOf', () => {
    it('attaches ratings from the shelves and carries them to duplicate copies', () => {
        const songs = [
            song({ id: 'canonical', fileName: 'a.flac', filePath: 'Music/a.flac', fileSize: 123, fileLastModified: 456 }),
            song({ id: 'copy', fileName: 'a.flac', filePath: 'Music (1)/a.flac', fileSize: 123, fileLastModified: 456 }),
        ];
        const playlists = [
            { id: 'r4', name: '4 hearts', kind: 'rating', builtinStars: 4, songIds: ['canonical'] },
        ] as unknown as LocalPlaylist[];
        const ratings = metadataRatingsOf(songs, playlists);
        expect(ratings.get('canonical')).toBe(4);
        expect(ratings.get('copy')).toBe(4);
        expect(rowOf(songs[1], {}, ratings.get('copy') ?? null).rating).toBe(4);
        expect(rowOf(songs[0]).rating).toBeNull();
    });
});

describe('metadataFilterOptions', () => {
    it('lists what actually occurs, most common first', () => {
        const rows = [
            row({ songId: 'a', artists: ['甲', '乙'], year: 2001 }),
            row({ songId: 'b', artists: ['甲'], year: null }),
        ];
        const options = metadataFilterOptions(rows, [{ id: 'p', name: 'P', songIds: ['a'], kind: 'manual' }] as unknown as LocalPlaylist[]);
        expect(options.artists).toEqual([{ name: '甲', count: 2 }, { name: '乙', count: 1 }]);
        expect(options.years).toEqual([{ year: 2001, count: 1 }, { year: 0, count: 1 }]);
        expect(options.playlists).toEqual([{ id: 'p', name: 'P', count: 1 }]);
    });
});

describe('metadataIssueCounts', () => {
    it('counts every dropdown entry, including the key-missing group', () => {
        const rows = [
            row({ songId: 'a', issues: ['no-year'] }),
            row({ songId: 'b', issues: ['no-cover'] }),
            row({ songId: 'c', issues: [] }),
        ];
        const counts = metadataIssueCounts(rows);
        expect(counts.all).toBe(2);
        expect(counts['no-cover']).toBe(1);
        expect(counts['key-missing']).toBe(1);
        expect(counts['no-lyrics']).toBe(0);
    });
});

describe('applyCoverSizes', () => {
    it('adds and removes cover-small as sizes arrive', () => {
        const rows = [row({ songId: 'a', coverAssetId: 'c1', issues: ['no-year'] })];
        const small = applyCoverSizes(rows, { c1: { width: 256, height: 256 } });
        expect(small[0].issues).toEqual(['no-year', 'cover-small']);
        const big = applyCoverSizes(small, { c1: { width: 1024, height: 1024 } });
        expect(big[0].issues).toEqual(['no-year']);
    });

    it('leaves rows alone when the verdict does not change', () => {
        const rows = [row({ songId: 'a', coverAssetId: 'c1', issues: [] })];
        expect(applyCoverSizes(rows, { c1: null })[0]).toBe(rows[0]);
    });
});

describe('orderedIssues', () => {
    it('dedupes and keeps the declared order', () => {
        expect(orderedIssues(row({ issues: ['no-year', 'no-cover', 'no-year'] })))
            .toEqual(['no-cover', 'no-year']);
    });
});

describe('metadata pagination', () => {
    const ids = (count: number): string[] => Array.from({ length: count }, (_, index) => `s-${index}`);

    it('splits rows into pages of ten', () => {
        const rows = ids(25);
        expect(METADATA_PAGE_SIZE).toBe(10);
        expect(metadataPageCount(rows.length)).toBe(3);
        expect([...metadataPageRows(rows, 1)]).toEqual(ids(10));
        expect([...metadataPageRows(rows, 2)]).toEqual(ids(10).map(id => `s-${Number(id.slice(2)) + 10}`));
        expect([...metadataPageRows(rows, 3)]).toHaveLength(5);
    });

    it('treats an empty list as one page and clamps out-of-range pages', () => {
        expect(metadataPageCount(0)).toBe(1);
        expect(clampMetadataPage(7, 3)).toBe(1);
        expect([...metadataPageRows([], 4)]).toEqual([]);
        expect(clampMetadataPage(2, 25)).toBe(2);
        expect(clampMetadataPage(9, 25)).toBe(3);
        expect(clampMetadataPage(0, 25)).toBe(1);
        expect(clampMetadataPage(Number.NaN, 25)).toBe(1);
    });
});
