import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LyricData, SongResult } from '@/types';

// test/unit/lyricExport/currentSongExport.test.ts
// 单曲导出读的是这首歌在曲库里选定的那份歌词，不是屏幕上经过过滤与「作词/作曲」裁剪的那份：
// 把显示层的处理烘进文件会让它永久丢行，也会让单曲导出与批量导出对同一首歌给出不同结果。
// 只有曲库里什么都读不到时，才退回屏幕上那份。

const getLocalSongsMock = vi.hoisted(() => vi.fn());
const resolveLyricsMock = vi.hoisted(() => vi.fn());

vi.mock('@/services/db', async importOriginal => ({
    ...(await importOriginal<typeof import('@/services/db')>()),
    getLocalSongs: getLocalSongsMock,
}));
vi.mock('@/utils/lyrics/localSongLyrics', () => ({ resolveLocalSongLyrics: resolveLyricsMock }));

const { buildCurrentSongExportEntry } = await import('@/services/lyricExport/currentSongExport');

const lines = (...texts: string[]): LyricData => ({
    isWordByWord: false,
    lines: texts.map((fullText, index) => ({ startTime: index * 2, endTime: index * 2 + 1, fullText, words: [] })),
});

const localSong = (id: string): SongResult => ({
    id,
    name: 'Song',
    artists: [{ id: 1, name: 'Artist' }],
    album: { id: 0, name: '' },
    durationMs: 0,
    isLocal: true,
    localRef: { songId: id },
    sourceRef: { kind: 'local', mediaId: id },
} as unknown as SongResult);

beforeEach(() => {
    getLocalSongsMock.mockReset().mockResolvedValue([{
        id: 'l1',
        fileName: 'l1.flac',
        filePath: 'Artist/Album/l1.flac',
        title: 'Song',
        artist: 'Artist',
        album: 'Album',
        duration: 0,
    }]);
    resolveLyricsMock.mockReset().mockResolvedValue({ lyrics: null, source: null });
});

describe('buildCurrentSongExportEntry', () => {
    it('exports the source lyrics, not the filtered and staff-trimmed ones on screen', async () => {
        resolveLyricsMock.mockResolvedValue({ lyrics: lines('作词：someone', 'first line'), source: 'online' });

        const entry = await buildCurrentSongExportEntry({
            song: localSong('l1'),
            onScreenLyrics: lines('first line'),
            activeLocalLyricsSource: null,
            localLyricsPriority: 'local',
        });

        expect(entry?.lyrics.lines.map(line => line.fullText)).toEqual(['作词：someone', 'first line']);
        expect(entry?.song).toMatchObject({ title: 'Song', artist: 'Artist', key: 'local:l1' });
    });

    it('keeps the source the library picked, as playback does', async () => {
        resolveLyricsMock.mockResolvedValue({ lyrics: lines('embedded'), source: 'embedded' });

        const entry = await buildCurrentSongExportEntry({
            song: localSong('l1'),
            onScreenLyrics: null,
            activeLocalLyricsSource: null,
            localLyricsPriority: 'local',
        });

        expect(entry?.source).toBe('embedded');
        expect(entry?.lyrics.lines[0].fullText).toBe('embedded');
    });

    it('skips an instrumental placeholder, as the batch export does', async () => {
        resolveLyricsMock.mockResolvedValue({ lyrics: lines('纯音乐，请欣赏'), source: 'online' });

        const entry = await buildCurrentSongExportEntry({
            song: localSong('l1'),
            onScreenLyrics: lines('纯音乐，请欣赏'),
            activeLocalLyricsSource: null,
            localLyricsPriority: 'local',
        });

        expect(entry).toBeNull();
    });

    it('falls back to the lyrics on screen when the library has none for it', async () => {
        const entry = await buildCurrentSongExportEntry({
            song: localSong('l1'),
            onScreenLyrics: lines('on screen'),
            activeLocalLyricsSource: 'local',
            localLyricsPriority: 'local',
        });

        expect(entry?.lyrics.lines[0].fullText).toBe('on screen');
        expect(entry?.source).toBe('local');
    });
});
