// src/services/lyrics/lyricsPolish.ts
// Asks the model the user configured to proofread a draft we already have: punctuation, spacing
// and obvious homophone mistakes, with the line count held fixed so the timings stay valid.
//
// This is deliberately not a second transcriber. The audio never leaves the machine; what is sent
// is the text of one draft, in chunks, because the answer to a long song would otherwise run into
// the output-token cap and come back truncated.

import { parsePolishResponse, planPolishChunks } from '../../../shared/lyricsPolishPrompt.mjs';
import { isMissingAiApiKeyError, polishLyricLines, type LyricsPolishMeta } from '../aiText';
import { readDraftLines, reviseDraftFia } from '../../utils/lyrics/lyricsDraftEdit';
import { saveLyricsDraft } from './lyricsDraft';
import type { LyricsDraft } from './lyricsDraftModel';

/** Fewest lines worth a round trip: one line has nothing to compare, and a title alone is noise. */
const MIN_POLISH_LINES = 2;

export type LyricsPolishFailure =
  | 'too-short'
  | 'ai-unavailable'
  | 'api-key-missing'
  | 'line-count-changed'
  | 'unchanged'
  | 'ai-failed'
  | 'write-failed';

export type LyricsPolishResult =
  | { ok: true; draft: LyricsDraft; changed: number; lines: number }
  | { ok: false; failure: LyricsPolishFailure; detail?: string };

type PolishRequest = (lines: string[], meta: LyricsPolishMeta) => Promise<unknown>;

export type PolishLyricsDraftOptions = {
    meta?: LyricsPolishMeta;
    /** Injected in tests; production passes through to the IPC bridge. */
    request?: PolishRequest;
};

const messageOf = (error: unknown): string => {
    // 提示文案只收字符串：Error 取 message，别的一律空串，避免把对象拼成 [object Object]。
    if (error instanceof Error) return error.message;
    return typeof error === 'string' ? error : '';
};

/** Runs every chunk in order. One bad chunk fails the whole polish: a half-edited draft is worse. */
const polishLinesInChunks = async (
    lines: string[],
    request: PolishRequest,
    meta: LyricsPolishMeta,
): Promise<string[]> => {
    const polished: Array<string> = new Array<string>(lines.length);
    for (const { start, end } of planPolishChunks(lines.length)) {
        const chunk = lines.slice(start, end);
        const raw = await request(chunk, meta);
        const parsed = parsePolishResponse(raw, chunk);
        parsed.lines.forEach((line, offset) => {
            polished[start + offset] = line;
        });
    }
    return polished;
};

/**
 * Polishes one draft and stores the result as a new revision of that same draft. Nothing is written
 * to the library: accepting the draft is still the user's click in the content section, which is
 * what shows the diff.
 */
export const polishLyricsDraft = async (
    draft: LyricsDraft,
    options: PolishLyricsDraftOptions = {},
): Promise<LyricsPolishResult> => {
    const rows = readDraftLines(draft.fia);
    if (rows.length < MIN_POLISH_LINES) {
        return { ok: false, failure: 'too-short' };
    }

    const source = rows.map((row) => row.text);
    const request = options.request ?? polishLyricLines;
    const meta = options.meta ?? {};
    let polished: string[];
    try {
        polished = await polishLinesInChunks(source, request, meta);
    } catch (error) {
        const message = messageOf(error);
        if (/^Polish changed the line count/.test(message)) {
            return { ok: false, failure: 'line-count-changed', detail: message };
        }
        if (isMissingAiApiKeyError(error)) {
            return { ok: false, failure: 'api-key-missing' };
        }
        return { ok: false, failure: 'ai-failed', detail: message };
    }

    const texts = new Map<number, string>();
    let changed = 0;
    polished.forEach((line, index) => {
        if (line !== source[index]) {
            texts.set(index, line);
            changed += 1;
        }
    });
    if (changed === 0) {
        return { ok: false, failure: 'unchanged' };
    }

    const fia = reviseDraftFia(draft.fia, texts, new Set<number>(), new Set<number>());
    if (!fia) {
        return { ok: false, failure: 'write-failed' };
    }
    const saved = await saveLyricsDraft({
        songId: draft.songId,
        kind: draft.kind,
        fia,
        lines: readDraftLines(fia).length,
        chars: draft.chars,
        refined: true,
        params: draft.params,
    });
    if (!saved) {
        return { ok: false, failure: 'write-failed' };
    }
    return { ok: true, draft: saved, changed, lines: source.length };
};
