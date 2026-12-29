import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSong } from '@/types';

const { resolveLyricsMock, applyAdjustmentsMock } = vi.hoisted(() => ({
    resolveLyricsMock: vi.fn(),
    applyAdjustmentsMock: vi.fn(async (entry: Record<string, unknown>) => ({ ...entry, offsetMs: 42 })),
}));

vi.mock('@/utils/lyrics/localSongLyrics', () => ({ resolveLocalSongLyrics: resolveLyricsMock }));
vi.mock('@/services/lyricExport/applyUserAdjustments', () => ({ applyUserAdjustments: applyAdjustmentsMock }));

const { collectSelectedLyrics } = await import('@/services/lyricExport/collectSelectedLyrics');

const song = (id: string, patch: Partial<LocalSong> = {}): LocalSong => ({
    id,
    fileName: `${id}.flac`,
    filePath: `Music/Album/${id}.flac`,
    title: id,
    titleOrigin: 'import',
    importedMetadata: { title: id, titleSource: 'tag', artistNames: ['Artist'] },
    duration: 1000,
    fileSize: 1,
    addedAt: 0,
    ...patch,
} as LocalSong);

const lyrics = (texts: string[]) => ({
    isWordByWord: false,
    lines: texts.map((fullText, index) => ({
        startTime: index * 1000,
        endTime: index * 1000 + 900,
        fullText,
        words: [],
    })),
});

beforeEach(() => {
    resolveLyricsMock.mockReset();
    applyAdjustmentsMock.mockClear();
});

describe('collectSelectedLyrics', () => {
    it('collects database, sidecar and embedded entries and keeps selection order', async () => {
        const sources: Record<string, { lyrics: ReturnType<typeof lyrics> | null; source: string | null }> = {
            local: { lyrics: lyrics(['database line']), source: 'local' },
            embedded: { lyrics: lyrics(['embedded line']), source: 'embedded' },
            online: { lyrics: lyrics(['online line']), source: 'online' },
            none: { lyrics: null, source: null },
            pure: { lyrics: lyrics(['此歌曲为没有填词的纯音乐，请您欣赏']), source: 'local' },
        };
        resolveLyricsMock.mockImplementation(async (item: LocalSong) => sources[item.id]);
        const progress = vi.fn();
        const result = await collectSelectedLyrics(
            [song('local'), song('embedded'), song('none'), song('online'), song('pure')],
            'local',
            { onProgress: progress },
        );

        expect(result.entries.map(entry => [entry.song.title, entry.source])).toEqual([
            ['local', 'local'],
            ['embedded', 'embedded'],
            ['online', 'online'],
        ]);
        expect(result.entries.every(entry => entry.offsetMs === 42)).toBe(true);
        expect(result.entries[0].localSongId).toBe('local');
        expect(typeof result.entries[0].offsetKey).toBe('number');
        expect(result.skipped.map(item => [item.songKey.replace(/^local:/, ''), item.reason])).toEqual([
            ['none', 'noLyrics'],
            ['pure', 'pureMusic'],
        ]);
        expect(progress).toHaveBeenCalledTimes(5);
        expect(progress).toHaveBeenLastCalledWith({ phase: 'collect', done: 5, total: 5 });
        expect(applyAdjustmentsMock).toHaveBeenCalledTimes(3);
        expect(applyAdjustmentsMock).toHaveBeenCalledWith(expect.objectContaining({
            offsetKey: result.entries[0].offsetKey,
            localPath: 'Music/Album/local',
        }));
    });

    it('stops collecting when the abort signal fires', async () => {
        resolveLyricsMock.mockResolvedValue({ lyrics: lyrics(['line']), source: 'local' });
        const controller = new AbortController();
        controller.abort();
        await expect(collectSelectedLyrics([song('a'), song('b')], 'local', { signal: controller.signal }))
            .rejects.toMatchObject({ name: 'AbortError' });
        expect(resolveLyricsMock).not.toHaveBeenCalled();
    });
});
