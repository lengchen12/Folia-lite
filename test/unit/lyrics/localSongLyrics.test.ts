import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSong } from '@/types';
import {
    hasStaleLyricsSelection,
    resolveLocalSongLyrics,
    selectLocalSongLyricsSource,
} from '@/utils/lyrics/localSongLyrics';
import { buildUnifiedLocalSong } from '@/services/playbackAdapters';

// test/unit/lyrics/localSongLyrics.test.ts
// 2026-11-21 的歌词口径：数据库里存着的正文优先；设置里的「优先」只决定内嵌标签与同名外挂
// 同时存在时先用哪一份；没有「在线」这一类来源。

const { getLocalSongMock, saveLocalSongMock } = vi.hoisted(() => ({
    getLocalSongMock: vi.fn(),
    saveLocalSongMock: vi.fn(),
}));

vi.mock('@/services/db', () => ({
    getLocalSong: getLocalSongMock,
    saveLocalSong: saveLocalSongMock,
}));

// 解析器在 node 环境里会去起 Web Worker；这里只关心「选到哪一路来源」，解析交给它自己的测试。
vi.mock('@/utils/lyrics/LyricParserFactory', () => ({
    LyricParserFactory: {
        parse: vi.fn(async (input: { lrcContent?: string; textContent?: string }) => ({
            lines: [{ time: 0, text: String(input.lrcContent ?? input.textContent ?? '') }],
            isWordByWord: false,
        })),
    },
}));

const buildSong = (patch: Partial<LocalSong> = {}): LocalSong => ({
    id: 'local-song',
    fileName: 'song.flac',
    filePath: 'Library/song.flac',
    title: 'Song',
    titleOrigin: 'import',
    importedMetadata: { title: 'Song', titleSource: 'embedded', artistNames: [], albumName: '' },
    duration: 180000,
    fileSize: 1,
    mimeType: 'audio/flac',
    addedAt: 1,
    hasLocalLyrics: true,
    localLyricsContent: '[00:00.00]Local',
    hasEmbeddedLyrics: true,
    embeddedLyricsContent: '[00:00.00]Embedded',
    ...patch,
});

describe('local song lyric resolution', () => {
    beforeEach(() => {
        getLocalSongMock.mockReset();
        saveLocalSongMock.mockReset();
    });

    it('uses the stored sidecar lyrics when the priority is the local file', async () => {
        const song = buildSong();

        expect(selectLocalSongLyricsSource(song, 'local')).toBe('local');
        await expect(resolveLocalSongLyrics(song, 'local')).resolves.toMatchObject({ source: 'local' });
    });

    it('picks the playback copy by the source order, not the retired embedded-first setting', async () => {
        const song = buildSong();

        // 显式的 `selectLocalSongLyricsSource` 仍认这个参数（导出等旧路径在用），但播放选源按
        // 「来源顺序」的默认值走：设置里那个开关已经删了，不能让用户改不了的旋钮继续生效。
        expect(selectLocalSongLyricsSource(song, 'embedded')).toBe('embedded');
        await expect(resolveLocalSongLyrics(song, 'embedded')).resolves.toMatchObject({ source: 'local' });
    });

    it('falls back to the other stored copy when the preferred one is gone', () => {
        expect(selectLocalSongLyricsSource(buildSong({ hasLocalLyrics: false, localLyricsContent: undefined }), 'local'))
            .toBe('embedded');
        expect(selectLocalSongLyricsSource(buildSong({ hasEmbeddedLyrics: false, embeddedLyricsContent: undefined }), 'embedded'))
            .toBe('local');
    });

    it('has no online source any more: a legacy online match alone shows no lyrics', async () => {
        const onlyOnline = buildSong({
            hasLocalLyrics: false,
            localLyricsContent: undefined,
            hasEmbeddedLyrics: false,
            embeddedLyricsContent: undefined,
            matchedLyrics: { lines: [{ time: 0, text: 'online' }], isWordByWord: false } as never,
        });

        expect(selectLocalSongLyricsSource(onlyOnline, 'embedded')).toBeNull();
        await expect(resolveLocalSongLyrics(onlyOnline, 'embedded')).resolves.toMatchObject({ lyrics: null, source: null, status: { granularity: null, provenance: null } });
    });

    it('a song marked as instrumental shows no lyrics unless local or embedded is picked explicitly', async () => {
        const marked = buildSong({ markedPureMusic: true, matchedIsPureMusic: true, matchedLyrics: undefined });

        expect(selectLocalSongLyricsSource(marked, 'local')).toBeNull();
        await expect(resolveLocalSongLyrics(marked, 'local')).resolves.toMatchObject({ lyrics: null, source: null, status: { granularity: null, provenance: null } });
        expect(buildUnifiedLocalSong({ localSong: marked, matchedSong: null, coverUrl: null, preferOnlineMetadata: false }).isPureMusic).toBe(true);

        expect(selectLocalSongLyricsSource({ ...marked, lyricsSource: 'embedded' }, 'local')).toBe('embedded');
        expect(buildUnifiedLocalSong({ localSong: { ...marked, lyricsSource: 'embedded' }, matchedSong: null, coverUrl: null, preferOnlineMetadata: false }).isPureMusic).toBe(false);
    });

    it('keeps an explicit selection ahead of the automatic priority', () => {
        expect(selectLocalSongLyricsSource(buildSong({ lyricsSource: 'local' }), 'embedded')).toBe('local');
        expect(selectLocalSongLyricsSource(buildSong({ lyricsSource: 'embedded' }), 'local')).toBe('embedded');
    });

    it('falls back to the embedded tag when a pinned local source has nothing behind it', async () => {
        const stale = buildSong({
            lyricsSource: 'local',
            hasLocalLyrics: false,
            localLyricsContent: undefined,
        });

        expect(hasStaleLyricsSelection(stale)).toBe(true);
        expect(selectLocalSongLyricsSource(stale, 'local')).toBe('embedded');
        await expect(resolveLocalSongLyrics(stale, 'local')).resolves.toMatchObject({ source: 'embedded' });
    });

    it('falls back to the file when a pinned online source was dropped', async () => {
        const stale = buildSong({
            lyricsSource: 'online',
            matchedLyrics: undefined,
            matchedIsPureMusic: undefined,
            hasLocalLyrics: false,
            localLyricsContent: undefined,
        });

        expect(hasStaleLyricsSelection(stale)).toBe(true);
        expect(selectLocalSongLyricsSource(stale, 'embedded')).toBe('embedded');
        await expect(resolveLocalSongLyrics(stale, 'embedded')).resolves.toMatchObject({ source: 'embedded' });
    });

    it('reports no source when the database holds neither copy', async () => {
        const empty = buildSong({
            hasLocalLyrics: false,
            localLyricsContent: undefined,
            hasEmbeddedLyrics: false,
            embeddedLyricsContent: undefined,
        });

        await expect(resolveLocalSongLyrics(empty, 'local')).resolves.toMatchObject({ lyrics: null, source: null, status: { granularity: null, provenance: null } });
    });

    it('drops the stale source once, so the row stops reading as "no lyrics"', async () => {
        const stale = buildSong({ lyricsSource: 'local', hasLocalLyrics: false, localLyricsContent: undefined });
        const stored = { ...stale, localLyricsContent: undefined };
        getLocalSongMock.mockResolvedValue(stored);

        await resolveLocalSongLyrics(stale, 'local');
        await vi.waitFor(() => expect(saveLocalSongMock).toHaveBeenCalledTimes(1));
        expect(saveLocalSongMock.mock.calls[0][0]).toMatchObject({
            id: 'local-song',
            lyricsSource: undefined,
            hasManualLyricSelection: false,
            embeddedLyricsContent: '[00:00.00]Embedded',
        });
    });

    it('keeps a fresh selection alone', async () => {
        await resolveLocalSongLyrics(buildSong({ lyricsSource: 'embedded' }), 'local');
        expect(hasStaleLyricsSelection(buildSong({ lyricsSource: 'embedded' }))).toBe(false);
        expect(saveLocalSongMock).not.toHaveBeenCalled();
    });
});
