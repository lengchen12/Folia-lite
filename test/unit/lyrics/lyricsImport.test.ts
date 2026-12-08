import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseFoliaLyricDocument } from '../../../src/utils/lyrics/foliaLyricDocument';
import type { LyricData, SongResult } from '../../../src/types';

// test/unit/lyrics/lyricsImport.test.ts
// The workspace import reads a file with the same parsers the library uses, but it only ever
// writes a draft: the user still reviews the text and the timing step still owns the clock.
// This test pins that split, plus the plain-text fallback (a valid input with no timing).

const parse = vi.fn();
const saveLyricsDraft = vi.fn();

vi.mock('../../../src/utils/lyrics/LyricParserFactory', () => ({
    LyricParserFactory: {
        parse: (...args: unknown[]) => parse(...args),
    },
}));

vi.mock('../../../src/services/lyrics/lyricsDraft', () => ({
    saveLyricsDraft: (...args: unknown[]) => saveLyricsDraft(...args),
}));

const { importLyricsFileIntoDraft } = await import('../../../src/services/lyrics/lyricsImport');

const makeSong = (overrides: Record<string, unknown> = {}): SongResult => ({
    id: 'media-1',
    name: '夜曲',
    durationMs: 227000,
    localRef: { kind: 'local', songId: 'song-1' },
    ...overrides,
} as unknown as SongResult);

const line = (fullText: string, startTime = 0, endTime = 0) => ({
    fullText,
    startTime,
    endTime,
    words: [{ text: fullText, startTime, endTime }],
});

const lyricsOf = (lines: ReturnType<typeof line>[]): LyricData => ({
    lines,
    isWordByWord: false,
});

beforeEach(() => {
    parse.mockReset();
    saveLyricsDraft.mockReset();
    saveLyricsDraft.mockImplementation(async (input: Record<string, unknown>) => ({
        ...input,
        createdAt: 1,
    }));
});

describe('importLyricsFileIntoDraft', () => {
    it('keeps the timing a timed file already carries', async () => {
        parse.mockResolvedValue(lyricsOf([line('第一句', 1.5, 4), line('第二句', 4, 7)]));
        const result = await importLyricsFileIntoDraft(makeSong(), {
            content: '[00:01.50]第一句\n[00:04.00]第二句',
            fileName: 'track.lrc',
        });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.timed).toBe(true);
        expect(result.lines).toBe(2);
        // 工作台右栏直接显示 result.text：带时间的文件必须把行首时间戳拼回去，
        // 否则用户看到的是一堆没有时间的纯文本。
        expect(result.text).toBe('[00:01.50] 第一句\n[00:04.00] 第二句');
        expect(parse).toHaveBeenCalledWith(expect.objectContaining({
            type: 'local',
            formatHint: undefined,
        }));
        const input = saveLyricsDraft.mock.calls[0][0] as { kind: string; songId: string; fia: string };
        expect(input.kind).toBe('import');
        expect(input.songId).toBe('song-1');
        const parsed = parseFoliaLyricDocument(input.fia);
        expect(parsed?.lines.map(entry => entry.startTime)).toEqual([1.5, 4]);
    });

    it('accepts plain text and leaves the timing to the aligner', async () => {
        parse.mockResolvedValue(lyricsOf([line('第一句'), line('第二句')]));
        const result = await importLyricsFileIntoDraft(makeSong(), {
            content: '第一句\n第二句',
            fileName: 'track.txt',
        });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.timed).toBe(false);
        // 没有时间的文件显示纯文本，不加假时间戳。
        expect(result.text).toBe('第一句\n第二句');
        const input = saveLyricsDraft.mock.calls[0][0] as { fia: string };
        const parsed = parseFoliaLyricDocument(input.fia);
        expect(parsed?.lines.every(entry => entry.startTime === 0 && entry.endTime === 0)).toBe(true);
        expect(parsed?.lines.map(entry => entry.fullText)).toEqual(['第一句', '第二句']);
    });

    it('drops metadata tags when it has to read the file as plain text', async () => {
        parse.mockRejectedValue(new Error('no parser'));
        const result = await importLyricsFileIntoDraft(makeSong(), {
            content: '\uFEFF[ar:周杰伦]\n[ti:夜曲]\n第一句\n\n第二句',
            fileName: 'track.krc',
        });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.timed).toBe(false);
        const input = saveLyricsDraft.mock.calls[0][0] as { fia: string };
        const parsed = parseFoliaLyricDocument(input.fia);
        expect(parsed?.lines.map(entry => entry.fullText)).toEqual(['第一句', '第二句']);
    });

    it('refuses an empty file', async () => {
        const result = await importLyricsFileIntoDraft(makeSong(), { content: '   \n  ' });
        expect(result).toEqual({ ok: false, failure: 'empty' });
        expect(saveLyricsDraft).not.toHaveBeenCalled();
    });

    it('refuses a song that is not on disk', async () => {
        const result = await importLyricsFileIntoDraft(makeSong({ localRef: undefined }), { content: '第一句' });
        expect(result).toEqual({ ok: false, failure: 'not-local' });
    });

    it('reports unreadable when every line disappears', async () => {
        parse.mockResolvedValue(lyricsOf([]));
        const result = await importLyricsFileIntoDraft(makeSong(), { content: '[ar:周杰伦]\n[ti:夜曲]', fileName: 'track.lrc' });
        expect(result).toEqual({ ok: false, failure: 'unreadable' });
    });

    it('reports unreadable when the draft cannot be stored', async () => {
        parse.mockResolvedValue(lyricsOf([line('第一句', 0, 1)]));
        saveLyricsDraft.mockResolvedValue(null);
        const result = await importLyricsFileIntoDraft(makeSong(), { content: 'x', fileName: 'track.lrc' });
        expect(result).toEqual({ ok: false, failure: 'unreadable' });
    });
});
