import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    buildFoliaLyricDocument,
    parseFoliaLyricDocument,
    serializeFoliaLyricDocument,
} from '../../../src/utils/lyrics/foliaLyricDocument';
import type { LyricsDraft } from '../../../src/services/lyrics/lyricsDraftModel';

// test/unit/lyrics/lyricsBilingualSplit.test.ts
// AI split is a text-only fallback for lines the script heuristic cannot separate:
// it receives the whole song, skips information rows and must prove both halves came from the original line.

const saveLyricsDraft = vi.fn();
const splitBilingualLyricLines = vi.fn();

vi.mock('../../../src/services/lyrics/lyricsDraft', () => ({
    saveLyricsDraft: (...args: unknown[]) => saveLyricsDraft(...args),
}));

vi.mock('../../../src/services/aiText', () => ({
    isBilingualSplitAvailable: () => true,
    isMissingAiApiKeyError: (error: unknown) => /api key/i.test(String(error)),
    splitBilingualLyricLines: (...args: unknown[]) => splitBilingualLyricLines(...args),
}));

const { splitBilingualDraftWithAi } = await import('../../../src/services/lyrics/lyricsBilingualSplit');

const makeDraft = (lines: { text: string; translation?: string }[], source?: LyricsDraft['source']): LyricsDraft => ({
    songId: 'song-1',
    kind: 'import',
    fia: serializeFoliaLyricDocument(buildFoliaLyricDocument(
        {
            lines: lines.map((line, index) => ({
                fullText: line.text,
                startTime: index * 2,
                endTime: index * 2 + 1.8,
                words: [{ text: line.text, startTime: index * 2, endTime: index * 2 + 1.8 }],
                ...(line.translation ? { translation: line.translation } : {}),
            })),
        },
        { source: 'asr' },
    )),
    lines: lines.length,
    chars: lines.map(line => line.text).join('').length,
    refined: false,
    createdAt: 1,
    ...(source ? { source } : {}),
});

beforeEach(() => {
    saveLyricsDraft.mockReset();
    splitBilingualLyricLines.mockReset();
    saveLyricsDraft.mockImplementation(async (input: Record<string, unknown>) => ({ ...input, createdAt: 2 }));
});

describe('splitBilingualDraftWithAi', () => {
    it('stores only text that already existed in the line', async () => {
        splitBilingualLyricLines.mockResolvedValue({
            rows: [
                { kind: 'lyric', source: '水面に散った 琥珀の枯れ葉を', translation: '若能抵达你身边' },
                { kind: 'lyric', source: '二番', translation: '' },
            ],
        });
        const draft = makeDraft([
            { text: '水面に散った 琥珀の枯れ葉を若能抵达你身边' },
            { text: '二番' },
        ]);
        const result = await splitBilingualDraftWithAi(draft, 'zh', { request: splitBilingualLyricLines as never });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.splits).toBe(1);
        expect(splitBilingualLyricLines).toHaveBeenCalledWith(
            ['水面に散った 琥珀の枯れ葉を若能抵达你身边', '二番'],
            'zh',
        );
        const saved = saveLyricsDraft.mock.calls[0][0] as { fia: string; lines: number };
        const parsed = parseFoliaLyricDocument(saved.fia);
        expect(parsed?.lines.map(line => [line.fullText, line.translation ?? ''])).toEqual([
            ['水面に散った 琥珀の枯れ葉を', '若能抵达你身边'],
            ['二番', ''],
        ]);
        expect(saved.lines).toBe(2);
    });

    it('sends the whole song, marks information rows and never overwrites an existing translation', async () => {
        splitBilingualLyricLines.mockResolvedValue({
            rows: [
                { kind: 'info', source: '作词：某人', translation: '' },
                { kind: 'lyric', source: '一番', translation: '第一段' },
                { kind: 'lyric', source: '二番', translation: '第二段' },
            ],
        });
        const draft = makeDraft([
            { text: '作词：某人' },
            { text: '一番', translation: '第一段' },
            { text: '二番第二段' },
        ]);
        const result = await splitBilingualDraftWithAi(draft, 'zh', { request: splitBilingualLyricLines as never });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(splitBilingualLyricLines).toHaveBeenCalledWith(['作词：某人', '一番', '二番第二段'], 'zh');
        expect(result.splits).toBe(1);
        const saved = saveLyricsDraft.mock.calls[0][0] as { fia: string };
        const parsed = parseFoliaLyricDocument(saved.fia);
        expect(parsed?.lines.map(line => [line.fullText, line.translation ?? ''])).toEqual([
            ['作词：某人', ''],
            ['一番', '第一段'],
            ['二番', '第二段'],
        ]);
    });

    it('keeps the draft source when saving split rows', async () => {
        splitBilingualLyricLines.mockResolvedValue({
            rows: [{ kind: 'lyric', source: '水面に散った', translation: '若能抵达你身边' }],
        });
        const draft = makeDraft([{ text: '水面に散った若能抵达你身边' }], 'embedded');
        const result = await splitBilingualDraftWithAi(draft, 'zh', { request: splitBilingualLyricLines as never });
        expect(result).toMatchObject({ ok: true, splits: 1 });
        const saved = saveLyricsDraft.mock.calls[0][0] as { source?: string };
        expect(saved.source).toBe('embedded');
        if (result.ok) expect(result.draft.source).toBe('embedded');
    });

    it('leaves an information row that looks mixed untouched', async () => {
        splitBilingualLyricLines.mockResolvedValue({
            rows: [
                { kind: 'info', source: '作词：某人 Writer', translation: '某人 Writer' },
            ],
        });
        const draft = makeDraft([{ text: '作词：某人 Writer作词：某人 Writer' }]);
        const result = await splitBilingualDraftWithAi(draft, 'zh', { request: splitBilingualLyricLines as never });
        expect(result).toMatchObject({ ok: true, splits: 0 });
        expect(saveLyricsDraft).not.toHaveBeenCalled();
    });

    it('rejects a model answer that rewrites or invents text', async () => {
        splitBilingualLyricLines.mockResolvedValue({
            rows: [
                { kind: 'lyric', source: '水面に散った 琥珀の枯れ葉を', translation: '我想象的译文' },
            ],
        });
        const draft = makeDraft([{ text: '水面に散った 琥珀の枯れ葉を若能抵达你身边' }]);
        const result = await splitBilingualDraftWithAi(draft, 'zh', { request: splitBilingualLyricLines as never });
        expect(result).toMatchObject({ ok: true, splits: 0 });
        expect(saveLyricsDraft).not.toHaveBeenCalled();
    });

    it('returns nothing-to-split without writing when the model echoes the line as source', async () => {
        splitBilingualLyricLines.mockResolvedValue({
            rows: [{ kind: 'lyric', source: '原文だけ', translation: ' hallucinated' }],
        });
        const draft = makeDraft([{ text: '原文だけ' }]);
        const result = await splitBilingualDraftWithAi(draft, 'zh', { request: splitBilingualLyricLines as never });
        expect(result).toMatchObject({ ok: true, splits: 0 });
        expect(saveLyricsDraft).not.toHaveBeenCalled();
    });

    it('fails the run on a count mismatch', async () => {
        splitBilingualLyricLines.mockResolvedValue({ rows: [] });
        const draft = makeDraft([{ text: '一句', translation: '译文' }, { text: '二句' }]);
        const result = await splitBilingualDraftWithAi(draft, 'zh', { request: splitBilingualLyricLines as never });
        expect(result).toMatchObject({ ok: false, failure: 'count-changed' });
        expect(saveLyricsDraft).not.toHaveBeenCalled();
    });

    it('reports a missing API key separately', async () => {
        splitBilingualLyricLines.mockRejectedValue(new Error('AI API key is missing'));
        const draft = makeDraft([{ text: '一句' }]);
        const result = await splitBilingualDraftWithAi(draft, 'zh', { request: splitBilingualLyricLines as never });
        expect(result).toEqual({ ok: false, failure: 'api-key-missing' });
    });

    it('accepts halves separated by punctuation in the original line', async () => {
        splitBilingualLyricLines.mockResolvedValue({
            rows: [{ kind: 'lyric', source: 'Hello', translation: '你好' }],
        });
        const draft = makeDraft([{ text: 'Hello / 你好' }]);
        const result = await splitBilingualDraftWithAi(draft, 'zh', { request: splitBilingualLyricLines as never });
        expect(result).toMatchObject({ ok: true, splits: 1 });
        const saved = saveLyricsDraft.mock.calls[0][0] as { fia: string };
        const parsed = parseFoliaLyricDocument(saved.fia);
        expect(parsed?.lines[0]?.fullText).toBe('Hello');
        expect(parsed?.lines[0]?.translation).toBe('你好');
    });

    it('rejects overlapping halves even when both occur in the line', async () => {
        splitBilingualLyricLines.mockResolvedValue({
            rows: [{ kind: 'lyric', source: 'ab', translation: 'ba' }],
        });
        const draft = makeDraft([{ text: 'abab' }]);
        const result = await splitBilingualDraftWithAi(draft, 'zh', { request: splitBilingualLyricLines as never });
        expect(result).toMatchObject({ ok: true, splits: 0 });
        expect(saveLyricsDraft).not.toHaveBeenCalled();
    });
});
