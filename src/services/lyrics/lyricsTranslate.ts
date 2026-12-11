import { parseTranslateResponse, planTextChunks } from '../../../shared/lyricsTextPrompt.mjs';
import { isLyricTranslationAvailable, isMissingAiApiKeyError, translateLyricLines, type TranslateLyricsContext } from '../aiText';
import { readDraftLines, writeLineTranslations } from '../../utils/lyrics/lyricsDraftEdit';
import { saveLyricsDraft } from './lyricsDraft';
import type { LyricsDraft } from './lyricsDraftModel';

// src/services/lyrics/lyricsTranslate.ts
// 「给这份草稿加一层译文」：按行翻译，行数必须一一对上——译文要和原文行、以及那一行的
// 时间轴配对，错一行就全错，所以数量不符时整批作废。
//
// 只改草稿，不写曲库：译文和文本一样要用户先看到、再接受。

/** Fewest lines worth a round trip: one line is a lookup, not a translation job. */
const MIN_TRANSLATE_LINES = 2;

export type LyricTranslationFailure =
  | 'too-short'
  | 'unavailable'
  | 'api-key-missing'
  | 'count-changed'
  | 'ai-failed'
  | 'write-failed';

export type LyricTranslationResult =
  | { ok: true; draft: LyricsDraft; lines: number }
  | { ok: false; failure: LyricTranslationFailure; detail?: string };

type TranslateRequest = (lines: string[], language: string, context?: TranslateLyricsContext) => Promise<unknown>;

export type TranslateLyricsDraftOptions = {
    /** Injected in tests; production passes through to the IPC bridge. */
    request?: TranslateRequest;
    /** Song facts that disambiguate names; the prompt may use them but never prints them. */
    context?: TranslateLyricsContext;
};

const messageOf = (error: unknown): string => {
    // 提示文案只收字符串：Error 取 message，别的一律空串，避免把对象拼成 [object Object]。
    if (error instanceof Error) return error.message;
    return typeof error === 'string' ? error : '';
};

/**
 * Translates every line of one draft and stores the result as a new revision of that same draft.
 * A chunk whose line count comes back different fails the whole run: a shifted pairing would show
 * the wrong translation against every following line.
 */
export const translateLyricsDraft = async (
    draft: LyricsDraft,
    language: string,
    options: TranslateLyricsDraftOptions = {},
): Promise<LyricTranslationResult> => {
    const target = typeof language === 'string' ? language.trim() : '';
    if (!target) {
        return { ok: false, failure: 'unavailable' };
    }
    const request = options.request ?? translateLyricLines;
    if (!options.request && !isLyricTranslationAvailable()) {
        return { ok: false, failure: 'unavailable' };
    }

    const rows = readDraftLines(draft.fia);
    if (rows.length < MIN_TRANSLATE_LINES) {
        return { ok: false, failure: 'too-short' };
    }

    const translations = new Map<number, string>();
    for (const { start, end } of planTextChunks(rows.length)) {
        const chunk = rows.slice(start, end).map((row) => row.text);
        let raw: unknown;
        try {
            raw = options.context ? await request(chunk, target, options.context) : await request(chunk, target);
        } catch (error) {
            if (isMissingAiApiKeyError(error)) {
                return { ok: false, failure: 'api-key-missing' };
            }
            return { ok: false, failure: 'ai-failed', detail: messageOf(error) };
        }
        const parsed = parseTranslateResponse(raw, chunk);
        if (!parsed.ok) {
            return { ok: false, failure: 'count-changed', detail: `${chunk.length} lines in, not as many back` };
        }
        parsed.translations.forEach((line, offset) => {
            const index = start + offset;
            if (line) translations.set(index, line);
        });
    }

    if (translations.size === 0) {
        return { ok: false, failure: 'count-changed', detail: 'every line came back empty' };
    }

    const fia = writeLineTranslations(draft.fia, translations);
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
        restored: draft.restored,
    });
    if (!saved) {
        return { ok: false, failure: 'write-failed' };
    }
    return { ok: true, draft: saved, lines: rows.length };
};
