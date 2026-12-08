import type { LyricData, Line } from '../../types';

// Some payloads carry words without any timing at all: a plain-text lyric someone pasted, a tag
// written by a program that never had the timeline, or an LRC whose timestamps were stripped.
// The timed parsers correctly return nothing for those, but the words are still worth showing —
// and the timing step can measure a timeline for them. So they become untimed lines.

/** `[ar:…]`-style LRC metadata carries no sung text. */
const stripMetadataTag = (line: string): string => line
    .replace(/^\s*\[(?:ar|ti|al|au|by|offset|re|ve|length|tool|total|krc|language):[^\]]*\]\s*/i, '')
    .trim();

/** One untimed line per non-empty text line. */
export const untimedLyricDataFromText = (text: string): LyricData => {
    const texts = text
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .map(line => stripMetadataTag(line))
        .filter(line => line.length > 0);
    return {
        lines: texts.map((fullText): Line => ({
            fullText,
            startTime: 0,
            endTime: 0,
            words: [{ text: fullText, startTime: 0, endTime: 0 }],
        })),
        isWordByWord: false,
    };
};

/**
 * Keeps the parser's answer when it read any line; otherwise falls back to the raw text.
 * Returns null only when there is nothing readable at all.
 */
export const withPlainTextFallback = async (
    pending: Promise<LyricData | null>,
    raw: string,
): Promise<LyricData | null> => {
    const parsed = await pending;
    if (parsed && parsed.lines.length > 0) return parsed;
    const fallback = untimedLyricDataFromText(raw);
    return fallback.lines.length > 0 ? fallback : null;
};
