import { describe, expect, it } from 'vitest';
import type { LocalSong } from '../../../../src/types';
import {
    annotateAlbumCoverMismatch,
    annotateArtistVariants,
    annotateDuplicates,
    fileSizeLabel,
    formatOf,
    type MetadataRow,
} from '../../../../src/services/metadata/metadataWorkspace';

// src/services/metadata/metadataDuplicates.test.ts
// 「疑似重复」与「歌手名多写法」都是纯函数：喂一批行，看标没标、标了几首。

const row = (overrides: Partial<MetadataRow> & { songId: string }): MetadataRow => ({
    title: 'Song',
    artists: ['A'],
    artistDisplay: 'A',
    album: null,
    year: null,
    comment: null,
    durationMs: 200000,
    addedAt: 0,
    coverUrl: null,
    coverAssetId: null,
    lyrics: { library: false, embedded: false, sidecar: false },
    lyricsOutdated: false,
    artifacts: { cover: false, lyrics: false, stems: false },
    issues: [],
    format: 'FLAC',
    fileSizeBytes: 42 * 1024 * 1024,
    duplicateCount: 0,
    artistVariants: [],
    genres: [],
    instrumentalGenre: null,
    bitrateKbps: null,
    lossless: null,
    ...overrides,
});

const song = (overrides: Partial<LocalSong>): LocalSong => ({
    id: 's1',
    fileName: 'track.flac',
    filePath: 'D:/music/track.flac',
    duration: 200000,
    fileSize: 42 * 1024 * 1024,
    mimeType: 'audio/flac',
    addedAt: 0,
    title: 'Track',
    titleOrigin: 'embedded',
    importedMetadata: { title: 'Track', titleSource: 'embedded', artistNames: ['A'] },
    ...overrides,
} as LocalSong);

describe('formatOf / fileSizeLabel', () => {
    it('读文件名后缀，大写；没有后缀才用 codec', () => {
        expect(formatOf(song({ fileName: 'a.flac' }))).toBe('FLAC');
        expect(formatOf(song({ fileName: 'b.WAV' }))).toBe('WAV');
        expect(formatOf(song({
            fileName: 'no-extension',
            audioFormat: { codec: 'MPEG 1 Layer 3' },
        }))).toBe('MPEG 1 LAYER 3');
        expect(formatOf(song({ fileName: 'no-extension' }))).toBeNull();
    });

    it('MB 一位小数，不到 1 MB 给 KB，没有大小给 null', () => {
        expect(fileSizeLabel(42.34 * 1024 * 1024)).toBe('42.3 MB');
        expect(fileSizeLabel(320 * 1024)).toBe('320 KB');
        expect(fileSizeLabel(null)).toBeNull();
        expect(fileSizeLabel(0)).toBeNull();
    });
});

describe('annotateDuplicates', () => {
    it('标题 + 歌手相同、时长相差 4 秒内算重复', () => {
        const rows = annotateDuplicates([
            row({ songId: 'a', title: 'Faded', artistDisplay: 'Alan Walker', durationMs: 200000 }),
            row({ songId: 'b', title: 'faded', artistDisplay: 'alan walker', durationMs: 201500 }),
            row({ songId: 'c', title: 'Faded', artistDisplay: 'Alan Walker', durationMs: 320000 }),
        ]);
        expect(rows[0].duplicateCount).toBe(1);
        expect(rows[0].issues).toContain('duplicate');
        expect(rows[1].duplicateCount).toBe(1);
        // 时长差 2 分钟：同一标题也不行，那是另一个版本。
        expect(rows[2].duplicateCount).toBe(0);
        expect(rows[2].issues).not.toContain('duplicate');
    });

    it('标点与空白不影响判定', () => {
        const rows = annotateDuplicates([
            row({ songId: 'a', title: 'Hey Jude!', artistDisplay: 'The Beatles' }),
            row({ songId: 'b', title: 'hey jude', artistDisplay: 'the  beatles' }),
        ]);
        expect(rows.map(item => item.duplicateCount)).toEqual([1, 1]);
    });

    it('不同歌手不算重复', () => {
        const rows = annotateDuplicates([
            row({ songId: 'a', title: 'Hello', artistDisplay: 'Adele' }),
            row({ songId: 'b', title: 'Hello', artistDisplay: 'Lionel Richie' }),
        ]);
        expect(rows.map(item => item.duplicateCount)).toEqual([0, 0]);
    });
});

describe('annotateArtistVariants', () => {
    it('大小写不同的拼写聚成一簇', () => {
        const rows = annotateArtistVariants([
            row({ songId: 'a', artists: ['Beyond'], artistDisplay: 'Beyond' }),
            row({ songId: 'b', artists: ['beyond'], artistDisplay: 'beyond' }),
            row({ songId: 'c', artists: ['BEYOND'], artistDisplay: 'BEYOND' }),
        ]);
        expect(rows.every(item => item.issues.includes('artist-variant'))).toBe(true);
        expect(rows[0].artistVariants).toEqual(['beyond', 'BEYOND']);
    });

    it('G.E.M. / GEM / 中文名混写也能认出来', () => {
        const rows = annotateArtistVariants([
            row({ songId: 'a', artists: ['G.E.M. 邓紫棋'], artistDisplay: 'G.E.M. 邓紫棋' }),
            row({ songId: 'b', artists: ['邓紫棋'], artistDisplay: '邓紫棋' }),
            row({ songId: 'c', artists: ['GEM'], artistDisplay: 'GEM' }),
        ]);
        expect(rows.every(item => item.issues.includes('artist-variant'))).toBe(true);
        expect(rows[1].artistVariants).toEqual(['G.E.M. 邓紫棋', 'GEM']);
    });

    it('互不相干的歌手不标', () => {
        const rows = annotateArtistVariants([
            row({ songId: 'a', artists: ['Adele'], artistDisplay: 'Adele' }),
            row({ songId: 'b', artists: ['周杰伦'], artistDisplay: '周杰伦' }),
        ]);
        expect(rows.map(item => item.artistVariants)).toEqual([[], []]);
        expect(rows.some(item => item.issues.includes('artist-variant'))).toBe(false);
    });
});

describe('annotateAlbumCoverMismatch', () => {
    it('同一专辑用了不同封面：这一组有封面的歌都标', () => {
        const rows = annotateAlbumCoverMismatch([
            row({ songId: 'a', album: 'Abbey Road', coverAssetId: 'cover-1' }),
            row({ songId: 'b', album: 'abbey road!', coverAssetId: 'cover-2' }),
            row({ songId: 'c', album: 'Abbey Road', coverAssetId: 'cover-1' }),
        ]);
        expect(rows.map(item => item.issues.includes('album-cover-mismatch'))).toEqual([true, true, true]);
    });

    it('同一专辑同一张封面：不标', () => {
        const rows = annotateAlbumCoverMismatch([
            row({ songId: 'a', album: 'Abbey Road', coverAssetId: 'cover-1' }),
            row({ songId: 'b', album: 'Abbey Road', coverAssetId: 'cover-1' }),
        ]);
        expect(rows.some(item => item.issues.includes('album-cover-mismatch'))).toBe(false);
    });

    it('同专辑有歌没封面、其余封面一致：只由 no-cover 管，不标不一致', () => {
        const rows = annotateAlbumCoverMismatch([
            row({ songId: 'a', album: 'Abbey Road', coverAssetId: 'cover-1' }),
            row({ songId: 'b', album: 'Abbey Road', coverAssetId: null }),
        ]);
        expect(rows.some(item => item.issues.includes('album-cover-mismatch'))).toBe(false);
    });

    it('不同专辑各用各的封面、或专辑名为空：不标', () => {
        const rows = annotateAlbumCoverMismatch([
            row({ songId: 'a', album: 'Album A', coverAssetId: 'cover-1' }),
            row({ songId: 'b', album: 'Album B', coverAssetId: 'cover-2' }),
            row({ songId: 'c', album: null, coverAssetId: 'cover-1' }),
            row({ songId: 'd', album: null, coverAssetId: 'cover-2' }),
        ]);
        expect(rows.some(item => item.issues.includes('album-cover-mismatch'))).toBe(false);
    });

    it('同名专辑分属不同歌手：不互相比较封面', () => {
        const rows = annotateAlbumCoverMismatch([
            row({ songId: 'a', album: 'Greatest Hits', artists: ['Queen'], coverAssetId: 'cover-1' }),
            row({ songId: 'b', album: 'Greatest Hits', artists: ['ABBA'], coverAssetId: 'cover-2' }),
        ]);
        expect(rows.some(item => item.issues.includes('album-cover-mismatch'))).toBe(false);
    });
});
