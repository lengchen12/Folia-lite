// src/utils/lyrics/lyricsDraftDiff.ts
// 接受草稿之前给用户看一眼「要改多少」。只做行文本级的比较：草稿是机器生成的行，
// 旧歌词是库里的行，用户关心的是「多几行、少几行、改了几行」，不关心字符级 diff。
export type LyricsDraftDiff = {
    /** 草稿里有、旧歌词里没有的行数 */
    added: number;
    /** 旧歌词里有、草稿里没有的行数 */
    removed: number;
    /** 同一位置上有、但文本不同的行数（粗略口径，用来提示「这几行被改写过」） */
    changed: number;
    /** 旧歌词一行都没有（新写） */
    fresh: boolean;
};

export const EMPTY_DIFF: LyricsDraftDiff = { added: 0, removed: 0, changed: 0, fresh: false };

const normalizeLine = (line: string): string => line.replace(/\s+/g, ' ').trim();

/** 最长公共子序列长度；行数在几百行内，二维表足够。 */
const lcsLength = (left: string[], right: string[]): number => {
    if (left.length === 0 || right.length === 0) return 0;
    let previous = new Array<number>(right.length + 1).fill(0);
    for (let i = 1; i <= left.length; i += 1) {
        const current = new Array<number>(right.length + 1).fill(0);
        for (let j = 1; j <= right.length; j += 1) {
            current[j] = left[i - 1] === right[j - 1]
                ? previous[j - 1] + 1
                : Math.max(previous[j], current[j - 1]);
        }
        previous = current;
    }
    return previous[right.length];
};

/**
 * Counts what accepting the draft would do to the song's current lyrics.
 * `before` null/empty means the song has no lyrics yet (a fresh write).
 */
export const diffLyrics = (before: readonly string[] | null, after: readonly string[]): LyricsDraftDiff => {
    const right = after.map(normalizeLine).filter(line => line.length > 0);
    const left = (before ?? []).map(normalizeLine).filter(line => line.length > 0);
    if (left.length === 0) {
        return { added: right.length, removed: 0, changed: 0, fresh: right.length > 0 };
    }
    let changed = 0;
    for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
        if (left[i] !== right[i]) changed += 1;
    }
    // 行数一样时，用户看到的是「这几行被改写了」，不是「删一行又加一行」——
    // 同一个位置上的差异只算 changed，否则一条改写会同时报 +1 与 −1。
    if (left.length === right.length) {
        return { added: 0, removed: 0, changed, fresh: false };
    }
    const matched = lcsLength(left, right);
    return {
        added: Math.max(0, right.length - matched),
        removed: Math.max(0, left.length - matched),
        changed,
        fresh: false,
    };
};

/** "＋12 −3 ～5" — the one-line summary the confirm step shows. */
export const formatLyricsDiff = (diff: LyricsDraftDiff): string => {
    if (diff.fresh) return `+${diff.added}`;
    return `+${diff.added} −${diff.removed} ~${diff.changed}`;
};
