import { describe, expect, it } from 'vitest';
import type { LocalSong } from '../../../../src/types';
import {
    annotateAlbumCoverMismatch,
    annotateArtistVariants,
    annotateDuplicates,
    clampMetadataPage,
    compareIssueGroupTitle,
    fileSizeLabel,
    formatOf,
    metadataIssuePages,
    metadataPageCount,
    metadataPageRows,
    selectIssueGroups,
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
    modifiedAt: 0,
    coverUrl: null,
    coverAssetId: null,
    lyrics: { library: false, embedded: false, sidecar: false },
    lyricsOutdated: false,
    artifacts: { cover: false, lyrics: false, stems: false },
    issues: [],
    format: 'FLAC',
    fileSizeBytes: null,
    duplicateCount: 0,
    artistVariants: [],
    genres: [],
    instrumentalGenre: null,
    bitrateKbps: null,
    lossless: null,
    qualityTier: 'unknown',
    qualitySpec: '',
    rating: null,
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
    it('标题 + 歌手且录制长度接近算重复，时长差太远不拆组', () => {
        const rows = annotateDuplicates([
            row({ songId: 'a', title: 'Faded', artistDisplay: 'Alan Walker', durationMs: 200000 }),
            row({ songId: 'b', title: 'faded', artistDisplay: 'alan walker', durationMs: 201500 }),
            row({ songId: 'c', title: 'Faded', artistDisplay: 'Alan Walker', durationMs: 320000 }),
        ]);
        expect(rows[0].duplicateCount).toBe(1);
        expect(rows[0].issues).toContain('duplicate');
        expect(rows[1].duplicateCount).toBe(1);
        // 与「匹配旧歌曲」共用 detectSongDuplicates：同标题+歌手但时长差太远不算重复。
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

    it('相同文件大小与时长（同指纹）即使标题不同也算重复', () => {
        const rows = annotateDuplicates([
            row({ songId: 'a', title: 'Faded', artistDisplay: 'Alan Walker', fileSizeBytes: 12_345_678, durationMs: 200000 }),
            row({ songId: 'b', title: 'Faded (Remaster)', artistDisplay: 'Alan Walker', fileSizeBytes: 12_345_678, durationMs: 200120 }),
        ]);
        expect(rows.map(item => item.duplicateCount)).toEqual([1, 1]);
    });

    it('同歌手、时长相近、标题只差一个字也算重复', () => {
        const rows = annotateDuplicates([
            row({ songId: 'a', title: '千千阙歌', artistDisplay: '陈慧娴', durationMs: 200000 }),
            row({ songId: 'b', title: '千千阕歌', artistDisplay: '陈慧娴', durationMs: 201000 }),
        ]);
        expect(rows.map(item => item.duplicateCount)).toEqual([1, 1]);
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

describe('compareIssueGroupTitle', () => {
    it('特殊符号最先，随后英文 A-Z，再中文按拼音 a-z；无名字放最后', () => {
        const names = ['周杰伦', 'Zebra', '《专辑》', '陈奕迅', 'Abbey Road', '', 'Adele'];
        expect([...names].sort(compareIssueGroupTitle)).toEqual([
            '《专辑》', 'Abbey Road', 'Adele', 'Zebra', '陈奕迅', '周杰伦', '',
        ]);
    });
});

describe('selectIssueGroups', () => {
    it('同一专辑的封面不一致：同专辑合成一组，跨专辑不串组', () => {
        const rows = annotateAlbumCoverMismatch([
            row({ songId: 'a', album: 'Abbey Road', artistDisplay: 'The Beatles', coverAssetId: 'cover-1' }),
            row({ songId: 'b', album: 'abbey road!', artistDisplay: 'The Beatles', coverAssetId: 'cover-2' }),
            row({ songId: 'c', album: 'Abbey Road', artistDisplay: 'The Beatles', coverAssetId: 'cover-1' }),
            row({ songId: 'x', album: 'Other Album', artistDisplay: 'Someone', coverAssetId: 'cover-3' }),
            row({ songId: 'y', album: 'Other Album', artistDisplay: 'Someone', coverAssetId: 'cover-4' }),
        ]);
        const groups = selectIssueGroups(rows, 'album-cover-mismatch');
        expect(groups).toHaveLength(2);
        const [ars, other] = groups;
        expect(ars.rows.map(item => item.songId).sort()).toEqual(['a', 'b', 'c']);
        expect(ars.title).toBe('Abbey Road · The Beatles');
        expect(ars.distinctCount).toBe(2);
        expect(other.rows.map(item => item.songId).sort()).toEqual(['x', 'y']);
        expect(other.title).toBe('Other Album · Someone');
        // 组之间按专辑名升序，不再按歌数排。
        expect(groups.map(group => group.title)).toEqual([
            'Abbey Road · The Beatles',
            'Other Album · Someone',
        ]);
    });

    it('同一专辑的封面不一致：组按专辑名升序（特殊符号→英文→中文拼音）', () => {
        const albums = ['周杰伦', 'Zebra', '《专辑》', '陈奕迅', 'Abbey Road'];
        const rows = annotateAlbumCoverMismatch(albums.flatMap((album, index) => [
            row({ songId: `a-${index}`, album, artists: ['A'], artistDisplay: 'A', coverAssetId: `cover-${index}-1` }),
            row({ songId: `b-${index}`, album, artists: ['A'], artistDisplay: 'A', coverAssetId: `cover-${index}-2` }),
        ]));
        const groups = selectIssueGroups(rows, 'album-cover-mismatch');
        expect(groups.map(group => group.title)).toEqual([
            '《专辑》 · A',
            'Abbey Road · A',
            'Zebra · A',
            '陈奕迅 · A',
            '周杰伦 · A',
        ]);
    });

    it('歌手名多种写法：互为变体的几首歌合成一组，不同歌手各自成组或不成组', () => {
        const rows = annotateArtistVariants([
            row({ songId: 'a', artists: ['Beyond'], artistDisplay: 'Beyond' }),
            row({ songId: 'b', artists: ['beyond'], artistDisplay: 'beyond' }),
            row({ songId: 'c', artists: ['BEYOND'], artistDisplay: 'BEYOND' }),
            row({ songId: 'x', artists: ['G.E.M. 邓紫棋'], artistDisplay: 'G.E.M. 邓紫棋' }),
            row({ songId: 'y', artists: ['邓紫棋'], artistDisplay: '邓紫棋' }),
            row({ songId: 'z', artists: ['Adele'], artistDisplay: 'Adele' }),
        ]);
        const groups = selectIssueGroups(rows, 'artist-variant');
        expect(groups).toHaveLength(2);
        const beyondGroup = groups.find(group => group.rows.some(item => item.songId === 'a'));
        expect(beyondGroup?.rows.map(item => item.songId).sort()).toEqual(['a', 'b', 'c']);
        expect(beyondGroup?.distinctCount).toBe(3);
        expect(beyondGroup?.title.split(' / ').sort()).toEqual(['BEYOND', 'Beyond', 'beyond']);
        const gemGroup = groups.find(group => group.rows.some(item => item.songId === 'x'));
        expect(gemGroup?.rows.map(item => item.songId).sort()).toEqual(['x', 'y']);
        expect(gemGroup?.distinctCount).toBe(2);
        // 没有变体的 Adele 不进任何组。
        expect(groups.some(group => group.rows.some(item => item.songId === 'z'))).toBe(false);
    });

    it('歌手名多种写法：组按歌手名升序，不按歌数排', () => {
        const rows = annotateArtistVariants([
            row({ songId: 'z1', artists: ['Zara'], artistDisplay: 'Zara' }),
            row({ songId: 'z2', artists: ['zara'], artistDisplay: 'zara' }),
            row({ songId: 'z3', artists: ['ZARA'], artistDisplay: 'ZARA' }),
            row({ songId: 'a1', artists: ['Adele'], artistDisplay: 'Adele' }),
            row({ songId: 'a2', artists: ['adele'], artistDisplay: 'adele' }),
        ]);
        const groups = selectIssueGroups(rows, 'artist-variant');
        expect(groups.map(group => group.rows.some(item => item.songId === 'a1') ? 'Adele' : 'Zara'))
            .toEqual(['Adele', 'Zara']);
    });

    it('疑似重复：同标题同歌手且时长接近的一组，时长差太远的行不并入', () => {
        const rows = annotateDuplicates([
            row({ songId: 'a', title: 'Faded', artistDisplay: 'Alan Walker', durationMs: 200000 }),
            row({ songId: 'b', title: 'faded', artistDisplay: 'alan walker', durationMs: 201500 }),
            row({ songId: 'c', title: 'Faded', artistDisplay: 'Alan Walker', durationMs: 320000 }),
        ]);
        const groups = selectIssueGroups(rows, 'duplicate');
        expect(groups).toHaveLength(1);
        expect(groups[0].kind).toBe('duplicate');
        expect(groups[0].rows.map(item => item.songId).sort()).toEqual(['a', 'b']);
        expect(groups[0].title).toContain('Faded');
        expect(groups[0].distinctCount).toBeNull();
    });

    it('疑似重复：组按歌名升序，不按歌数排', () => {
        const rows = annotateDuplicates([
            row({ songId: 'z1', title: 'Zebra', artistDisplay: 'A', durationMs: 200000 }),
            row({ songId: 'z2', title: 'Zebra', artistDisplay: 'A', durationMs: 200500 }),
            row({ songId: 'z3', title: 'Zebra', artistDisplay: 'A', durationMs: 201000 }),
            row({ songId: 'a1', title: 'Abbey Road', artistDisplay: 'A', durationMs: 200000 }),
            row({ songId: 'a2', title: 'abbey road!', artistDisplay: 'A', durationMs: 200500 }),
        ]);
        const groups = selectIssueGroups(rows, 'duplicate');
        expect(groups.map(group => group.title.split(' · ')[0])).toEqual(['Abbey Road', 'Zebra']);
    });

    it('其余问题统一按专辑分组，组按专辑名升序，无专辑最后', () => {
        const rows = [
            row({ songId: 'z', album: 'Zeta', issues: ['fake-lossless'] }),
            row({ songId: 'a', album: 'Alpha', issues: ['fake-lossless'] }),
            row({ songId: 'm', album: null, issues: ['fake-lossless'] }),
            row({ songId: 'a2', album: 'alpha!', issues: ['fake-lossless'] }),
        ];
        const groups = selectIssueGroups(rows, 'fake-lossless');
        expect(groups.map(group => group.kind)).toEqual(['album', 'album', 'album']);
        expect(groups.map(group => group.title)).toEqual(['Alpha', 'Zeta', '']);
        expect(groups[0].rows.map(item => item.songId).sort()).toEqual(['a', 'a2']);
        expect(groups[0].distinctCount).toBeNull();
        expect(groups[2].id).toBe('album:');
    });

    it('组内按同一套排序，组 id 稳定', () => {
        const rows = annotateDuplicates([
            row({ songId: 'a', title: 'Faded', artistDisplay: 'Alan Walker', durationMs: 200000, issues: ['no-cover', 'duplicate'] }),
            row({ songId: 'b', title: 'faded', artistDisplay: 'alan walker', durationMs: 201500, issues: ['duplicate'] }),
        ]);
        const first = selectIssueGroups(rows, 'duplicate');
        const reversed = selectIssueGroups([...rows].reverse(), 'duplicate');
        expect(first[0].id).toBe(reversed[0].id);
        expect(first[0].title).toBe(reversed[0].title);
        // 毛病多的在前。
        expect(first[0].rows.map(item => item.songId)).toEqual(['a', 'b']);
    });
});

describe('分组分页', () => {
    it('按行数预算分页：一页尽量塞满、不拆组，超过预算的组独占一页', () => {
        const groups = [
            { id: 'g-0', rows: [1, 2] },
            { id: 'g-1', rows: [1, 2, 3] },
            { id: 'g-2', rows: [1, 2, 3, 4, 5, 6] },
            { id: 'g-3', rows: [1] },
        ];
        const pages = metadataIssuePages(groups, 5);
        expect(pages.map(page => page.map(group => group.id))).toEqual([
            ['g-0', 'g-1'],
            ['g-2'],
            ['g-3'],
        ]);
    });

    it('不传页大小时与旧的每页 10 行一致', () => {
        expect(metadataPageCount(21)).toBe(3);
        expect(clampMetadataPage(0, 21)).toBe(1);
        expect(metadataPageRows([1, 2, 3], 1)).toEqual([1, 2, 3]);
    });
});
