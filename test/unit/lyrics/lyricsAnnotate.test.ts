import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    buildFoliaLyricDocument,
    parseFoliaLyricDocument,
    serializeFoliaLyricDocument,
} from '../../../src/utils/lyrics/foliaLyricDocument';
import type { LyricsDraft } from '../../../src/services/lyrics/lyricsDraftModel';

// test/unit/lyrics/lyricsAnnotate.test.ts
// The translation/romanization step only touches the lines the listener ticked, feeds whole chunks
// instead of single lines, and refuses a chunk whose line count came back different. Everything it
// writes goes into the draft, never the library.

const saveLyricsDraft = vi.fn();
const translateLyricLines = vi.fn();
const romanizeLyricLines = vi.fn();

vi.mock('../../../src/services/lyrics/lyricsDraft', () => ({
    saveLyricsDraft: (...args: unknown[]) => saveLyricsDraft(...args),
}));

vi.mock('../../../src/services/aiText', () => ({
    isLyricTranslationAvailable: () => true,
    isLyricRomanizationAvailable: () => true,
    isMissingAiApiKeyError: (error: unknown) => /api key/i.test(String(error)),
    translateLyricLines: (...args: unknown[]) => translateLyricLines(...args),
    romanizeLyricLines: (...args: unknown[]) => romanizeLyricLines(...args),
}));

const { romanizeDraftLines, translateDraftLines } = await import('../../../src/services/lyrics/lyricsAnnotate');

type LineSpec = { text: string; translation?: string; romanization?: string };

const makeDraft = (lines: LineSpec[]): LyricsDraft => ({
    songId: 'song-1',
    kind: 'import',
    fia: serializeFoliaLyricDocument(buildFoliaLyricDocument(
        {
            lines: lines.map((line, index) => ({
                words: [{ text: line.text, startTime: index * 2, endTime: index * 2 + 1.8 }],
                startTime: index * 2,
                endTime: index * 2 + 1.8,
                fullText: line.text,
                ...(line.translation ? { translation: line.translation } : {}),
            })),
        },
        { source: 'local' },
    )),
    lines: lines.length,
    chars: lines.reduce((total, line) => total + line.text.length, 0),
    refined: false,
    createdAt: 1,
});

const annotationsOf = (fia: string): { translation?: string; romanization?: string }[] => (
    parseFoliaLyricDocument(fia)?.lines.map((line) => ({
        translation: line.translation,
        romanization: (line as { romanization?: string }).romanization,
    })) ?? []
);

beforeEach(() => {
    saveLyricsDraft.mockReset();
    translateLyricLines.mockReset();
    romanizeLyricLines.mockReset();
    saveLyricsDraft.mockImplementation(async (input: Record<string, unknown>) => ({ ...input, createdAt: 2 }));
});

describe('translateDraftLines', () => {
    it('translates only the selected lines and keeps the others as they were', async () => {
        translateLyricLines.mockResolvedValue({ translations: ['third line', 'fourth line'] });
        const draft = makeDraft([
            { text: '第一句', translation: 'first line' },
            { text: '第二句' },
            { text: '第三句' },
            { text: '第四句' },
        ]);

        const result = await translateDraftLines(draft, [3, 2], 'English', { request: translateLyricLines });

        expect(result.ok).toBe(true);
        expect(translateLyricLines).toHaveBeenCalledWith(['第三句', '第四句'], 'English');
        const saved = saveLyricsDraft.mock.calls[0][0] as { fia: string };
        expect(annotationsOf(saved.fia).map(line => line.translation)).toEqual([
            'first line',
            undefined,
            'third line',
            'fourth line',
        ]);
    });

    it('refuses when nothing is selected', async () => {
        const result = await translateDraftLines(makeDraft([{ text: '一' }]), [], 'English', { request: translateLyricLines });
        expect(result).toEqual({ ok: false, failure: 'empty' });
        expect(translateLyricLines).not.toHaveBeenCalled();
    });

    it('refuses an empty target language', async () => {
        const result = await translateDraftLines(makeDraft([{ text: '一' }]), [0], '   ', { request: translateLyricLines });
        expect(result).toEqual({ ok: false, failure: 'unavailable' });
    });

    it('drops the chunk when the model returns a different number of lines', async () => {
        translateLyricLines.mockResolvedValue({ translations: ['only one'] });
        const result = await translateDraftLines(
            makeDraft([{ text: '一' }, { text: '二' }, { text: '三' }]),
            [0, 1, 2],
            'English',
            { request: translateLyricLines },
        );
        expect(result).toMatchObject({ ok: false, failure: 'count-changed' });
        expect(saveLyricsDraft).not.toHaveBeenCalled();
    });

    it('reports a missing key instead of a generic failure', async () => {
        translateLyricLines.mockRejectedValue(new Error('AI API key is missing'));
        const result = await translateDraftLines(makeDraft([{ text: '一' }]), [0], 'English', { request: translateLyricLines });
        expect(result).toEqual({ ok: false, failure: 'api-key-missing' });
    });
});

describe('romanizeDraftLines', () => {
    it('writes readings for the selected lines and leaves translations alone', async () => {
        romanizeLyricLines.mockResolvedValue({ romanizations: ['sakura', 'yozora'] });
        const draft = makeDraft([
            { text: '桜', translation: 'cherry blossom' },
            { text: '夜空' },
        ]);

        const result = await romanizeDraftLines(draft, [1, 0], { request: romanizeLyricLines });

        expect(result.ok).toBe(true);
        expect(romanizeLyricLines).toHaveBeenCalledWith(['桜', '夜空']);
        const saved = saveLyricsDraft.mock.calls[0][0] as { fia: string };
        expect(annotationsOf(saved.fia)).toEqual([
            { translation: 'cherry blossom', romanization: 'sakura' },
            { translation: undefined, romanization: 'yozora' },
        ]);
    });

    it('drops the chunk when the model returns a different number of readings', async () => {
        romanizeLyricLines.mockResolvedValue({ romanizations: ['sakura'] });
        const result = await romanizeDraftLines(makeDraft([{ text: '桜' }, { text: '夜空' }]), [0, 1], { request: romanizeLyricLines });
        expect(result).toMatchObject({ ok: false, failure: 'count-changed' });
        expect(saveLyricsDraft).not.toHaveBeenCalled();
    });
});
