import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSong } from '@/types';
import { resolveLocalSongLyricVariants } from '@/utils/lyrics/localSongLyrics';

// test/unit/lyrics/localSongLyricVariants.test.ts
// 歌词工作台第一步要同时展示「内嵌 / 外挂 / 系统」三种来源。之前它借的是播放用的
// `resolveLocalSongLyrics`：那条会被手动钉住的 `lyricsSource` 压成一份，所以工作台写库
// （钉到 local）之后内嵌的灯就永远是灭的、上传占走播放槽位之后外挂也没了。这里钉住：新入口
// 完全不看 `lyricsSource`，并且摘要行（只有标志位、没有正文）会按曲补读整行。

const { getLocalSongMock, repairMock, parseMock } = vi.hoisted(() => ({
    getLocalSongMock: vi.fn(),
    repairMock: vi.fn(),
    parseMock: vi.fn(),
}));

vi.mock('@/services/db', () => ({
    getLocalSong: getLocalSongMock,
}));

vi.mock('@/services/localMusicService', () => ({
    repairLocalSongLyrics: repairMock,
}));

vi.mock('@/utils/lyrics/LyricParserFactory', () => ({
    LyricParserFactory: {
        parse: (...args: unknown[]) => parseMock(...args),
    },
}));

const buildSong = (overrides: Partial<LocalSong> = {}): LocalSong => ({
    id: 'song-1',
    fileName: 'My Heart Will Go On.flac',
    fileSize: 1024,
    ...overrides,
} as LocalSong);

const parsedOf = (text: string) => ({ lines: [{ fullText: text, startTime: 0, endTime: 0 }], isWordByWord: false });

beforeEach(() => {
    getLocalSongMock.mockReset();
    repairMock.mockReset();
    parseMock.mockReset();
    parseMock.mockImplementation(async (input: { lrcContent?: string; textContent?: string }) => (
        parsedOf(String(input.lrcContent ?? input.textContent ?? ''))
    ));
});

describe('resolveLocalSongLyricVariants', () => {
    it('returns every stored source even when the playback source is pinned to local', async () => {
        const song = buildSong({
            hasEmbeddedLyrics: true,
            embeddedLyricsContent: '[00:01.00]内嵌',
            hasLocalSidecarLyrics: true,
            localSidecarLyricsContent: '[00:02.00]外挂',
            hasLocalLyrics: true,
            localLyricsContent: '[00:03.00]写回',
            localLyricsOrigin: 'upload',
            lyricsSource: 'local',
        });

        const variants = await resolveLocalSongLyricVariants(song);

        expect(variants.sidecar?.lines[0]?.fullText).toBe('[00:02.00]外挂');
        expect(variants.system?.lines[0]?.fullText).toBe('[00:03.00]写回');
        expect(variants.embedded?.lines[0]?.fullText).toBe('[00:01.00]内嵌');
        expect(getLocalSongMock).not.toHaveBeenCalled();
    });

    it('reloads the full row when the summary only carries flags', async () => {
        getLocalSongMock.mockResolvedValue(buildSong({
            hasLocalSidecarLyrics: true,
            localSidecarLyricsContent: '[00:02.00]外挂',
            hasLocalLyrics: true,
            localLyricsContent: '[00:03.00]写回',
            localLyricsOrigin: 'upload',
        }));

        const variants = await resolveLocalSongLyricVariants(buildSong({
            hasLocalSidecarLyrics: true,
            hasLocalLyrics: true,
            localLyricsOrigin: 'upload',
        }));

        expect(getLocalSongMock).toHaveBeenCalledWith('song-1');
        expect(variants.sidecar?.lines[0]?.fullText).toBe('[00:02.00]外挂');
        expect(variants.system?.lines[0]?.fullText).toBe('[00:03.00]写回');
    });

    it('repairs an embedded flag whose payload was stripped, then shows it', async () => {
        getLocalSongMock.mockResolvedValue(buildSong({
            hasEmbeddedLyrics: true,
            hasLocalLyrics: true,
            localLyricsContent: '[00:03.00]写回',
            localLyricsOrigin: 'upload',
        }));
        repairMock.mockResolvedValue(buildSong({
            hasEmbeddedLyrics: true,
            embeddedLyricsContent: '[00:01.00]修好的内嵌',
        }));

        const variants = await resolveLocalSongLyricVariants(buildSong({
            hasEmbeddedLyrics: true,
            hasLocalLyrics: true,
            localLyricsContent: '[00:03.00]写回',
            localLyricsOrigin: 'upload',
        }));

        expect(repairMock).toHaveBeenCalledWith('song-1');
        expect(variants.embedded?.lines[0]?.fullText).toBe('[00:01.00]修好的内嵌');
    });

    it('never invents a source that the row does not claim', async () => {
        const variants = await resolveLocalSongLyricVariants(buildSong());

        expect(variants).toEqual({ sidecar: null, system: null, embedded: null });
        expect(getLocalSongMock).not.toHaveBeenCalled();
        expect(repairMock).not.toHaveBeenCalled();
        expect(parseMock).not.toHaveBeenCalled();
    });
});
