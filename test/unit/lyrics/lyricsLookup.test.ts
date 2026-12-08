import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseFoliaLyricDocument } from '../../../src/utils/lyrics/foliaLyricDocument';
import type { SongResult } from '../../../src/types';

// test/unit/lyrics/lyricsLookup.test.ts
// Lookup is trusted only as far as its line count fits the song's duration; anything else is
// "not found" rather than "wrong lyrics written to the library". This test covers that gate and
// the draft it produces (text only — the timing step is what adds times).

const getLocalSong = vi.fn();
const lookupSongLyrics = vi.fn();
const saveLyricsDraft = vi.fn();

vi.mock('../../../src/services/db', () => ({
    getLocalSong: (...args: unknown[]) => getLocalSong(...args),
}));

vi.mock('../../../src/services/lyrics/lyricsDraft', () => ({
    saveLyricsDraft: (...args: unknown[]) => saveLyricsDraft(...args),
}));

vi.mock('../../../src/services/aiText', () => ({
    isLyricLookupAvailable: () => true,
    isMissingAiApiKeyError: (error: unknown) => /api key/i.test(String(error)),
    lookupSongLyrics: (...args: unknown[]) => lookupSongLyrics(...args),
}));

vi.mock('../../../src/stores/useLyricSettingsStore', () => ({
    useLyricSettingsStore: { getState: () => ({ instrumentalGenres: ['Soundtrack', 'BGM'] }) },
}));

const { lookupLyricsForSong, saveLookupDraft } = await import('../../../src/services/lyrics/lyricsLookup');

const makeSong = (overrides: Record<string, unknown> = {}): SongResult => ({
    id: 'media-1',
    name: '夜曲',
    durationMs: 227000,
    localRef: { kind: 'local', songId: 'song-1' },
    ...overrides,
} as unknown as SongResult);

const lines = (count: number): string[] => Array.from({ length: count }, (_, index) => `第 ${index + 1} 句`);

beforeEach(() => {
    getLocalSong.mockReset();
    lookupSongLyrics.mockReset();
    saveLyricsDraft.mockReset();
    getLocalSong.mockResolvedValue(null);
    saveLyricsDraft.mockImplementation(async (input: Record<string, unknown>) => ({
        ...input,
        createdAt: 3,
    }));
});

describe('lookupLyricsForSong', () => {
    it('prefers the library title over a file name', async () => {
        getLocalSong.mockResolvedValue({
            title: '夜曲',
            importedMetadata: { title: '夜曲', artistNames: ['周杰伦'] },
        });
        lookupSongLyrics.mockResolvedValue({ found: true, confidence: 'high', lines: lines(60) });
        const result = await lookupLyricsForSong(makeSong({ name: 'track01' }), { request: lookupSongLyrics });
        expect(result.ok).toBe(true);
        expect(lookupSongLyrics).toHaveBeenCalledWith({ title: '夜曲', artist: '周杰伦', durationMs: 227000 });
    });

    it('refuses a song with neither metadata nor a usable name', async () => {
        getLocalSong.mockResolvedValue(null);
        const result = await lookupLyricsForSong(makeSong({ name: '' }), { request: lookupSongLyrics });
        expect(result).toEqual({ ok: false, failure: 'no-title' });
        expect(lookupSongLyrics).not.toHaveBeenCalled();
    });

    it('refuses a song that is not on disk', async () => {
        const result = await lookupLyricsForSong(makeSong({ localRef: undefined }), { request: lookupSongLyrics });
        expect(result).toEqual({ ok: false, failure: 'not-local' });
    });

    it('turns "I do not know this song" into not-found', async () => {
        lookupSongLyrics.mockResolvedValue({ found: false, confidence: 'low', lines: [] });
        const result = await lookupLyricsForSong(makeSong(), { request: lookupSongLyrics });
        expect(result).toEqual({ ok: false, failure: 'not-found' });
    });

    it('rejects text whose line count cannot fit the duration', async () => {
        lookupSongLyrics.mockResolvedValue({ found: true, confidence: 'high', lines: lines(4) });
        const result = await lookupLyricsForSong(makeSong(), { request: lookupSongLyrics });
        expect(result).toEqual({ ok: false, failure: 'unusable' });
    });

    it('keeps a low-confidence answer so the UI can warn about it', async () => {
        lookupSongLyrics.mockResolvedValue({ found: true, confidence: 'low', lines: lines(60) });
        const result = await lookupLyricsForSong(makeSong(), { request: lookupSongLyrics });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.confidence).toBe('low');
    });

    it('reports a provider failure without writing anything', async () => {
        lookupSongLyrics.mockRejectedValue(new Error('provider exploded'));
        const result = await lookupLyricsForSong(makeSong(), { request: lookupSongLyrics });
        expect(result).toMatchObject({ ok: false, failure: 'ai-failed' });
    });

    it('does not ask for lyrics of a song whose genre says it has none', async () => {
        getLocalSong.mockResolvedValue({
            title: 'Main Theme',
            importedMetadata: { title: 'Main Theme', artistNames: ['Someone'] },
            genres: ['Soundtrack'],
        });
        const result = await lookupLyricsForSong(makeSong({ name: 'Main Theme' }), { request: lookupSongLyrics });
        expect(result).toEqual({ ok: false, failure: 'instrumental-genre', detail: 'Soundtrack' });
        expect(lookupSongLyrics).not.toHaveBeenCalled();
    });

    it('lets the caller pass the genre list explicitly', async () => {
        getLocalSong.mockResolvedValue({
            title: 'Quiet Piece',
            importedMetadata: { title: 'Quiet Piece', artistNames: ['Someone'] },
            genres: ['BGM'],
        });
        const ignored = await lookupLyricsForSong(makeSong(), { request: lookupSongLyrics, instrumentalGenres: [] });
        expect(ignored.ok).toBe(false);
        expect(lookupSongLyrics).toHaveBeenCalledTimes(1);
        lookupSongLyrics.mockReset();
        const blocked = await lookupLyricsForSong(makeSong(), { request: lookupSongLyrics, instrumentalGenres: ['BGM'] });
        expect(blocked).toMatchObject({ ok: false, failure: 'instrumental-genre', detail: 'BGM' });
        expect(lookupSongLyrics).not.toHaveBeenCalled();
    });
});

describe('saveLookupDraft', () => {
    it('stores text with no timing, as a machine-provided draft', async () => {
        const draft = await saveLookupDraft(makeSong(), ['  第一句  ', '', '第二句']);
        expect(draft).not.toBeNull();
        const input = saveLyricsDraft.mock.calls[0][0] as { kind: string; lines: number; fia: string };
        expect(input.kind).toBe('asr');
        expect(input.lines).toBe(2);
        const parsed = parseFoliaLyricDocument(input.fia);
        expect(parsed?.lines.map((line) => line.fullText)).toEqual(['第一句', '第二句']);
        expect(parsed?.lines.every((line) => line.startTime === 0 && line.endTime === 0)).toBe(true);
        expect(parsed?.lines.every((line) => line.translation === undefined)).toBe(true);
    });

    it('refuses an empty answer', async () => {
        expect(await saveLookupDraft(makeSong(), ['', '   '])).toBeNull();
        expect(saveLyricsDraft).not.toHaveBeenCalled();
    });
});
