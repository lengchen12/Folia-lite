// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LyricsDraft } from '../../../src/services/lyrics/lyricsDraftModel';
import {
    buildFoliaLyricDocument,
    parseFoliaLyricDocument,
    serializeFoliaLyricDocument,
} from '../../../src/utils/lyrics/foliaLyricDocument';

// 2026-12-15：翻译工作台第 2/3/4 步共用的「写入曲库」。
// ① 草稿只存在缓存表里，不碰曲库——「暂存草稿」安全；真正写库的是这个动作。
// ② 第 2 步没有草稿时按来源建草稿、识别已有译文，再交给 acceptTranslationDraft 落盘。
// ③ 没有译文时什么都不写，草稿保留。

const getLyricsDraft = vi.fn();
const saveLyricsDraft = vi.fn();
const deleteLyricsDraft = vi.fn();
const getLocalSong = vi.fn();
const saveLocalSong = vi.fn();
const resolveLocalSongLyricVariants = vi.fn();

vi.mock('../../../src/services/lyrics/lyricsDraft', () => ({
    getLyricsDraft: (...args: unknown[]) => getLyricsDraft(...args),
    saveLyricsDraft: (...args: unknown[]) => saveLyricsDraft(...args),
    deleteLyricsDraft: (...args: unknown[]) => deleteLyricsDraft(...args),
    readAllLyricsDrafts: vi.fn(async () => []),
}));

vi.mock('../../../src/services/db', () => ({
    getLocalSong: (...args: unknown[]) => getLocalSong(...args),
    saveLocalSong: (...args: unknown[]) => saveLocalSong(...args),
}));

vi.mock('../../../src/services/localMusicService', () => ({
    LOCAL_MUSIC_UPDATED_EVENT: 'folia-local-music-updated',
}));

vi.mock('../../../src/utils/lyrics/localSongLyrics', () => ({
    resolveLocalSongLyrics: vi.fn(),
    resolveLocalSongLyricVariants: (...args: unknown[]) => resolveLocalSongLyricVariants(...args),
}));

const { writeTranslationToLibrary } = await import('../../../src/services/lyrics/lyricsDraftActions');

const fiaOf = (lines: { fullText: string; translation?: string }[]): string => serializeFoliaLyricDocument(
    buildFoliaLyricDocument(
        {
            lines: lines.map((line, index) => ({
                fullText: line.fullText,
                startTime: index,
                endTime: index + 1,
                words: [],
                ...(line.translation ? { translation: line.translation } : {}),
            })),
        },
        { song: { title: 'Song', artist: 'Artist' }, source: 'local' },
    ),
);

const draftOf = (fia: string, source: LyricsDraft['source'] = 'system'): LyricsDraft => ({
    songId: 'song-1',
    kind: 'import',
    fia,
    lines: 1,
    chars: 0,
    refined: false,
    source,
    createdAt: 1,
    restored: [],
});

describe('writeTranslationToLibrary（第 2/3/4 步共用的写入曲库）', () => {
    beforeEach(() => {
        getLyricsDraft.mockReset();
        saveLyricsDraft.mockReset();
        deleteLyricsDraft.mockReset();
        getLocalSong.mockReset();
        saveLocalSong.mockReset();
        resolveLocalSongLyricVariants.mockReset();
        getLocalSong.mockResolvedValue({ id: 'song-1', title: 'Song', localRef: { songId: 'song-1' } });
        saveLocalSong.mockImplementation(async (song: unknown) => song);
        saveLyricsDraft.mockImplementation(async (draft: LyricsDraft) => ({ ...draft, createdAt: 1, restored: [] }));
        // 中文歌的原文里混着已有译文：识别后拆开写进 .fia 的 translation 字段。
        const parsed = parseFoliaLyricDocument(fiaOf([
            { fullText: 'Every night in my dreams每个夜晚' },
            { fullText: 'Every night in my dreams' },
        ]));
        resolveLocalSongLyricVariants.mockResolvedValue({ system: parsed, sidecar: parsed, embedded: null });
    });

    it('已有草稿：写 .fia 与译文槽位、删草稿、广播刷新事件', async () => {
        getLyricsDraft.mockResolvedValue(draftOf(fiaOf([
            { fullText: 'Every night in my dreams每个夜晚' },
            { fullText: 'Every night in my dreams' },
        ])));
        const result = await writeTranslationToLibrary('song-1', 'zh', 'system');
        expect(result).toEqual({ lines: 2, translated: 1 });
        expect(saveLocalSong).toHaveBeenCalledTimes(1);
        const saved = saveLocalSong.mock.calls[0][0] as { localLyricsContent: string; localTranslationLyricsContent: string };
        const parsed = parseFoliaLyricDocument(saved.localLyricsContent);
        expect(parsed).not.toBeNull();
        expect(parsed!.lines[0].fullText).toBe('Every night in my dreams');
        expect(parsed!.lines[0].translation).toBe('每个夜晚');
        expect(saved.localTranslationLyricsContent).toContain('每个夜晚');
        expect(deleteLyricsDraft).toHaveBeenCalledWith('song-1');
    });

    it('没有草稿：按来源建草稿（并识别已有译文）再写库', async () => {
        getLyricsDraft.mockResolvedValue(null);
        const result = await writeTranslationToLibrary('song-1', 'zh', 'sidecar');
        expect(result).toEqual({ lines: 2, translated: 1 });
        expect(saveLyricsDraft).toHaveBeenCalled();
        expect(saveLyricsDraft.mock.calls[0][0].source).toBe('sidecar');
        expect(saveLocalSong).toHaveBeenCalledTimes(1);
        expect(deleteLyricsDraft).toHaveBeenCalledWith('song-1');
    });

    it('没有译文时什么都不写，草稿保留', async () => {
        getLyricsDraft.mockResolvedValue(draftOf(fiaOf([{ fullText: 'Every night in my dreams' }])));
        const result = await writeTranslationToLibrary('song-1', 'zh', 'system');
        expect(result).toEqual({ lines: 1, translated: 0 });
        expect(saveLocalSong).not.toHaveBeenCalled();
        expect(deleteLyricsDraft).not.toHaveBeenCalled();
    });
});
