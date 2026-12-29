import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSong } from '@/types';

// test/unit/lyricExport/collectLocalLyrics.test.ts
// 2026-11-21：导出只写「内嵌标签里那一份」——侧车文件本来就在磁盘上，别处看不见的内嵌歌词才值得写成文件。

const { localSongsMock, getLocalSongMock, saveLocalSongMock } = vi.hoisted(() => ({
    localSongsMock: vi.fn(),
    getLocalSongMock: vi.fn(),
    saveLocalSongMock: vi.fn(),
}));
vi.mock('@/services/db', () => ({
    getLocalSongs: localSongsMock,
    getLocalSong: getLocalSongMock,
    saveLocalSong: saveLocalSongMock,
}));
// node 环境里解析器会去起 Worker，这里只关心「哪一路来源进入导出」。
vi.mock('@/utils/lyrics/LyricParserFactory', () => ({
    LyricParserFactory: {
        parse: vi.fn(async (input: { lrcContent?: string; textContent?: string }) => ({
            isWordByWord: false,
            lines: [{ startTime: 1, endTime: 2, fullText: String(input.lrcContent ?? input.textContent ?? ''), words: [] }],
        })),
    },
}));

const { collectLocalLyrics } = await import('@/services/lyricExport/collectLocalLyrics');

const song = (id: string, patch: Partial<LocalSong>): LocalSong => ({
    id,
    fileName: `${id}.flac`,
    filePath: `Music/Album/${id}.flac`,
    title: id,
    titleOrigin: 'import',
    importedMetadata: { title: id, titleSource: 'filename', artistNames: ['Artist'] },
    duration: 1000,
    fileSize: 1,
    mimeType: 'audio/flac',
    addedAt: 0,
    ...patch,
} as LocalSong);

beforeEach(() => {
    localSongsMock.mockReset();
    getLocalSongMock.mockReset();
    saveLocalSongMock.mockReset();
});

describe('collectLocalLyrics', () => {
    it('exports only the lyrics that live inside the tag, with the audio path for naming', async () => {
        localSongsMock.mockResolvedValue([
            song('sidecar', { hasLocalLyrics: true, localLyricsContent: '[00:01.00]on disk' }),
            song('embedded', { hasEmbeddedLyrics: true, embeddedLyricsContent: '[00:01.00]in tags' }),
            song('none', {}),
        ]);

        const result = await collectLocalLyrics('local');

        expect(result.entries.map(entry => [entry.localPath, entry.lyrics.lines[0].fullText, entry.source])).toEqual([
            ['Music/Album/embedded', '[00:01.00]in tags', 'embedded'],
        ]);
        expect(result.entries[0].localSongId).toBe('embedded');
        expect(result.skipped).toEqual([]);
    });

    it('exports the tag copy even when the song also has a sidecar', async () => {
        const both = song('both', {
            hasLocalLyrics: true,
            localLyricsContent: '[00:01.00]on disk',
            hasEmbeddedLyrics: true,
            embeddedLyricsContent: '[00:01.00]in tags',
        });
        localSongsMock.mockResolvedValue([both]);

        // 导出的目标就是标签那一份；播放时选哪份不影响导出，所以旧的「优先档」不再改变结果。
        const result = await collectLocalLyrics('local');
        expect(result.entries).toHaveLength(1);
        expect(result.entries[0].lyrics.lines[0].fullText).toBe('[00:01.00]in tags');
        expect((await collectLocalLyrics('embedded')).entries).toHaveLength(1);
    });

    it('reports an embedded tag whose text is instrumental', async () => {
        localSongsMock.mockResolvedValue([
            song('inst', { hasEmbeddedLyrics: true, embeddedLyricsContent: '此歌曲为没有填词的纯音乐，请您欣赏' }),
        ]);
        const result = await collectLocalLyrics('local');
        expect(result.entries).toHaveLength(0);
        expect(result.skipped).toEqual([expect.objectContaining({ reason: 'pureMusic' })]);
    });
});
