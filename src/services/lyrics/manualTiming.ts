import type { EditableDraftWord } from '../../utils/lyrics/lyricsDraftEdit';

// src/services/lyrics/manualTiming.ts
//
// 3b「手打时间轴」的全部判断，纯函数，不碰 DOM 也不碰播放器：一行歌词怎么切成 token、按下的那一下
// 落在哪个 token 上、已经打好的时间怎么推出每一行的词时间。
//
// 切分口径由人定死：中文（以及假名、谚文）以**一个字**为单位，字母语言以**单词**为单位，标点跟着
// 前一个 token 走。日韩泰缅这些不做特殊处理——它们落在「字母语言」那一支里，用户自己不用即可。
//
// 打标语义：**回车打的是这个 token 的起点**，终点由下一个 token 的起点推出来；一行的最后一个 token
// 的终点由下一行的第一个起点或（最后一行的）歌曲时长推出来。所以没有「结束」这个动作，也不需要
// 用户去对终点——他只要在听到每个字的时候按一下。

export type ManualRow = {
    lineIndex: number;
    text: string;
    tokens: string[];
};

export type ManualStamps = ReadonlyArray<ReadonlyArray<number | null>>;

export type ManualCursor = { row: number; token: number };

/** 一个 token 的起点至少要落在这里，避免两次回车挤在同一毫秒上把词压成零长。 */
export const MANUAL_STAMP_GAP_MS = 40;
/** 一个词最短的时长，推出终点时兜底。 */
export const MANUAL_WORD_MIN_MS = 60;
/** 一行最后一个词在没有下一个起点可用时的尾巴：先给 2.5 s，再看歌曲时长。 */
export const MANUAL_TAIL_MIN_MS = 500;
export const MANUAL_TAIL_MAX_MS = 2500;
/** 全局延迟补偿的上下限（毫秒）。 */
export const MANUAL_OFFSET_LIMIT = 400;
/** 试听倍速档位。 */
export const MANUAL_RATES = [0.5, 0.75, 1, 1.25, 1.5] as const;

const CJK_CHAR = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3040-\u309F\u30A0-\u30FF\uAC00-\uD7AF]/u;
const WORD_CHAR = /[A-Za-z0-9'\u2019-]/;
const PUNCTUATION = /[\p{P}\p{S}]/u;

/**
 * 一行的 token。汉字/假名/谚文各自成 token；字母数字与词内的 `'`、`-` 连写成词；标点并进前一个
 * token（行首的标点丢掉）；空白只用来断词。
 */
export const tokenizeManualLine = (text: string): string[] => {
    const tokens: string[] = [];
    let word = '';
    const flush = () => {
        if (word) {
            tokens.push(word);
            word = '';
        }
    };
    for (const char of text) {
        if (/\s/.test(char)) {
            flush();
            continue;
        }
        if (CJK_CHAR.test(char)) {
            flush();
            tokens.push(char);
            continue;
        }
        if (WORD_CHAR.test(char)) {
            word += char;
            continue;
        }
        if (PUNCTUATION.test(char)) {
            // 标点跟着前一个字/词走：显示上仍然是「字 + 标点」，时间落在那个字上。
            if (word) {
                word += char;
            } else if (tokens.length > 0) {
                tokens[tokens.length - 1] += char;
            }
            continue;
        }
        word += char;
    }
    flush();
    return tokens;
};

export type ManualSourceLine = { index: number; text: string };

export const buildManualRows = (lines: readonly ManualSourceLine[]): ManualRow[] => lines.map(line => ({
    lineIndex: line.index,
    text: line.text,
    tokens: tokenizeManualLine(line.text),
}));

/** 与 rows 同形的「还没打」的格子。 */
export const emptyStamps = (rows: readonly ManualRow[]): (number | null)[][] => rows.map(row => (
    row.tokens.map(() => null)
));

export const stampCount = (stamps: ManualStamps): number => {
    let count = 0;
    for (const row of stamps) for (const value of row) if (value !== null) count += 1;
    return count;
};

export const tokenCount = (stamps: ManualStamps): number => {
    let count = 0;
    for (const row of stamps) count += row.length;
    return count;
};

/** 光标之前最近的一个已打时间；没有就 null。 */
export const lastStampBefore = (stamps: ManualStamps, row: number, token: number): number | null => {
    for (let r = Math.min(row, stamps.length - 1); r >= 0; r -= 1) {
        const values = stamps[r] ?? [];
        for (let c = (r === row ? token - 1 : values.length - 1); c >= 0; c -= 1) {
            const value = values[c];
            if (value !== null) return value;
        }
    }
    return null;
};

export type StampResult = {
    stamps: (number | null)[][];
    /** 按下的时间早于上一个 token（或挤得太近），已经把它推到上一个之后。 */
    clamped: boolean;
    value: number;
};

/** 在第 (row, token) 格打一个起点；不许早于前一个已打时间。 */
export const stampAt = (stamps: ManualStamps, row: number, token: number, atMs: number): StampResult => {
    const previous = lastStampBefore(stamps, row, token);
    const heard = Math.max(0, Math.round(atMs));
    const floor = previous === null ? 0 : previous + MANUAL_STAMP_GAP_MS;
    const value = Math.max(heard, floor);
    const next = stamps.map(inner => inner.slice());
    if (next[row]) next[row][token] = value;
    return { stamps: next, clamped: value !== heard, value };
};

export const clearAt = (stamps: ManualStamps, row: number, token: number): (number | null)[][] => {
    const next = stamps.map(inner => inner.slice());
    if (next[row]) next[row][token] = null;
    return next;
};

/** 从这一格清到这一行的末尾。 */
export const clearRowFrom = (stamps: ManualStamps, row: number, token: number): (number | null)[][] => {
    const next = stamps.map(inner => inner.slice());
    const values = next.at(row);
    if (values) for (let c = token; c < values.length; c += 1) values[c] = null;
    return next;
};

/** 下一个有 token 的位置；走到最后返回 null。 */
export const advanceCursor = (rows: readonly ManualRow[], cursor: ManualCursor): ManualCursor | null => {
    for (let r = cursor.row; r < rows.length; r += 1) {
        const tokens = rows[r]?.tokens.length ?? 0;
        const start = r === cursor.row ? cursor.token + 1 : 0;
        if (start < tokens) return { row: r, token: start };
    }
    return null;
};

/** 上一个有 token 的位置；走到开头返回 null。 */
export const retreatCursor = (rows: readonly ManualRow[], cursor: ManualCursor): ManualCursor | null => {
    for (let r = cursor.row; r >= 0; r -= 1) {
        const tokens = rows[r]?.tokens.length ?? 0;
        const start = r === cursor.row ? cursor.token - 1 : tokens - 1;
        if (start >= 0 && tokens > 0) return { row: r, token: start };
    }
    return null;
};

/** 一行里第一个还没打的位置；整行都打完返回 null。 */
export const firstOpenInRow = (stamps: ManualStamps, row: number): number | null => {
    const values = stamps[row] ?? [];
    for (let c = 0; c < values.length; c += 1) if (values[c] === null) return c;
    return null;
};

export const rowIsComplete = (stamps: ManualStamps, row: number): boolean => {
    const values = stamps[row] ?? [];
    return values.length > 0 && values.every(value => value !== null);
};

export type ManualDerivation = {
    /** 打完整的行 → 词时间（终点已按下一词/下一行/时长推好）。 */
    wordsByLine: Map<number, EditableDraftWord[]>;
    /** 打完整的行的第一个起点，给「从这一行重听」用。 */
    lineStarts: Map<number, number>;
    completedRows: Set<number>;
};

/**
 * 把打好的格子变成可以写进 `.fia` 的词时间。
 *
 * - 只输出**整行打完**的行：半行写完会把那一行剩下的 token 抹掉，等于吃掉用户的字。
 * - `offsetMs` 是全局补偿：回车比听到的晚，就填个负数把它拉回去。
 * - 已打的起点先按顺序做单调钳制，再加偏移，避免负偏移把后一个词推到前一个之前。
 */
export const deriveDraftWords = (
    rows: readonly ManualRow[],
    stamps: ManualStamps,
    offsetMs: number,
    durationMs: number,
): ManualDerivation => {
    const completedRows = new Set<number>();
    rows.forEach((row, index) => {
        if (rowIsComplete(stamps, index)) completedRows.add(index);
    });
    const wordsByLine = new Map<number, EditableDraftWord[]>();
    const lineStarts = new Map<number, number>();
    const duration = Math.max(0, Math.round(durationMs));
    let previous = -1;
    for (let index = 0; index < rows.length; index += 1) {
        if (!completedRows.has(index)) continue;
        const row = rows[index];
        const raw = (stamps[index] ?? []).map(value => value ?? 0);
        const starts: number[] = [];
        for (const value of raw) {
            const shifted = Math.max(0, value + offsetMs);
            const next = Math.max(shifted, previous + MANUAL_STAMP_GAP_MS, 0);
            starts.push(next);
            previous = next;
        }
        const following = rows.findIndex((candidate, at) => at > index && completedRows.has(at));
        const nextStart = following >= 0 ? (stamps[following] ?? []).find(value => value !== null) : null;
        const tailCap = duration > 0 ? duration : raw[raw.length - 1] + MANUAL_TAIL_MAX_MS;
        const words: EditableDraftWord[] = row.tokens.map((token, at) => {
            const startMs = starts[at];
            const next = starts[at + 1];
            const end = typeof next === 'number'
                ? next
                : typeof nextStart === 'number'
                    ? Math.max(startMs + MANUAL_TAIL_MIN_MS, Math.min(tailCap, nextStart + offsetMs))
                    : Math.max(startMs + MANUAL_TAIL_MIN_MS, Math.min(tailCap, startMs + MANUAL_TAIL_MAX_MS));
            return { text: token, startMs, endMs: Math.max(end, startMs + MANUAL_WORD_MIN_MS) };
        });
        if (words.length > 0) {
            wordsByLine.set(row.lineIndex, words);
            lineStarts.set(row.lineIndex, words[0].startMs);
        }
    }
    return { wordsByLine, lineStarts, completedRows };
};

export const clampOffset = (value: number): number => {
    if (!Number.isFinite(value)) return 0;
    return Math.max(-MANUAL_OFFSET_LIMIT, Math.min(MANUAL_OFFSET_LIMIT, Math.round(value)));
};

/** 倍速档位里最接近的一个（给「上/下一档」用）。 */
export const stepRate = (rate: number, direction: 1 | -1): number => {
    const index = MANUAL_RATES.indexOf(rate as (typeof MANUAL_RATES)[number]);
    const at = index < 0 ? MANUAL_RATES.indexOf(1) : index;
    const next = Math.max(0, Math.min(MANUAL_RATES.length - 1, at + direction));
    return MANUAL_RATES[next];
};
