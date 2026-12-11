import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    buildFoliaLyricDocument,
    parseFoliaLyricDocument,
    serializeFoliaLyricDocument,
} from '../../../src/utils/lyrics/foliaLyricDocument';
import type { LyricsDraft } from '../../../src/services/lyrics/lyricsDraftModel';

// test/unit/lyrics/lyricsTranslate.test.ts
// Translation is a pairing job: line N's translation belongs to line N and to that line's timing.
// The orchestration is what is tested here (chunking, pairing, refusal on drift, draft-only write);
// the provider side is covered by test/unit/ai.

const saveLyricsDraft = vi.fn();
const translateLyricLines = vi.fn();

vi.mock('../../../src/services/lyrics/lyricsDraft', () => ({
    saveLyricsDraft: (...args: unknown[]) => saveLyricsDraft(...args),
}));

vi.mock('../../../src/services/aiText', () => ({
    isLyricTranslationAvailable: () => true,
    isMissingAiApiKeyError: (error: unknown) => /api key/i.test(String(error)),
    translateLyricLines: (...args: unknown[]) => translateLyricLines(...args),
}));

const { translateLyricsDraft } = await import('../../../src/services/lyrics/lyricsTranslate');

const makeDraft = (texts: string[]): LyricsDraft => ({
    songId: 'song-1',
    kind: 'asr',
    fia: serializeFoliaLyricDocument(buildFoliaLyricDocument(
        {
            lines: texts.map((text, index) => ({
                words: [{ text, startTime: index * 2, endTime: index * 2 + 1.8 }],
                startTime: index * 2,
                endTime: index * 2 + 1.8,
                fullText: text,
            })),
        },
        { source: 'asr' },
    )),
    lines: texts.length,
    chars: texts.join('').length,
    refined: false,
    createdAt: 1,
    params: { transcribeKind: 'sensevoice' },
});

const translationsOf = (fia: string): (string | undefined)[] => (
    parseFoliaLyricDocument(fia)?.lines.map((line) => line.translation) ?? []
);

beforeEach(() => {
    saveLyricsDraft.mockReset();
    translateLyricLines.mockReset();
    saveLyricsDraft.mockImplementation(async (input: Record<string, unknown>) => ({ ...input, createdAt: 2 }));
});

describe('translateLyricsDraft', () => {
    it('refuses a draft too short to be worth a round trip', async () => {
        const result = await translateLyricsDraft(makeDraft(['只有一行']), 'English', { request: translateLyricLines });
        expect(result).toEqual({ ok: false, failure: 'too-short' });
        expect(translateLyricLines).not.toHaveBeenCalled();
    });

    it('refuses an empty target language', async () => {
        const result = await translateLyricsDraft(makeDraft(['一句', '两句']), '   ', { request: translateLyricLines });
        expect(result).toEqual({ ok: false, failure: 'unavailable' });
    });

    it('stores the translations on the lines they came from', async () => {
        translateLyricLines.mockResolvedValue({ translations: ['first line', 'second line', 'third line'] });
        const draft = makeDraft(['第一句', '第二句', '第三句']);
        const result = await translateLyricsDraft(draft, 'English', { request: translateLyricLines });
        expect(result.ok).toBe(true);
        expect(translateLyricLines).toHaveBeenCalledWith(['第一句', '第二句', '第三句'], 'English');
        const saved = saveLyricsDraft.mock.calls[0][0] as { fia: string };
        expect(translationsOf(saved.fia)).toEqual(['first line', 'second line', 'third line']);
    });

    it('hands the song context to the model but keeps it out of the translation', async () => {
        translateLyricLines.mockResolvedValue({ translations: ['one', 'two'] });
        const result = await translateLyricsDraft(makeDraft(['一', '二']), 'English', {
            request: translateLyricLines,
            context: { title: 'Song', artist: 'Singer', album: 'Album' },
        });
        expect(result.ok).toBe(true);
        expect(translateLyricLines).toHaveBeenCalledWith(
            ['一', '二'],
            'English',
            { title: 'Song', artist: 'Singer', album: 'Album' },
        );
        const saved = saveLyricsDraft.mock.calls[0][0] as { fia: string };
        expect(translationsOf(saved.fia)).toEqual(['one', 'two']);
    });

    it('drops a whole chunk when the line count comes back different', async () => {
        translateLyricLines.mockResolvedValue({ translations: ['only one'] });
        const result = await translateLyricsDraft(makeDraft(['一', '二', '三']), 'English', { request: translateLyricLines });
        expect(result).toMatchObject({ ok: false, failure: 'count-changed' });
        expect(saveLyricsDraft).not.toHaveBeenCalled();
    });

    it('reports a missing key instead of a generic failure', async () => {
        translateLyricLines.mockRejectedValue(new Error('AI API key is missing'));
        const result = await translateLyricsDraft(makeDraft(['一', '二']), 'English', { request: translateLyricLines });
        expect(result).toEqual({ ok: false, failure: 'api-key-missing' });
    });

    it('does not overwrite a draft when every translation came back empty', async () => {
        translateLyricLines.mockResolvedValue({ translations: ['', ''] });
        const result = await translateLyricsDraft(makeDraft(['一', '二']), 'English', { request: translateLyricLines });
        expect(result).toMatchObject({ ok: false, failure: 'count-changed' });
        expect(saveLyricsDraft).not.toHaveBeenCalled();
    });
});
