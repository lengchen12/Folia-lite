import { parseBilingualSplitResponse } from '../../../shared/lyricsTextPrompt.mjs';
import {
    isBilingualSplitAvailable,
    isMissingAiApiKeyError,
    splitBilingualLyricLines,
} from '../aiText';
import { applyDraftEditsPreservingWords, readDraftLines } from '../../utils/lyrics/lyricsDraftEdit';
import { saveLyricsDraft } from './lyricsDraft';
import type { LyricsDraft } from './lyricsDraftModel';
import type { BilingualTarget } from './bilingualRepair';

// src/services/lyrics/lyricsBilingualSplit.ts
// 「让模型把混在一行里的原文和已有译文分开」：只拆文本，不翻译、不造词。
// 只改草稿，不写曲库；改过的行保留行时间，逐字时间塌成整行一个词（见 applyDraftEditsPreservingWords）。

export type BilingualAiSplitFailure =
    | 'unavailable'
    | 'api-key-missing'
    | 'count-changed'
    | 'ai-failed'
    | 'write-failed';

export type BilingualAiSplitResult =
    | { ok: true; draft: LyricsDraft; splits: number; lines: number }
    | { ok: false; failure: BilingualAiSplitFailure; detail?: string };

type SplitRequest = (lines: string[], language: string) => Promise<unknown>;

export type SplitBilingualDraftOptions = {
    /** Injected in tests; production passes through to the IPC bridge. */
    request?: SplitRequest;
};

const messageOf = (error: unknown): string => {
    if (error instanceof Error) return error.message;
    return typeof error === 'string' ? error : '';
};

const compact = (value: string): string => value.replace(/\s+/g, '');

const SEPARATOR_ONLY = /^[\p{P}\p{S}]*$/u;

/**
 * Match both halves in order without overlapping them. Punctuation/symbol separators that the
 * model dropped between the two halves (`English / 中文`) are allowed; any other character in
 * the gap, or reused text, rejects the split.
 */
const isOrderedSplit = (original: string, first: string, second: string): boolean => {
    let from = 0;
    while (from <= original.length) {
        const start = original.indexOf(first, from);
        if (start < 0) return false;
        const afterFirst = start + first.length;
        const secondStart = original.indexOf(second, afterFirst);
        if (secondStart >= 0
            && SEPARATOR_ONLY.test(original.slice(0, start))
            && SEPARATOR_ONLY.test(original.slice(afterFirst, secondStart))
            && SEPARATOR_ONLY.test(original.slice(secondStart + second.length))) {
            return true;
        }
        from = start + 1;
    }
    return false;
};

/**
 * Accept only a true split of text that was already present: both halves must come from the
 * original line, and neither half may be the whole line (that would duplicate or invent text).
 */
const isGenuineSplit = (text: string, source: string, translation: string): boolean => {
    const original = compact(text);
    const sourcePart = compact(source);
    const translationPart = compact(translation);
    if (!original || !sourcePart || !translationPart) return false;
    if (sourcePart === original || translationPart === original) return false;
    return isOrderedSplit(original, sourcePart, translationPart)
        || isOrderedSplit(original, translationPart, sourcePart);
};

/**
 * Sends every line of the song to the model in one request: the model decides which rows are sung
 * lyrics and which are information lines that need no translation, and splits only the mixed rows
 * it can prove. Existing translations are never overwritten. A row count different from the input
 * fails the whole run: a shifted split would pair the wrong text.
 */
export const splitBilingualDraftWithAi = async (
    draft: LyricsDraft,
    target: BilingualTarget,
    options: SplitBilingualDraftOptions = {},
): Promise<BilingualAiSplitResult> => {
    const request = options.request ?? splitBilingualLyricLines;
    if (!options.request && !isBilingualSplitAvailable()) {
        return { ok: false, failure: 'unavailable' };
    }
    const rows = readDraftLines(draft.fia);
    if (rows.length === 0) {
        return { ok: false, failure: 'write-failed' };
    }

    const texts = new Map<number, string>();
    const translations = new Map<number, string>();
    let splits = 0;

    const sent = rows.filter(row => row.text.trim());
    if (sent.length === 0) {
        return { ok: true, draft, splits: 0, lines: rows.length };
    }
    const sourceLines = sent.map(row => row.text);
    let raw: unknown;
    try {
        raw = await request(sourceLines, target);
    } catch (error) {
        if (isMissingAiApiKeyError(error)) {
            return { ok: false, failure: 'api-key-missing' };
        }
        return { ok: false, failure: 'ai-failed', detail: messageOf(error) };
    }
    const parsed = parseBilingualSplitResponse(raw, sourceLines);
    if (!parsed.ok) {
        return {
            ok: false,
            failure: 'count-changed',
            detail: `${sourceLines.length} lines in, not as many rows back`,
        };
    }
    parsed.rows.forEach((entry, offset) => {
        const row = sent[offset];
        // Information rows need no translation; already translated rows are left untouched.
        if (entry.kind === 'info' || (row.translation ?? '').trim()) return;
        const source = entry.source.trim();
        const translation = entry.translation.trim();
        if (!isGenuineSplit(row.text, source, translation)) return;
        texts.set(row.index, source);
        translations.set(row.index, translation);
        splits += 1;
    });

    if (splits === 0) {
        return { ok: true, draft, splits: 0, lines: rows.length };
    }

    const fia = applyDraftEditsPreservingWords(draft.fia, { texts, translations });
    if (!fia) {
        return { ok: false, failure: 'write-failed' };
    }
    const saved = await saveLyricsDraft({
        songId: draft.songId,
        kind: draft.kind,
        fia,
        lines: readDraftLines(fia).length,
        chars: draft.chars,
        refined: draft.refined,
        params: draft.params,
        source: draft.source,
        restored: draft.restored,
    });
    if (!saved) {
        return { ok: false, failure: 'write-failed' };
    }
    return { ok: true, draft: saved, splits, lines: rows.length };
};
