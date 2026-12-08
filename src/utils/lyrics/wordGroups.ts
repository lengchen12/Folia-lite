// src/utils/lyrics/wordGroups.ts
// 把一行里连续的逐字块按「结构上是不是同一个词」分组成词组。**只做结构分组，不做分词**：
// 分词已经有 `applyLyricWordSegmentation` 负责，这里再猜一次会让两套语义打架。
//
// 判据来自已经烘进结构的词边界：一个词的 `endTime` 与下一个词的 `startTime` 间隔小于 40 ms，
// 说明它们在原始对齐结果里属于同一拍（通常是把一个词按字拆开后，每个字拿到相邻的一小段时间）。
// 间隔 ≥ 40 ms 就是两个词，不再合并。时间单位与 `EditableDraftWord` 一致：毫秒。
//
// 这里返回的时间只用于渲染与「整组平移」的取值，不回写任何数据；真正的写入仍走
// `line.words` 与 `writeWordTimings`。

/** 同组的判定阈值：上一个词的终点与下一个词的起点间隔小于它，就算同一个词（毫秒）。 */
export const WORD_GROUP_GAP_MS = 40;

export interface LyricWordGroup {
    text: string;
    words: { text: string; startTime: number; endTime: number }[];
    startTime: number;
    endTime: number;
}

type SourceWord = { text: string; startTime: number; endTime: number };

const asGroup = (words: SourceWord[]): LyricWordGroup => {
    let startTime = Number.POSITIVE_INFINITY;
    let endTime = Number.NEGATIVE_INFINITY;
    let text = '';
    for (const word of words) {
        startTime = Math.min(startTime, word.startTime);
        endTime = Math.max(endTime, word.endTime);
        text += word.text;
    }
    return { text, words, startTime, endTime };
};

/**
 * 一行的词组。规则：
 *   · 词与词间隔 < 40 ms → 同组（同一词的逐字拆块）；
 *   · 间隔 ≥ 40 ms → 断开，各自成组；
 *   · 没有词（或空数组）→ 空数组，不编造一个组。
 *
 * `fullText` 只是调用方带过来的行文本，不参与分组：按字面串重新切词会引入第二套分词语义。
 */
export const groupLineWords = (line: {
    fullText?: string;
    words?: ReadonlyArray<SourceWord>;
}): LyricWordGroup[] => {
    const source = line.words ?? [];
    const groups: LyricWordGroup[] = [];
    let current: SourceWord[] = [];
    let previous: SourceWord | null = null;
    for (const word of source) {
        const next: SourceWord = { text: word.text, startTime: word.startTime, endTime: word.endTime };
        if (previous !== null && next.startTime - previous.endTime < WORD_GROUP_GAP_MS) {
            current.push(next);
        } else {
            if (current.length > 0) groups.push(asGroup(current));
            current = [next];
        }
        previous = next;
    }
    if (current.length > 0) groups.push(asGroup(current));
    return groups;
};

/** 第 `wordIndex` 个词落在第几个组；越界（或负数）返回 -1。 */
export const groupIndexAt = (groups: ReadonlyArray<LyricWordGroup>, wordIndex: number): number => {
    if (!Number.isInteger(wordIndex) || wordIndex < 0) return -1;
    let cursor = 0;
    for (let index = 0; index < groups.length; index += 1) {
        const group = groups[index];
        if (wordIndex < cursor + group.words.length) return index;
        cursor += group.words.length;
    }
    return -1;
};

/** 一个组覆盖的词下标闭区间；组号不存在时返回 null。 */
export const groupWordRange = (
    groups: ReadonlyArray<LyricWordGroup>,
    groupIndex: number,
): { from: number; to: number } | null => {
    if (!Number.isInteger(groupIndex) || groupIndex < 0 || groupIndex >= groups.length) return null;
    let from = 0;
    for (let index = 0; index < groupIndex; index += 1) from += groups[index].words.length;
    return { from, to: from + groups[groupIndex].words.length - 1 };
};
