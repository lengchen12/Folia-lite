import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildFoliaLyricDocument, parseFoliaLyricDocument, serializeFoliaLyricDocument } from '../../../src/utils/lyrics/foliaLyricDocument';
import type { LyricsDraft } from '../../../src/services/lyrics/lyricsDraftModel';

// test/unit/lyrics/lyricsPolish.test.ts
// The polish job is: read a draft's lines, ask the model in chunks, put the answers back where they
// came from, and store the result as a new revision of the same draft. The bridge and the cache are
// mocked so this stays a pure orchestration test; the provider side is covered by test/unit/ai.

const saveLyricsDraft = vi.fn();
const polishLyricLines = vi.fn();

vi.mock('../../../src/services/lyrics/lyricsDraft', () => ({
    saveLyricsDraft: (...args: unknown[]) => saveLyricsDraft(...args),
}));

vi.mock('../../../src/services/aiText', () => ({
    isMissingAiApiKeyError: (error: unknown) => /api key/i.test(String(error)),
    polishLyricLines: (...args: unknown[]) => polishLyricLines(...args),
}));

const { polishLyricsDraft } = await import('../../../src/services/lyrics/lyricsPolish');

const makeFia = (texts: string[]): string => serializeFoliaLyricDocument(buildFoliaLyricDocument(
    {
        lines: texts.map((text, index) => ({
            words: [{ text, startTime: index * 2, endTime: index * 2 + 1.8 }],
            startTime: index * 2,
            endTime: index * 2 + 1.8,
            fullText: text,
        })),
    },
    { source: 'asr' },
));

const makeDraft = (texts: string[]): LyricsDraft => ({
    songId: 'song-1',
    kind: 'asr',
    fia: makeFia(texts),
    lines: texts.length,
    chars: texts.join('').length,
    refined: false,
    createdAt: 1,
    params: { transcribeKind: 'sensevoice' },
});

const textsOf = (fia: string): string[] => (
    parseFoliaLyricDocument(fia)?.lines.map((line) => line.fullText) ?? []
);

beforeEach(() => {
    saveLyricsDraft.mockReset();
    polishLyricLines.mockReset();
    saveLyricsDraft.mockImplementation(async (input: Record<string, unknown>) => ({ ...input, createdAt: 2 }));
});

describe('polishLyricsDraft', () => {
    it('refuses a draft with nothing to proofread', async () => {
        const result = await polishLyricsDraft(makeDraft(['只有一行']), { request: polishLyricLines });
        expect(result).toEqual({ ok: false, failure: 'too-short' });
        expect(polishLyricLines).not.toHaveBeenCalled();
    });

    it('stores a new revision when a line changed', async () => {
        polishLyricLines.mockResolvedValue({ lines: ['第一句。', '第二句'] });
        const result = await polishLyricsDraft(makeDraft(['第一句', '第二句']), { request: polishLyricLines, meta: { title: '歌' } });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.changed).toBe(1);
        expect(result.lines).toBe(2);
        expect(polishLyricLines).toHaveBeenCalledWith(['第一句', '第二句'], { title: '歌' });
        expect(saveLyricsDraft).toHaveBeenCalledTimes(1);
        const input = saveLyricsDraft.mock.calls[0][0] as Record<string, unknown>;
        expect(input.refined).toBe(true);
        expect(input.kind).toBe('asr');
        expect(input.params).toEqual({ transcribeKind: 'sensevoice' });
        expect(textsOf(String(input.fia))).toEqual(['第一句。', '第二句']);
    });

    it('does not touch the draft when the model changed nothing', async () => {
        polishLyricLines.mockResolvedValue({ lines: ['第一句', '第二句'] });
        const result = await polishLyricsDraft(makeDraft(['第一句', '第二句']), { request: polishLyricLines });
        expect(result).toEqual({ ok: false, failure: 'unchanged' });
        expect(saveLyricsDraft).not.toHaveBeenCalled();
    });

    it('rejects a changed line count instead of corrupting the timings', async () => {
        polishLyricLines.mockResolvedValue({ lines: ['只有一句。'] });
        const result = await polishLyricsDraft(makeDraft(['一', '二']), { request: polishLyricLines });
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.failure).toBe('line-count-changed');
        expect(saveLyricsDraft).not.toHaveBeenCalled();
    });

    it('distinguishes a missing key from other failures', async () => {
        polishLyricLines.mockRejectedValue(new Error('OpenAI API key is not configured'));
        expect(await polishLyricsDraft(makeDraft(['一', '二']), { request: polishLyricLines }))
            .toEqual({ ok: false, failure: 'api-key-missing' });

        polishLyricLines.mockRejectedValue(new Error('network down'));
        const failed = await polishLyricsDraft(makeDraft(['一', '二']), { request: polishLyricLines });
        expect(failed.ok).toBe(false);
        if (failed.ok) return;
        expect(failed.failure).toBe('ai-failed');
        expect(failed.detail).toContain('network down');
    });

    it('sends long drafts in chunks and puts them back in order', async () => {
        const texts = Array.from({ length: 130 }, (_, index) => `第${index}句`);
        const draft = makeDraft(texts);
        polishLyricLines.mockImplementation(async (chunk: string[]) => ({
            lines: chunk.map((line) => `${line}。`),
        }));

        const result = await polishLyricsDraft(draft, { request: polishLyricLines });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.changed).toBe(130);
        expect(polishLyricLines.mock.calls.map((call) => (call[0] as string[]).length)).toEqual([60, 60, 10]);
        const input = saveLyricsDraft.mock.calls[0][0] as Record<string, unknown>;
        const saved = textsOf(String(input.fia));
        expect(saved.length).toBe(130);
        expect(saved[0]).toBe('第0句。');
        expect(saved[129]).toBe('第129句。');
    });

    it('reports a failed write instead of claiming success', async () => {
        polishLyricLines.mockResolvedValue({ lines: ['一。', '二。'] });
        saveLyricsDraft.mockResolvedValue(null);
        const result = await polishLyricsDraft(makeDraft(['一', '二']), { request: polishLyricLines });
        expect(result).toEqual({ ok: false, failure: 'write-failed' });
    });
});
