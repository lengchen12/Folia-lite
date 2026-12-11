import {
    buildFoliaLyricDocument,
    parseFoliaLyricDocument,
    serializeFoliaLyricDocument,
    type FoliaLyricDocument,
} from './foliaLyricDocument';
import type { Line } from '../../types';

// src/utils/lyrics/lyricsDraftEdit.ts
// 草稿的行级编辑：读出一份 .fia 的行，改字/删行/合并之后把文本拼回去。
// 只动「行文本与行边界」，不重算逐字时间——被改过的那一行，词时间退化成「整行一个词」，
// 逐字高亮会跟着变粗，但不会出现错位的字；重新生成一次逐字草稿可以补回来。
export type EditableDraftWord = {
    text: string;
    startMs: number;
    endMs: number;
};

export type EditableDraftLine = {
    index: number;
    text: string;
    startMs: number;
    endMs: number;
    // Per-word timings, when the draft has them. They are what the word-timing pass writes and
    // what the workspace draws as a highlighted strip; a line without them is timed as a whole.
    words?: EditableDraftWord[];
    // The annotation layers a line can carry: a translation and a reading (romanization). Both are
    // per line, never per word, and both are edited in the workspace's translation page.
    translation?: string;
    romanization?: string;
};

const round = (value: number): number => Math.round(value);

/** JSON 里的包络只当元数据读：解析失败或不是对象时返回 null，字段缺了由调用方兜不到就算了。 */
const isLyricEnvelope = (value: unknown): value is Partial<FoliaLyricDocument> => (
    Boolean(value) && typeof value === 'object'
);

const envelopeOf = (fia: string): Partial<FoliaLyricDocument> | null => {
    try {
        const parsed: unknown = JSON.parse(fia);
        return isLyricEnvelope(parsed) ? parsed : null;
    } catch {
        return null;
    }
};

/** The line-level view of a `.fia` draft; empty when the document cannot be parsed. */
export const readDraftLines = (fia: string): EditableDraftLine[] => {
    const lyrics = parseFoliaLyricDocument(fia);
    if (!lyrics) return [];
    return lyrics.lines.map((line, index) => ({
        index,
        text: line.fullText,
        startMs: round(line.startTime * 1000),
        endMs: round(line.endTime * 1000),
        words: Array.isArray(line.words) && line.words.length > 0
            ? line.words.map(word => ({
                text: word.text,
                startMs: round(word.startTime * 1000),
                endMs: round(word.endTime * 1000),
            }))
            : undefined,
        translation: typeof line.translation === 'string' && line.translation.trim() ? line.translation : undefined,
        romanization: typeof line.romanization === 'string' && line.romanization.trim() ? line.romanization : undefined,
    }));
};


/**
 * Shifts whole lines (and their per-word timings with them) by the given start times, in
 * milliseconds. This is what the workspace's up/down nudges use: moving a line moves the words on
 * it by the same amount instead of collapsing them, because the glyph times are relative to the
 * line, not to the song — shifting both keeps every word where it was heard.
 */
export const writeLineShifts = (fia: string, starts: ReadonlyMap<number, number>): string | null => {
    const lyrics = parseFoliaLyricDocument(fia);
    const envelope = envelopeOf(fia);
    if (!lyrics || !envelope || starts.size === 0) return null;
    let floorMs = 0;
    const lines: Line[] = lyrics.lines.map((line, index) => {
        const originalStart = round(line.startTime * 1000);
        const endMs = round(line.endTime * 1000);
        const requested = starts.get(index);
        const startMs = requested === undefined
            ? originalStart
            : Math.min(Math.max(round(requested), floorMs), Math.max(floorMs, endMs - 100));
        floorMs = startMs;
        const delta = startMs - originalStart;
        // 挪一行是把这一行整体搬走：时长跟着走（不然字会伸出行的右边缘），但右边缘不许撞到下一行。
        const durationMs = Math.max(100, endMs - originalStart);
        const nextStart = index + 1 < lyrics.lines.length
            ? round(lyrics.lines[index + 1].startTime * 1000)
            : Number.POSITIVE_INFINITY;
        const nextEndMs = Math.min(startMs + durationMs, Math.max(startMs + 100, nextStart - 100));
        const startTime = startMs / 1000;
        const endTime = nextEndMs / 1000;
        const words = Array.isArray(line.words) && line.words.length > 0
            ? line.words.map(word => ({
                ...word,
                startTime: word.startTime + delta / 1000,
                endTime: Math.min(word.endTime + delta / 1000, endTime),
            }))
            : [{ text: line.fullText, startTime, endTime }];
        return { ...line, startTime, endTime, words };
    });
    if (lines.length === 0) return null;
    return serializeFoliaLyricDocument(buildFoliaLyricDocument(
        { ...lyrics, lines, isWordByWord: lines.some(line => line.words.length > 1) },
        { song: envelope.song, source: envelope.source, offsetMs: envelope.offsetMs },
    ));
};

/**
 * Replaces one line's per-word timings (milliseconds) and returns new `.fia` text. The line's own
 * boundaries follow the words: a line starts where its first word starts and ends where its last
 * word ends, so nudging a word never leaves the row's handle behind. Words are kept monotonic with
 * a 40 ms floor, and a word whose end was pushed past the next word's start is clamped, not reordered.
 */
export const writeWordTimings = (
    fia: string,
    wordsByLine: ReadonlyMap<number, ReadonlyArray<EditableDraftWord>>,
): string | null => {
    const lyrics = parseFoliaLyricDocument(fia);
    const envelope = envelopeOf(fia);
    if (!lyrics || !envelope || wordsByLine.size === 0) return null;
    let touched = false;
    let wordByWord = false;
    // 只在 map 回调里被置真，TS 看不见那次赋值；经函数读一次，判断的才是运行时值。
    const hasTouched = () => touched;
    const lines: Line[] = lyrics.lines.map((line, index) => {
        const update = wordsByLine.get(index);
        if (!update || update.length === 0) {
            if (line.words.length > 1) wordByWord = true;
            return line;
        }
        const words: { text: string; startTime: number; endTime: number }[] = [];
        let floorMs = 0;
        for (const word of update) {
            const text = word.text.trim() || '·';
            const durationMs = Math.max(40, round(word.endMs) - round(word.startMs));
            const startMs = Math.max(round(word.startMs), floorMs);
            const endMs = Math.max(startMs + 40, startMs + durationMs);
            words.push({ text, startTime: startMs / 1000, endTime: endMs / 1000 });
            floorMs = endMs;
        }
        if (words.length === 0) return line;
        touched = true;
        if (words.length > 1) wordByWord = true;
        return {
            ...line,
            startTime: words[0].startTime,
            endTime: words[words.length - 1].endTime,
            words,
        };
    });
    if (!hasTouched() || lines.length === 0) return null;
    return serializeFoliaLyricDocument(buildFoliaLyricDocument(
        { ...lyrics, lines, isWordByWord: wordByWord },
        { song: envelope.song, source: envelope.source, offsetMs: envelope.offsetMs },
    ));
};

/**
 * Replaces the timings of the given lines (milliseconds) and returns new `.fia` text. This is what
 * the aligner's answer is written with: unlike `writeLineShifts`, both ends come from the caller,
 * because a line-level alignment knows where each line begins and ends. Word timing is reset to one
 * word per line — a stale glyph time would drift once the line boundary moved.
 */
export const writeLineTimings = (
    fia: string,
    timings: ReadonlyMap<number, { startMs: number; endMs: number }>,
): string | null => {
    const lyrics = parseFoliaLyricDocument(fia);
    const envelope = envelopeOf(fia);
    if (!lyrics || !envelope || timings.size === 0) return null;
    let floorMs = 0;
    const lines: Line[] = lyrics.lines.map((line, index) => {
        const requested = timings.get(index);
        const originalStart = round(line.startTime * 1000);
        const originalEnd = round(line.endTime * 1000);
        const startMs = requested === undefined ? originalStart : Math.max(round(requested.startMs), floorMs);
        const endMs = requested === undefined
            ? Math.max(originalEnd, startMs + 50)
            : Math.max(round(requested.endMs), startMs + 50);
        floorMs = startMs;
        const startTime = startMs / 1000;
        const endTime = endMs / 1000;
        return {
            ...line,
            startTime,
            endTime,
            words: [{ text: line.fullText, startTime, endTime }],
        };
    });
    if (lines.length === 0) return null;
    return serializeFoliaLyricDocument(buildFoliaLyricDocument(
        { ...lyrics, lines, isWordByWord: false },
        { song: envelope.song, source: envelope.source, offsetMs: envelope.offsetMs },
    ));
};

/**
 * Applies edited texts / deletions / merges to the draft and returns new `.fia` text.
 * `deleted` indices disappear; `merged` indices join with the following line.
 */
export const reviseDraftFia = (
    fia: string,
    texts: ReadonlyMap<number, string>,
    deleted: ReadonlySet<number>,
    merged: ReadonlySet<number>,
): string | null => {
    const lyrics = parseFoliaLyricDocument(fia);
    const envelope = envelopeOf(fia);
    if (!lyrics || !envelope) return null;
    const lines: Line[] = [];
    for (let index = 0; index < lyrics.lines.length; index += 1) {
        if (deleted.has(index)) continue;
        const line = lyrics.lines[index];
        const joinNext = merged.has(index) && index + 1 < lyrics.lines.length && !deleted.has(index + 1);
        const next = joinNext ? lyrics.lines[index + 1] : null;
        const head = (texts.get(index) ?? line.fullText).trim();
        const tail = next ? (texts.get(index + 1) ?? next.fullText).trim() : '';
        const fullText = next ? `${head} ${tail}`.trim() : head;
        const endTime = next ? next.endTime : line.endTime;
        if (!fullText) {
            if (next) index += 1;
            continue;
        }
        lines.push({
            ...line,
            fullText,
            endTime,
            words: [{ text: fullText, startTime: line.startTime, endTime }],
        });
        if (next) index += 1;
    }
    if (lines.length === 0) return null;
    return serializeFoliaLyricDocument(buildFoliaLyricDocument(
        { ...lyrics, lines, isWordByWord: false },
        { song: envelope.song, source: envelope.source, offsetMs: envelope.offsetMs },
    ));
};

/**
 * Puts translations on the given draft lines and returns new .fia text. A line keeps whatever
 * translation it had unless a new one is supplied, so translating in two passes (or translating
 * only part of a draft) never erases what is already there.
 */
export const writeLineTranslations = (fia: string, translations: ReadonlyMap<number, string>): string | null => {
    const lyrics = parseFoliaLyricDocument(fia);
    const envelope = envelopeOf(fia);
    if (!lyrics || !envelope || translations.size === 0) return null;
    const lines: Line[] = lyrics.lines.map((line, index) => {
        const translation = translations.get(index);
        const trimmed = typeof translation === 'string' ? translation.trim() : '';
        if (!trimmed) return line;
        return { ...line, translation: trimmed };
    });
    if (lines.length === 0) return null;
    return serializeFoliaLyricDocument(buildFoliaLyricDocument(
        { ...lyrics, lines },
        { song: envelope.song, source: envelope.source, offsetMs: envelope.offsetMs },
    ));
};

/**
 * Writes the per-line annotation layers (translation and reading) back into a `.fia` draft.
 * A key present with an empty string clears that layer on the line: the translation page lets the
 * listener delete a machine translation they do not want. Lines without a key are left alone, so
 * translating a selection never disturbs annotations outside it.
 */
export const writeLineAnnotations = (
    fia: string,
    annotations: {
        translations?: ReadonlyMap<number, string>;
        romanizations?: ReadonlyMap<number, string>;
    },
): string | null => {
    const lyrics = parseFoliaLyricDocument(fia);
    const envelope = envelopeOf(fia);
    if (!lyrics || !envelope) return null;
    const translations = annotations.translations ?? new Map<number, string>();
    const romanizations = annotations.romanizations ?? new Map<number, string>();
    if (translations.size === 0 && romanizations.size === 0) return null;
    const lines: Line[] = lyrics.lines.map((line, index) => {
        let next = line;
        if (translations.has(index)) {
            const trimmed = (translations.get(index) ?? '').trim();
            const { translation: _previous, ...rest } = next;
            next = trimmed ? { ...rest, translation: trimmed } : rest;
        }
        if (romanizations.has(index)) {
            const trimmed = (romanizations.get(index) ?? '').trim();
            const { romanization: _previous, ...rest } = next;
            next = trimmed ? { ...rest, romanization: trimmed } : rest;
        }
        return next;
    });
    if (lines.length === 0) return null;
    return serializeFoliaLyricDocument(buildFoliaLyricDocument(
        { ...lyrics, lines },
        { song: envelope.song, source: envelope.source, offsetMs: envelope.offsetMs },
    ));
};

/**
 * 把一组编辑（改字 / 写译文 / 删行）落回 `.fia`，**逐字时间原样保留**。
 *
 * 与 `reviseDraftFia` 的区别只在「没被改过的那一行」：那边为了合并行会把所有行的 words 压成
 * 一个整行词，这边只有真被改了字的行才退化，其余行连 words 带译文一起不动。翻译回写曲库走
 * 这条：整首歌 90% 的行只多了一句译文，不该因此丢掉逐字高亮。
 *
 * 文档级的 `isWordByWord` 跟着留下的行重新算：保住了行内 words 却写 false，
 * 下游按这个字段判断「是不是逐字稿」时会把它当行级稿（2026-12-11 审计 P3）。
 */
export const applyDraftEditsPreservingWords = (
    fia: string,
    edits: {
        texts?: ReadonlyMap<number, string>;
        translations?: ReadonlyMap<number, string>;
        deleted?: ReadonlySet<number>;
    },
): string | null => {
    const lyrics = parseFoliaLyricDocument(fia);
    const envelope = envelopeOf(fia);
    if (!lyrics || !envelope) return null;
    const texts = edits.texts ?? new Map<number, string>();
    const translations = edits.translations ?? new Map<number, string>();
    const deleted = edits.deleted ?? new Set<number>();
    const lines: Line[] = [];
    lyrics.lines.forEach((line, index) => {
        if (deleted.has(index)) return;
        const text = (texts.get(index) ?? line.fullText).trim();
        if (!text) return;
        const translation = (translations.get(index) ?? line.translation ?? '').trim();
        const changed = text !== line.fullText.trim();
        const next: Line = { ...line, fullText: text };
        if (changed) {
            next.words = [{ text, startTime: line.startTime, endTime: line.endTime }];
        }
        if (translation) next.translation = translation;
        else delete next.translation;
        lines.push(next);
    });
    if (lines.length === 0) return null;
    return serializeFoliaLyricDocument(buildFoliaLyricDocument(
        { ...lyrics, lines, isWordByWord: lines.some(line => line.words.length > 1) },
        { song: envelope.song, source: envelope.source, offsetMs: envelope.offsetMs },
    ));
};

/**
 * 原文 ↔ 译文整份对调。
 *
 * 有些歌其实是中文歌，只是把中文写进了译文的槽位（用户 2026-12-11：“戴韩安妮这首狼之风暴，
 * 其实是中文歌，只是放进了双语”）。对调之后，第 3 步改的就是中文、第 4 步写进曲库的也是中文。
 *
 * 只动有译文的那几行：没有译文的行原样留着——整份对调不等于把空行也换过去。
 * 文字整句换了，原来那一行的逐字时间轴不再成立，所以塌回「整行一个词」，时间沿用原来那句。
 */
export const swapTranslationLines = (fia: string): string | null => {
    const lyrics = parseFoliaLyricDocument(fia);
    const envelope = envelopeOf(fia);
    if (!lyrics || !envelope) return null;
    // 一行有译文都没有时不必重写整份文档（也没有可对调的东西）。
    const hasTranslation = lyrics.lines.some(line => (line.translation ?? '').trim().length > 0);
    if (!hasTranslation) return null;
    const lines: Line[] = lyrics.lines.map(line => {
        const translation = (line.translation ?? '').trim();
        if (!translation) return line;
        return {
            ...line,
            fullText: translation,
            // 原正文变成译文：这一行的译文就是它原来那句原文。
            translation: line.fullText,
            words: [{ text: translation, startTime: line.startTime, endTime: line.endTime }],
        };
    });
    return serializeFoliaLyricDocument(buildFoliaLyricDocument(
        { ...lyrics, lines, isWordByWord: lines.some(line => line.words.length > 1) },
        { song: envelope.song, source: envelope.source, offsetMs: envelope.offsetMs },
    ));
};
