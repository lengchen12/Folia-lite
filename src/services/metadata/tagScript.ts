/**
 * 标签与歌词的「书写系统体检」：乱码，以及繁体占比。
 *
 * 两个判断都只能是启发式，口径写死在这里、也只在这里用：
 * - 乱码认三种常见形态：UTF-8 被按 GBK 读出的替换字（`锟斤拷` / `�`）、
 *   UTF-8 被按 Latin-1 或 CP1252 读出的双字节对（`Ã©`、`â€™`、`æ˜Ÿ`）。
 * - 繁体按「繁体专用字 / 中日韩汉字」算比例，标点、数字、拉丁字母都不进分母；
 *   字表不是手抄的，是 `dev/scripts/gen-traditional-chars.py` 从系统简繁映射生成的
 *   （见 `traditionalChars.ts` 的来历说明），所以没有「表多大才够」的问题。
 */

import { TRADITIONAL_ONLY_CHARS } from './traditionalChars';

const TRADITIONAL_ONLY = new Set(TRADITIONAL_ONLY_CHARS);

/** GBK 读坏 UTF-8 之后最常见的那几串。 */
const MOJIBAKE_MARKERS = ['\uFFFD', '锟斤拷', '烫烫烫', '屯屯屯'];

/**
 * UTF-8 被按 Latin-1 / CP1252 读出来的典型双字节：前导在 U+00C2–U+00FF，
 * 后继落在 Latin-1 的 C1 区（正常文本几乎不会出现）或 CP1252 的智能标点区。
 */
const MOJIBAKE_PAIR = /[\u00C2-\u00FF][\u0080-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018\u2019\u201A\u201C\u201D\u201E\u2020\u2021\u2022\u2026\u2030\u2039\u203A\u20AC\u2122]/;

export const looksMojibake = (text: string): boolean => {
    if (!text) return false;
    if (MOJIBAKE_MARKERS.some(marker => text.includes(marker))) return true;
    return MOJIBAKE_PAIR.test(text);
};

/** 汉字（含扩展 A 与兼容区）。假名、韩文、拉丁字母都不算。 */
export const isHan = (char: string): boolean => {
    const code = char.codePointAt(0) ?? 0;
    return (code >= 0x3400 && code <= 0x4DBF) || (code >= 0x4E00 && code <= 0x9FFF) || (code >= 0xF900 && code <= 0xFAFF);
};

export type HanScriptShare = {
    readonly han: number;
    readonly traditional: number;
    readonly share: number;
};

export const hanScriptShareOf = (text: string): HanScriptShare => {
    let han = 0;
    let traditional = 0;
    for (const char of text) {
        if (!isHan(char)) continue;
        han += 1;
        if (TRADITIONAL_ONLY.has(char)) traditional += 1;
    }
    return { han, traditional, share: han > 0 ? traditional / han : 0 };
};

/** 超过这个比例就当整篇是繁体。用户口径：「全部标签+歌词超过 10% 繁体字就报」。 */
export const TRADITIONAL_TAG_SHARE = 0.1;
/** 汉字太少时比例没有意义：三个字里有一个繁体就是 33%，不该报。 */
export const TRADITIONAL_TAG_MIN_HAN = 8;
/** 歌词只取前这么多字参与统计：整首词也就几 KB，长尾对比例没有影响。 */
export const SCRIPT_SAMPLE_CHARS = 4_000;

export const looksTraditional = (text: string): boolean => {
    const sample = text.length > SCRIPT_SAMPLE_CHARS ? text.slice(0, SCRIPT_SAMPLE_CHARS) : text;
    const { han, traditional, share } = hanScriptShareOf(sample);
    return han >= TRADITIONAL_TAG_MIN_HAN && traditional >= 3 && share > TRADITIONAL_TAG_SHARE;
};
