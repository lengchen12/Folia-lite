import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LyricsDraft } from '../../../src/services/lyrics/lyricsDraftModel';
import { buildFoliaLyricDocument, serializeFoliaLyricDocument } from '../../../src/utils/lyrics/foliaLyricDocument';
import { readDraftLines } from '../../../src/utils/lyrics/lyricsDraftEdit';

// 2026-12-11 第 12 轮：用户点「还原」，屏幕上那行被拼成「Andy Love作词」——把译文直接接到原文后面。
// 元数据里那一行是「作词：Andy Love」，还原应该把这一行**原样**还回去，而不是拼接。

const getLyricsDraft = vi.fn();
const saveLyricsDraft = vi.fn();
const getLocalSong = vi.fn();
const resolveLocalSongLyricVariants = vi.fn();

vi.mock('../../../src/services/lyrics/lyricsDraft', () => ({
    getLyricsDraft: (...args: unknown[]) => getLyricsDraft(...args),
    saveLyricsDraft: (...args: unknown[]) => saveLyricsDraft(...args),
    deleteLyricsDraft: vi.fn(),
    readAllLyricsDrafts: vi.fn(async () => []),
}));

vi.mock('../../../src/services/db', () => ({
    getLocalSong: (...args: unknown[]) => getLocalSong(...args),
    saveLocalSong: vi.fn(),
}));

vi.mock('../../../src/services/localMusicService', () => ({
    LOCAL_MUSIC_UPDATED_EVENT: 'folia-local-music-updated',
}));

vi.mock('../../../src/utils/lyrics/localSongLyrics', () => ({
    resolveLocalSongLyrics: vi.fn(),
    resolveLocalSongLyricVariants: (...args: unknown[]) => resolveLocalSongLyricVariants(...args),
}));

vi.mock('../../../src/utils/lyrics/localLyricsUpload', () => ({
    applyUploadedLocalLyrics: vi.fn(async () => ({ ok: false })),
}));

const { restoreTranslationRow } = await import('../../../src/services/lyrics/lyricsDraftActions');

const fiaOf = (lines: { fullText: string; translation?: string }[]): string => serializeFoliaLyricDocument(
    buildFoliaLyricDocument(
        {
            lines: lines.map((line, index) => ({
                fullText: line.fullText,
                startTime: index,
                endTime: index + 1,
                words: [],
            })),
        },
        { song: { title: 'Song', artist: 'Artist' }, source: 'local' },
    ),
);

const draftOf = (lines: { fullText: string; translation?: string }[], restored: string[] = []): LyricsDraft => ({
    songId: 'song-1',
    kind: 'import',
    fia: fiaOf(lines),
    lines: lines.length,
    chars: 0,
    refined: false,
    source: 'system',
    createdAt: 1,
    restored,
});

describe('restoreTranslationRow（还原回元数据原样）', () => {
    beforeEach(() => {
        getLyricsDraft.mockReset();
        saveLyricsDraft.mockReset();
        getLocalSong.mockReset();
        resolveLocalSongLyricVariants.mockReset();
        getLocalSong.mockResolvedValue({ id: 'song-1', title: 'Song', localRef: { songId: 'song-1' } });
        saveLyricsDraft.mockImplementation(async (draft: LyricsDraft) => draft);
    });

    it('中文在前带分隔符的行：还原成元数据里的那一行，而不是把译文接到后面', async () => {
        getLyricsDraft.mockResolvedValue(draftOf([
            { fullText: 'Andy Love', translation: '作词' },
            { fullText: 'One more time' },
        ]));
        resolveLocalSongLyricVariants.mockResolvedValue({
            system: {
                lines: [
                    { fullText: '作词：Andy Love', startTime: 0, endTime: 1, words: [] },
                    { fullText: 'One more time', startTime: 1, endTime: 2, words: [] },
                ],
            },
        });

        const saved = await restoreTranslationRow('song-1', 0, 'zh', 'system', 'Andy Love', '作词');
        expect(saved).not.toBeNull();
        const lines = readDraftLines(saved!.fia);
        expect(lines[0].text).toBe('作词：Andy Love');
        expect(lines[0].translation).toBeUndefined();
        expect(saved!.restored).toContain('作词：Andy Love');
    });

    it('外文在前、中文在后的行：整行原样回去', async () => {
        getLyricsDraft.mockResolvedValue(draftOf([{ fullText: 'Every night in my dreams', translation: '每个夜晚' }]));
        resolveLocalSongLyricVariants.mockResolvedValue({
            system: { lines: [{ fullText: 'Every night in my dreams每个夜晚', startTime: 0, endTime: 1, words: [] }] },
        });

        const saved = await restoreTranslationRow(
            'song-1', 0, 'zh', 'system', 'Every night in my dreams', '每个夜晚',
        );
        expect(readDraftLines(saved!.fia)[0].text).toBe('Every night in my dreams每个夜晚');
    });

    it('来源里找不到这一句时退回拼接，行为不退化', async () => {
        getLyricsDraft.mockResolvedValue(draftOf([{ fullText: 'Hello', translation: '你好' }]));
        resolveLocalSongLyricVariants.mockResolvedValue({
            system: { lines: [{ fullText: 'Hello', startTime: 0, endTime: 1, words: [] }] },
        });

        const saved = await restoreTranslationRow('song-1', 0, 'zh', 'system', 'Hello', '你好');
        expect(readDraftLines(saved!.fia)[0].text).toBe('Hello你好');
    });

    it('已经还原过的行再点一次不算失败（返回草稿原样）', async () => {
        const draft = draftOf([{ fullText: '作词：Andy Love' }], ['作词：Andy Love']);
        getLyricsDraft.mockResolvedValue(draft);
        const again = await restoreTranslationRow('song-1', 0, 'zh', 'system', 'Andy Love', '作词');
        expect(again).toBe(draft);
    });
});
