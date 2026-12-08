// src/library/search/lyricHighlight.ts
// 搜索列表里的「命中行」高亮（M3-07）：把一行歌词按命中词切成片段。
// 纯函数、无 DOM：结果进 BravaisItem.lyricsLines，列表行只负责画。

/** 一行歌词的片段：hit 为真的那段是命中词，画成高亮。 */
export type LyricHighlightSegment = {
    text: string;
    hit: boolean;
};

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 按命中词切分一行歌词。词表来自 tokenizeSearchQuery（已 NFKC + 小写），但展示文本是原文，
 * 所以这里按不区分大小写匹配；长词优先，避免「love」把「lovely」切碎。
 */
export const splitLyricHighlight = (text: string, tokens: readonly string[]): LyricHighlightSegment[] => {
    const words = Array.from(new Set(tokens.map(token => token.trim()).filter(token => token.length > 0)))
        .sort((left, right) => right.length - left.length);
    if (!text || words.length === 0) return [{ text, hit: false }];

    const pattern = new RegExp(words.map(escapeRegExp).join('|'), 'gi');
    const segments: LyricHighlightSegment[] = [];
    let cursor = 0;
    for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
        const start = match.index;
        const end = start + match[0].length;
        if (start > cursor) segments.push({ text: text.slice(cursor, start), hit: false });
        segments.push({ text: text.slice(start, end), hit: true });
        cursor = end;
        if (match[0].length === 0) pattern.lastIndex += 1;
    }
    if (cursor < text.length) segments.push({ text: text.slice(cursor), hit: false });
    return segments.length > 0 ? segments : [{ text, hit: false }];
};
