import { parseRomanizeResponse, parseTranslateResponse, planTextChunks } from '../../../shared/lyricsTextPrompt.mjs';
import {
    isLyricRomanizationAvailable,
    isLyricTranslationAvailable,
    isMissingAiApiKeyError,
    romanizeLyricLines,
    translateLyricLines,
    type TranslateLyricsContext,
} from '../aiText';
import { readDraftLines, writeLineAnnotations } from '../../utils/lyrics/lyricsDraftEdit';
import { saveLyricsDraft } from './lyricsDraft';
import type { LyricsDraft } from './lyricsDraftModel';

// src/services/lyrics/lyricsAnnotate.ts
// 「给选中的这几行加一层译注」：译文（translation）或读法（romanization）。
//
// 两件事都比「一次投喂一行」更适合整段投喂：模型看得见上下文，专有名词和语气能对上，行数也
// 只有一次对齐的机会——所以这里把选中行按 60 行分块发出去，回来时必须一行不多一行不少，
// 数量不符整块作废（错位一层会让后面每一行都配错）。
//
// 结果写回草稿本身，不写曲库：译注也是歌词的一部分，用户在工作台里看得到、改得动，
// 最后由「接受」统一进库。只动选中的行，没选的注解原样保留。

/** Fewest selected lines worth a round trip. */
const MIN_ANNOTATE_LINES = 1;

export type LyricAnnotateKind = 'translation' | 'romanization';

export type LyricAnnotateFailure =
    | 'empty'
    | 'unavailable'
    | 'api-key-missing'
    | 'count-changed'
    | 'ai-failed'
    | 'write-failed';

export type LyricAnnotateResult =
    | { ok: true; draft: LyricsDraft; lines: number }
    | { ok: false; failure: LyricAnnotateFailure; detail?: string };

type TranslateRequest = (lines: string[], language: string, context?: TranslateLyricsContext) => Promise<unknown>;
type RomanizeRequest = (lines: string[]) => Promise<unknown>;

export type AnnotateOptions = {
    /** Injected in tests; production passes through to the IPC bridge. */
    request?: unknown;
    /** 歌名/歌手/专辑：只用于让模型消歧义人名地名，不会被写进译文。 */
    context?: TranslateLyricsContext;
};

const messageOf = (error: unknown): string => {
    // 提示文案只收字符串：Error 取 message，别的一律空串，避免把对象拼成 [object Object]。
    if (error instanceof Error) return error.message;
    return typeof error === 'string' ? error : '';
};

/** Selected indices, sorted, without duplicates: "annotate these lines" is always a fixed run. */
const normalizedIndices = (fia: string, indices: readonly number[]): number[] => {
    const total = readDraftLines(fia).length;
    const seen = new Set<number>();
    const sorted: number[] = [];
    for (const index of indices) {
        if (!Number.isInteger(index) || index < 0 || index >= total || seen.has(index)) continue;
        seen.add(index);
        sorted.push(index);
    }
    return sorted.sort((left, right) => left - right);
};

const persist = async (draft: LyricsDraft, fia: string): Promise<LyricsDraft | null> => {
    return saveLyricsDraft({
        songId: draft.songId,
        kind: draft.kind,
        fia,
        lines: readDraftLines(fia).length,
        chars: draft.chars,
        refined: draft.refined,
        params: draft.params,
        // 识别结果要跟着草稿一起走：AI 翻译只加译文，不该把「用户手工还原过的行」或
        // 「这份草稿取自哪个来源」抹掉——第 4 步读的就是这里写下的草稿。
        source: draft.source,
        restored: draft.restored,
    });
};

/**
 * Translates the selected lines into `language` and stores the result as a new revision of the
 * draft. Lines that were not selected keep whatever translation they already had.
 */
export const translateDraftLines = async (
    draft: LyricsDraft,
    indices: readonly number[],
    language: string,
    options: AnnotateOptions = {},
): Promise<LyricAnnotateResult> => {
    const target = typeof language === 'string' ? language.trim() : '';
    const selected = normalizedIndices(draft.fia, indices);
    if (selected.length < MIN_ANNOTATE_LINES) {
        return { ok: false, failure: 'empty' };
    }
    if (!target) {
        return { ok: false, failure: 'unavailable' };
    }
    const request = (options.request as TranslateRequest | undefined) ?? translateLyricLines;
    if (!options.request && !isLyricTranslationAvailable()) {
        return { ok: false, failure: 'unavailable' };
    }

    const rows = readDraftLines(draft.fia);
    const translations = new Map<number, string>();
    for (const { start, end } of planTextChunks(selected.length)) {
        const chunk = selected.slice(start, end);
        const lines = chunk.map(index => rows[index].text);
        let raw: unknown;
        try {
            raw = options.context
                ? await request(lines, target, options.context)
                : await request(lines, target);
        } catch (error) {
            if (isMissingAiApiKeyError(error)) {
                return { ok: false, failure: 'api-key-missing' };
            }
            return { ok: false, failure: 'ai-failed', detail: messageOf(error) };
        }
        const parsed = parseTranslateResponse(raw, lines);
        if (!parsed.ok) {
            return { ok: false, failure: 'count-changed', detail: `${lines.length} lines in, not as many back` };
        }
        parsed.translations.forEach((text, offset) => {
            if (text) translations.set(chunk[offset], text);
        });
    }
    if (translations.size === 0) {
        return { ok: false, failure: 'count-changed', detail: 'every selected line came back empty' };
    }
    return finish(draft, { translations }, selected.length);
};

/**
 * Writes the reading of the selected lines and stores it as a new revision of the draft.
 */
export const romanizeDraftLines = async (
    draft: LyricsDraft,
    indices: readonly number[],
    options: AnnotateOptions = {},
): Promise<LyricAnnotateResult> => {
    const selected = normalizedIndices(draft.fia, indices);
    if (selected.length < MIN_ANNOTATE_LINES) {
        return { ok: false, failure: 'empty' };
    }
    const request = (options.request as RomanizeRequest | undefined) ?? romanizeLyricLines;
    if (!options.request && !isLyricRomanizationAvailable()) {
        return { ok: false, failure: 'unavailable' };
    }

    const rows = readDraftLines(draft.fia);
    const romanizations = new Map<number, string>();
    for (const { start, end } of planTextChunks(selected.length)) {
        const chunk = selected.slice(start, end);
        const lines = chunk.map(index => rows[index].text);
        let raw: unknown;
        try {
            raw = await request(lines);
        } catch (error) {
            if (isMissingAiApiKeyError(error)) {
                return { ok: false, failure: 'api-key-missing' };
            }
            return { ok: false, failure: 'ai-failed', detail: messageOf(error) };
        }
        const parsed = parseRomanizeResponse(raw, lines);
        if (!parsed.ok) {
            return { ok: false, failure: 'count-changed', detail: `${lines.length} lines in, not as many back` };
        }
        parsed.romanizations.forEach((text, offset) => {
            if (text) romanizations.set(chunk[offset], text);
        });
    }
    if (romanizations.size === 0) {
        return { ok: false, failure: 'count-changed', detail: 'every selected line came back empty' };
    }
    return finish(draft, { romanizations }, selected.length);
};

const finish = async (
    draft: LyricsDraft,
    annotations: { translations?: Map<number, string>; romanizations?: Map<number, string> },
    count: number,
): Promise<LyricAnnotateResult> => {
    const fia = writeLineAnnotations(draft.fia, annotations);
    if (!fia) {
        return { ok: false, failure: 'write-failed' };
    }
    const saved = await persist(draft, fia);
    if (!saved) {
        return { ok: false, failure: 'write-failed' };
    }
    return { ok: true, draft: saved, lines: count };
};
