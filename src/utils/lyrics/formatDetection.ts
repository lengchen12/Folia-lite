import { normalizeLrcLineHeads } from './lrcTimestamp';

export type TimedLyricFormat = 'lrc' | 'enhanced-lrc' | 'vtt' | 'ttml';
export type NonTtmlTimedLyricFormat = Exclude<TimedLyricFormat, 'ttml'>;
export type ExplicitFileTimedLyricFormat = Exclude<TimedLyricFormat, 'lrc' | 'enhanced-lrc'> | 'yrc' | 'qrc' | 'krc';

const VTT_TIMING_LINE_REGEX = /(?:^|\n)\s*(?:\d{2}:)?\d{2}:\d{2}\.\d{3}\s*-->\s*(?:\d{2}:)?\d{2}:\d{2}\.\d{3}/m;
const ENHANCED_LRC_ANGLE_REGEX = /<\d{2}:\d{2}[.:]\d{2,3}>/;
const ENHANCED_LRC_INLINE_BRACKET_REGEX = /(?:^|\n)\s*\[\d{2}:\d{2}[.:]\d{2,3}\][^\[\]\n]+(?:\[\d{2}:\d{2}[.:]\d{2,3}\][^\[\]\n]*)+/m;
const TTML_ROOT_REGEX = /<tt(?:\s|>)/i;
const EXPLICIT_FILE_FORMATS: Record<string, ExplicitFileTimedLyricFormat> = {
    vtt: 'vtt',
    ttml: 'ttml',
    qrc: 'qrc',
    yrc: 'yrc',
    krc: 'krc',
};

// 平台逐字格式经常被改名成 `.lrc`：网易云把 YRC 存成 `[start,dur](start,dur,0)字`，
// QQ 音乐把 QRC 存成 `[start,dur]字(start,dur)字`，酷狗把 KRC 存成 `[start,dur]字<start,dur,0>`。
// 只看扩展名会把它们当普通 LRC，逐字标记原样留在正文里——所以按内容再认一次。
const YRC_LINE_REGEX = /(?:^|\n)\s*\[\d+,\d+\]\(\d+,\d+(?:,\d+)?\)/;
const KRC_LINE_REGEX = /(?:^|\n)\s*\[\d+,\d+\][^<\n]*<\d+,\d+(?:,\d+)?>/;
const QRC_LINE_REGEX = /(?:^|\n)\s*\[\d+,\d+\][^(\n]*(?:\(\d+,\d+\)[^(\n]*)+/;

export function detectExplicitTimedLyricFormatFromContent(content?: string): ExplicitFileTimedLyricFormat | undefined {
    const normalized = content?.replace(/^\uFEFF/, '') || '';

    if (YRC_LINE_REGEX.test(normalized)) return 'yrc';
    if (KRC_LINE_REGEX.test(normalized)) return 'krc';
    if (QRC_LINE_REGEX.test(normalized)) return 'qrc';

    return undefined;
}

export function detectTimedLyricFormat(content?: string): TimedLyricFormat {
    const normalized = content?.replace(/^\uFEFF/, '').trim() || '';

    if (
        TTML_ROOT_REGEX.test(normalized)
        && (
            normalized.includes('http://www.w3.org/ns/ttml')
            || normalized.includes('itunes:timing=')
            || normalized.includes('ttm:agent=')
            || normalized.includes('ttm:role=')
        )
    ) {
        return 'ttml';
    }

    // A bare `-->` is not enough: lyric text can contain one (`go --> there`), and parseVTT only
    // understands cues whose timing line matches VTT_TIMING_LINE_REGEX, so anything the regex
    // misses would have parsed to zero lines as VTT anyway.
    if (
        normalized.startsWith('WEBVTT') ||
        VTT_TIMING_LINE_REGEX.test(normalized)
    ) {
        return 'vtt';
    }

    if (
        ENHANCED_LRC_ANGLE_REGEX.test(normalized) ||
        ENHANCED_LRC_INLINE_BRACKET_REGEX.test(normalizeLrcLineHeads(normalized))
    ) {
        return 'enhanced-lrc';
    }

    return 'lrc';
}

export function detectNonTtmlTimedLyricFormat(content?: string): NonTtmlTimedLyricFormat {
    const format = detectTimedLyricFormat(content);
    return format === 'ttml' ? 'lrc' : format;
}

export function resolveExplicitFileTimedLyricFormat(fileName?: string): ExplicitFileTimedLyricFormat | undefined {
    const extension = fileName?.toLowerCase().match(/\.([^.]+)$/)?.[1];
    return extension ? EXPLICIT_FILE_FORMATS[extension] : undefined;
}
