import 'fake-indexeddb/auto';

import { describe, expect, it } from 'vitest';
import type { LocalSong } from '@/types';
import { detectSongDuplicates } from '@/services/library/songDuplicates';

// test/unit/services/library/songDuplicates.test.ts
// Pure duplicate detection against constructed rows. The cases that matter are the user's real
// examples (千千阙歌/千千阕歌, 孤儿/孤儿仔, feat rewrite, live vs studio are not duplicates, retagged same file, same
// filePath), the rows that must stay out (hidden, missing by default, merged), grouping by connected
// components, evidence/warning tokens, suggested survivor order and the 30-group cap.

type SongSeed = {
    id: string;
    title: string;
    artists?: string[];
    album?: string;
    duration?: number;
    fileSize?: number;
    filePath?: string;
    addedAt?: number;
    availability?: 'missing';
    hiddenByUser?: boolean;
    mergedIntoId?: string;
    localCoverAssetId?: string;
    localLyricsContent?: string;
    releaseYear?: number;
};

const sizeForId = (id: string): number => {
    let hash = 7;
    for (let index = 0; index < id.length; index += 1) {
        hash = (hash * 31 + id.charCodeAt(index)) % 1_000_000_007;
    }
    return 100_000 + hash;
};

const makeSong = (seed: SongSeed): LocalSong => {
    const song: LocalSong & { mergedIntoId?: string } = {
        id: seed.id,
        fileName: `${seed.id}.flac`,
        filePath: seed.filePath ?? `Library/${seed.id}.flac`,
        duration: seed.duration ?? 240_000,
        fileSize: seed.fileSize ?? sizeForId(seed.id),
        mimeType: 'audio/flac',
        addedAt: seed.addedAt ?? 1_790_000_000_000,
        title: seed.title,
        titleOrigin: 'import',
        importedMetadata: {
            title: seed.title,
            titleSource: 'embedded',
            artistNames: seed.artists ?? ['歌手'],
            albumName: seed.album ?? '',
        },
        ...(seed.availability ? { availability: seed.availability } : {}),
        ...(seed.hiddenByUser ? { hiddenByUser: true } : {}),
        ...(seed.mergedIntoId ? { mergedIntoId: seed.mergedIntoId } : {}),
        ...(seed.localCoverAssetId ? { localCoverAssetId: seed.localCoverAssetId } : {}),
        ...(seed.localLyricsContent ? { localLyricsContent: seed.localLyricsContent } : {}),
        ...(seed.releaseYear ? { releaseYear: seed.releaseYear } : {}),
    };
    return song;
};

const idsOf = (songs: readonly LocalSong[]): string[] => songs.map(song => song.id).sort();

describe('detectSongDuplicates', () => {
    it('groups 千千阙歌 / 千千阕歌 by title typo', () => {
        const result = detectSongDuplicates([
            makeSong({ id: 'que', title: '千千阙歌', artists: ['陈慧娴'], album: '永远是你的朋友', duration: 296_000 }),
            makeSong({ id: 'que-typo', title: '千千阕歌', artists: ['陈慧娴'], album: '永远是你的朋友', duration: 296_400 }),
        ]);

        expect(result.groups).toHaveLength(1);
        const [group] = result.groups;
        expect(idsOf(group.songs)).toEqual(['que', 'que-typo']);
        expect(group.evidence).toContain('title-typo');
        expect(group.evidence).not.toContain('same-title-artist');
        expect(group.confidence).toBe('medium');
    });

    it('groups 孤儿 / 孤儿仔 by title typo', () => {
        const result = detectSongDuplicates([
            makeSong({ id: 'gu-er', title: '孤儿', artists: ['陈奕迅'], album: 'The Line-Up', duration: 222_933 }),
            makeSong({ id: 'gu-er-zai', title: '孤儿仔', artists: ['陈奕迅'], album: 'The Line-Up', duration: 222_933 }),
        ]);

        expect(result.groups).toHaveLength(1);
        const [group] = result.groups;
        expect(idsOf(group.songs)).toEqual(['gu-er', 'gu-er-zai']);
        expect(group.evidence).toContain('title-typo');
        expect(group.confidence).toBe('medium');
    });

    it('does not treat near-identical titles on different albums as the same song', () => {
        const result = detectSongDuplicates([
            makeSong({ id: 'wing-a', title: '有形的翅膀', artists: ['张韶涵'], album: '有形的翅膀', duration: 216_107 }),
            makeSong({ id: 'wing-b', title: '隐形的翅膀', artists: ['张韶涵'], album: '潘朵拉', duration: 224_081 }),
            makeSong({ id: 'dad', title: '听爸爸的话', artists: ['周杰伦'], album: '哎呦，不错哦', duration: 263_373 }),
            makeSong({ id: 'mom', title: '听妈妈的话', artists: ['周杰伦'], album: '依然范特西', duration: 265_573 }),
        ]);

        expect(result.groups).toEqual([]);
    });

    it('still groups a title typo when one side has no album tag', () => {
        const result = detectSongDuplicates([
            makeSong({ id: 'que', title: '千千阙歌', artists: ['陈慧娴'], album: '', duration: 296_000 }),
            makeSong({ id: 'que-typo', title: '千千阕歌', artists: ['陈慧娴'], album: '永远是你的朋友', duration: 296_400 }),
        ]);

        expect(result.groups).toHaveLength(1);
        expect(result.groups[0].evidence).toContain('title-typo');
    });

    it('groups a feat rewrite: featured artist moved from the title into artistNames', () => {
        const result = detectSongDuplicates([
            makeSong({
                id: 'feat-old',
                title: '孤儿 (feat. 苦荣)',
                artists: ['陈奕迅'],
                album: '1+1 合唱精选',
                duration: 222_933,
            }),
            makeSong({
                id: 'feat-new',
                title: '孤儿',
                artists: ['陈奕迅', '苦荣'],
                duration: 222_933,
            }),
        ]);

        expect(result.groups).toHaveLength(1);
        const [group] = result.groups;
        expect(idsOf(group.songs)).toEqual(['feat-new', 'feat-old']);
        expect(group.evidence).toEqual(['same-title-artist']);
        expect(group.confidence).toBe('medium');
    });

    it('does not group a live take and a studio take with different album and duration', () => {
        const result = detectSongDuplicates([
            makeSong({ id: 'live', title: '晴天', artists: ['周杰伦'], album: 'Live', duration: 269_000 }),
            makeSong({ id: 'studio', title: '晴天', artists: ['周杰伦'], album: '叶惠美', duration: 249_000 }),
        ]);

        expect(result.groups).toEqual([]);
    });

    it('marks a retagged file as same fingerprint with a different title', () => {
        const result = detectSongDuplicates([
            makeSong({
                id: 'fp-a',
                title: '晴天',
                artists: ['周杰伦'],
                album: '叶惠美',
                duration: 269_000,
                fileSize: 30_000_000,
            }),
            makeSong({
                id: 'fp-b',
                title: '七里香',
                artists: ['周杰伦'],
                album: '七里香',
                duration: 269_150,
                fileSize: 30_000_000,
            }),
        ]);

        expect(result.groups).toHaveLength(1);
        const [group] = result.groups;
        expect(idsOf(group.songs)).toEqual(['fp-a', 'fp-b']);
        expect(group.evidence).toEqual(['same-fingerprint', 'title-merely-different']);
        expect(group.warnings).toEqual(['different-album']);
        expect(group.confidence).toBe('high');
    });

    it('groups two rows sharing one filePath', () => {
        const result = detectSongDuplicates([
            makeSong({ id: 'path-a', title: 'A', artists: ['X'], filePath: 'Library/Dup.flac', duration: 200_000 }),
            makeSong({ id: 'path-b', title: 'B', artists: ['Y'], filePath: 'Library/Dup.flac', duration: 210_000 }),
        ]);

        expect(result.groups).toHaveLength(1);
        const [group] = result.groups;
        expect(idsOf(group.songs)).toEqual(['path-a', 'path-b']);
        expect(group.evidence).toEqual(['same-path']);
        expect(group.warnings).toEqual(['different-duration', 'different-artists']);
        expect(group.confidence).toBe('high');
    });

    it('excludes hidden and merged rows by default, and merged rows even when asked to include them', () => {
        const presentA = makeSong({ id: 'p-a', title: '千千阙歌', artists: ['陈慧娴'], album: 'A', duration: 296_000 });
        const presentB = makeSong({ id: 'p-b', title: '千千阕歌', artists: ['陈慧娴'], album: 'A', duration: 296_000 });
        const hidden = makeSong({
            id: 'hidden',
            title: '千千阙歌',
            artists: ['陈慧娴'],
            album: 'A',
            duration: 296_000,
            filePath: presentA.filePath,
            availability: 'missing',
            hiddenByUser: true,
        });
        const merged = makeSong({
            id: 'merged',
            title: '千千阙歌',
            artists: ['陈慧娴'],
            album: 'A',
            duration: 296_000,
            filePath: presentA.filePath,
            mergedIntoId: 'p-a',
        });
        const rows = [presentA, presentB, hidden, merged];

        const defaultResult = detectSongDuplicates(rows);
        expect(defaultResult.groups).toHaveLength(1);
        expect(idsOf(defaultResult.groups[0].songs)).toEqual(['p-a', 'p-b']);

        const included = detectSongDuplicates(rows, { includeMissing: true, includeHidden: true });
        expect(included.groups).toHaveLength(1);
        expect(idsOf(included.groups[0].songs)).toEqual(['hidden', 'p-a', 'p-b']);
        expect(included.groups[0].evidence).toContain('same-path');
    });

    it('pairs a present row with a missing row through the existing score when includeMissing is set', () => {
        const present = makeSong({
            id: 'present',
            title: 'Song',
            artists: ['Artist'],
            album: 'Album',
            duration: 240_000,
        });
        const missing = makeSong({
            id: 'missing',
            title: 'Song',
            artists: ['Artist'],
            album: 'Album',
            duration: 244_000,
            availability: 'missing',
        });

        expect(detectSongDuplicates([present, missing]).groups).toEqual([]);

        const result = detectSongDuplicates([present, missing], { includeMissing: true });
        expect(result.groups).toHaveLength(1);
        const [group] = result.groups;
        expect(idsOf(group.songs)).toEqual(['missing', 'present']);
        expect(group.evidence).toContain('present-missing');
        expect(group.warnings).toEqual(['missing-file', 'different-duration']);
        expect(group.confidence).toBe('high');
    });

    it('does not pair two missing rows nor a missing row that scores below the floor', () => {
        const missingA = makeSong({
            id: 'm-a',
            title: 'Song',
            artists: ['Artist'],
            album: 'Album',
            duration: 240_000,
            availability: 'missing',
        });
        const missingB = makeSong({
            id: 'm-b',
            title: 'Song',
            artists: ['Artist'],
            album: 'Album',
            duration: 240_000,
            availability: 'missing',
        });
        const present = makeSong({
            id: 'p-a',
            title: 'Song',
            artists: ['Artist'],
            album: 'Album',
            duration: 240_000,
        });
        const unrelatedMissing = makeSong({
            id: 'm-other',
            title: 'Totally Different',
            artists: ['Someone Else'],
            album: 'Other',
            duration: 100_000,
            availability: 'missing',
        });

        const onlyMissing = detectSongDuplicates([missingA, missingB], { includeMissing: true });
        expect(onlyMissing.groups).toEqual([]);

        const withUnrelated = detectSongDuplicates([present, unrelatedMissing], { includeMissing: true });
        expect(withUnrelated.groups).toEqual([]);
    });

    it('merges connected pairs into one group with the union of evidence', () => {
        const a = makeSong({ id: 'g-a', title: '千千阙歌', artists: ['陈慧娴'], album: 'A', duration: 296_000 });
        const b = makeSong({ id: 'g-b', title: '千千阕歌', artists: ['陈慧娴'], album: 'A', duration: 296_000 });
        // C is the same file as B (same path + size + duration), while A links to B by title typo.
        const c = makeSong({
            id: 'g-c',
            title: '千千阕歌',
            artists: ['陈慧娴'],
            album: 'A',
            duration: 296_000,
            fileSize: b.fileSize,
            filePath: b.filePath,
        });

        const result = detectSongDuplicates([a, b, c]);

        expect(result.groups).toHaveLength(1);
        const [group] = result.groups;
        expect(idsOf(group.songs)).toEqual(['g-a', 'g-b', 'g-c']);
        expect(group.evidence).toEqual([
            'same-path',
            'same-fingerprint',
            'same-identity-key',
            'same-title-artist',
            'title-typo',
        ]);
        expect(group.confidence).toBe('high');
    });

    it('sorts high-confidence groups before medium-confidence groups', () => {
        const result = detectSongDuplicates([
            makeSong({ id: 'med-a', title: '千千阙歌', artists: ['陈慧娴'], album: 'A', duration: 296_000 }),
            makeSong({ id: 'med-b', title: '千千阕歌', artists: ['陈慧娴'], album: 'A', duration: 296_000 }),
            makeSong({ id: 'high-a', title: 'X', artists: ['Y'], filePath: 'Library/Same.flac', duration: 200_000 }),
            makeSong({ id: 'high-b', title: 'Z', artists: ['W'], filePath: 'Library/Same.flac', duration: 200_000 }),
        ]);

        expect(result.groups).toHaveLength(2);
        expect(result.groups[0].confidence).toBe('high');
        expect(idsOf(result.groups[0].songs)).toEqual(['high-a', 'high-b']);
        expect(result.groups[1].confidence).toBe('medium');
        expect(idsOf(result.groups[1].songs)).toEqual(['med-a', 'med-b']);
    });

    it('suggests a present row over a missing row even when the missing row has richer metadata', () => {
        const present = makeSong({
            id: 'keep-present',
            title: 'Song',
            artists: ['Artist'],
            album: 'Album',
            duration: 240_000,
            addedAt: 2_000,
        });
        const missing = makeSong({
            id: 'keep-missing',
            title: 'Song',
            artists: ['Artist'],
            album: 'Album',
            duration: 242_000,
            addedAt: 1_000,
            availability: 'missing',
            localCoverAssetId: 'cover',
            localLyricsContent: '[00:01.00]lyrics',
            releaseYear: 2020,
        });

        const [group] = detectSongDuplicates([present, missing], { includeMissing: true }).groups;

        expect(group.suggestedKeepId).toBe('keep-present');
        expect(group.songs[0].id).toBe('keep-present');
    });

    it('prefers more complete metadata over an earlier addedAt when both rows are present', () => {
        const earlySparse = makeSong({
            id: 'early-sparse',
            title: '晴天',
            artists: ['周杰伦'],
            duration: 240_000,
            addedAt: 1_000,
        });
        const lateRich = makeSong({
            id: 'late-rich',
            title: '晴天',
            artists: ['周杰伦'],
            album: '叶惠美',
            duration: 240_000,
            addedAt: 2_000,
            localCoverAssetId: 'cover',
            localLyricsContent: '[00:01.00]lyrics',
            releaseYear: 2003,
        });

        const [group] = detectSongDuplicates([earlySparse, lateRich]).groups;

        expect(group.suggestedKeepId).toBe('late-rich');
        expect(group.songs[0].id).toBe('late-rich');
    });

    it('prefers the earlier addedAt when both rows are present with equal completeness', () => {
        const late = makeSong({
            id: 'late',
            title: '七里香',
            artists: ['周杰伦'],
            album: '七里香',
            duration: 240_000,
            addedAt: 2_000,
        });
        const early = makeSong({
            id: 'early',
            title: '七里香',
            artists: ['周杰伦'],
            album: '七里香',
            duration: 240_000,
            addedAt: 1_000,
        });

        const [group] = detectSongDuplicates([late, early]).groups;

        expect(group.suggestedKeepId).toBe('early');
        expect(group.songs.map(song => song.id)).toEqual(['early', 'late']);
    });

    it('caps the result at 30 groups by default and honours a smaller or zero limit', () => {
        const songs: LocalSong[] = [];
        for (let index = 0; index < 31; index += 1) {
            const filePath = `Library/Pair${index}.flac`;
            const artists = [`Artist ${index}`];
            songs.push(makeSong({
                id: `pair-${index}-a`,
                title: `Song ${index} A`,
                artists,
                filePath,
                duration: 200_000,
            }));
            songs.push(makeSong({
                id: `pair-${index}-b`,
                title: `Song ${index} B`,
                artists,
                filePath,
                duration: 200_000,
            }));
        }

        expect(detectSongDuplicates(songs).groups).toHaveLength(30);
        expect(detectSongDuplicates(songs, { limit: 3 }).groups).toHaveLength(3);
        expect(detectSongDuplicates(songs, { limit: 0 }).groups).toEqual([]);
    });

    it('does not group unrelated rows or a same-title song by another artist', () => {
        expect(detectSongDuplicates([
            makeSong({ id: 'u-a', title: '晴天', artists: ['周杰伦'], album: '叶惠美', duration: 269_000 }),
            makeSong({ id: 'u-b', title: '后来', artists: ['刘若英'], album: '我等你', duration: 300_000 }),
        ]).groups).toEqual([]);

        // 如愿 by 王菲 and 如愿 by 刘惜君 are two songs; the artist gate keeps them apart.
        expect(detectSongDuplicates([
            makeSong({ id: 'd-a', title: '如愿', artists: ['王菲'], album: 'A', duration: 240_000 }),
            makeSong({ id: 'd-b', title: '如愿', artists: ['刘惜君'], album: 'B', duration: 240_000 }),
        ]).groups).toEqual([]);
    });

    it('does not call a title typo when the durations are more than 1 s apart', () => {
        expect(detectSongDuplicates([
            makeSong({ id: 't-a', title: '千千阙歌', artists: ['陈慧娴'], album: 'A', duration: 296_000 }),
            makeSong({ id: 't-b', title: '千千阕歌', artists: ['陈慧娴'], album: 'A', duration: 320_000 }),
        ]).groups).toEqual([]);
    });

    it('scans a large unrelated library without quadratic pair explosion', () => {
        const songs = Array.from({ length: 3_000 }, (_, index) => makeSong({
            id: `bulk-${index}`,
            title: `Bulk song ${index}`,
            artists: [`Bulk artist ${index}`],
            duration: 120_000 + index * 37,
        }));
        const startedAt = performance.now();
        expect(detectSongDuplicates(songs).groups).toEqual([]);
        expect(performance.now() - startedAt).toBeLessThan(2_000);
    });
});
