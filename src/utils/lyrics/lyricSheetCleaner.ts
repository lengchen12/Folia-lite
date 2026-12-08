import type { Word } from '../../types';

// src/utils/lyrics/lyricSheetCleaner.ts
// 第一步「清洗」按钮背后的纯函数：把一份歌词表规范成「一行一种语言」的形状。
//
// 规则（2026-12-03 定稿，用户口径「原则上不丢弃文本，只规范行」）：
//   1. NFKC 归一：全角字母/数字变半角、弯引号变直引号；
//   2. 标点变空格（词内的撇号与连字符保留，`don't` / `twenty-one` 不能被拆开）；
//   3. 连续空白折叠成单个空格，行首尾 trim；
//   4. 一行里混了两种脚本时按脚本切段：演唱语言那段留在本行，其余段追加到本行的 `translation`
//      —— 所以俄语歌里「俄语 + 中文译文」挤在一行的行，会被规范成「俄语行 + 中文译文」；
//   5. 整行都不是演唱语言（纯译文行、纯标注行）时不删行，只标 `alignable: false`，文本原样留着；
//   6. 已经有逐字时间的行（`.fia` 读回来的）只在文本没变时保留 `words`，文本一改就丢掉词时间——
//      行级时间戳仍然保留，靠「现有系统」重新对齐即可。
//
// 这里刻意不碰用户的音频文件、内嵌标签与外挂 `.lrc`：清洗只作用于工作台里的候选文本与 `.fia`。

export type SheetScript = 'han' | 'latin' | 'cyrillic' | 'kana' | 'hangul' | 'arabic' | 'thai' | 'devanagari';

/** `'zh'` / `'en'` 是两种对齐模型；其余是「认得出来但没有模型」的脚本。 */
export type SheetLanguage = 'zh' | 'en' | SheetScript;

export interface LyricSheetInputLine {
    fullText: string;
    startTime?: number;
    endTime?: number;
    translation?: string;
    romanization?: string;
    words?: readonly Word[];
}

export interface CleanedSheetLine {
    /** 本行文本（演唱语言那部分），已规范化。 */
    text: string;
    /** 行内非演唱语言的段，原文保留。 */
    translation?: string;
    romanization?: string;
    startTime?: number;
    endTime?: number;
    /** false = 这一行不含演唱语言的文字（纯译文、纯标注、纯音乐占位），不送对齐器。 */
    alignable: boolean;
    /** 规范化之后和原来不一样。 */
    changed: boolean;
    words?: readonly Word[];
}

export interface CleanSheetOptions {
    /** 演唱语言。省略时按整张表里字符最多的脚本推断。 */
    language?: SheetLanguage;
    /** 保留标点（只做 NFKC 与空白折叠）。默认 false。 */
    keepPunctuation?: boolean;
}

export interface CleanedSheet {
    lines: CleanedSheetLine[];
    language: SheetLanguage;
    changedLines: number;
}

const HAN = /\p{Script=Han}/u;
const LATIN = /\p{Script=Latin}/u;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HANGUL = /\p{Script=Hangul}/u;
const ARABIC = /\p{Script=Arabic}/u;
const THAI = /\p{Script=Thai}/u;
const DEVANAGARI = /\p{Script=Devanagari}/u;
const DIGIT = /\p{N}/u;
const MARK = /\p{M}/u;
const SPACE = /\s/u;

const PLACEHOLDER_LINE = /纯音乐|纯音樂|請欣賞|请欣赏|instrumental|no lyrics|无歌词|無歌詞/i;
const CREDIT_LINE = /^\s*(?:作词|作曲|编曲|填词|原唱|演唱|翻唱|出品|制作人|制作|监制|混音师|混音|母带|和声|吉他|贝斯|贝司|鼓|钢琴|弦乐|大提琴|小提琴|录音师|录音|统筹|企划|营销|发行|词|曲|OP|SP|ISRC|版权|授权|策划|设计|美术|封面|导演|剪辑|摄影|配唱|人声|音频|后期)\s*[:：]/iu;

const scriptOfChar = (char: string): SheetScript | null => {
    if (HAN.test(char)) return 'han';
    if (LATIN.test(char) || DIGIT.test(char) || MARK.test(char)) return 'latin';
    if (CYRILLIC.test(char)) return 'cyrillic';
    if (KANA.test(char)) return 'kana';
    if (HANGUL.test(char)) return 'hangul';
    if (ARABIC.test(char)) return 'arabic';
    if (THAI.test(char)) return 'thai';
    if (DEVANAGARI.test(char)) return 'devanagari';
    return null;
};

/** 演唱语言 → 它用的脚本。 */
export const scriptOfLanguage = (language: SheetLanguage): SheetScript => {
    if (language === 'zh') return 'han';
    if (language === 'en') return 'latin';
    return language;
};

/**
 * 把一段文本切成「同脚本的连续段」。空格是段的边界；标点在 normalize 里已经变成空格；
 * 数字与拉丁字母算同一段（`2002`, `CD 2`）。
 */
export const splitScriptSegments = (text: string): Array<{ script: SheetScript; text: string }> => {
    const segments: Array<{ script: SheetScript; text: string }> = [];
    let current: { script: SheetScript; text: string } | null = null;
    for (const char of Array.from(text)) {
        if (SPACE.test(char)) {
            current = null;
            continue;
        }
        const script = scriptOfChar(char);
        if (script === null) {
            // 撇号、连字符这类「不是标点、也不是某种脚本」的字符跟着当前段走，
            // 不能在这里丢掉 —— `don't` / `twenty-one` 就是靠它活下来的。
            if (current) current.text += char;
            continue;
        }
        if (current && current.script === script) {
            current.text += char;
        } else {
            current = { script, text: char };
            segments.push(current);
        }
    }
    return segments;
};

/** 标点变空格；词内的 `'` / `’` / `-` 留着。 */
const dropPunctuation = (text: string): string => {
    let out = '';
    const chars = Array.from(text);
    for (let i = 0; i < chars.length; i += 1) {
        const char = chars[i];
        if (/\p{L}|\p{N}|\p{M}/u.test(char) || SPACE.test(char) || char === '-') {
            out += char;
            continue;
        }
        if ((char === '\'' || char === '’') && i > 0 && i + 1 < chars.length) {
            const before = chars[i - 1];
            const after = chars[i + 1];
            if (/\p{L}/u.test(before) && /\p{L}/u.test(after)) {
                out += char === '’' ? '\'' : char;
                continue;
            }
        }
        if (char === '-' && i > 0 && i + 1 < chars.length) {
            const before = chars[i - 1];
            const after = chars[i + 1];
            if (/\p{L}/u.test(before) && /\p{L}/u.test(after)) {
                out += char;
                continue;
            }
        }
        out += ' ';
    }
    return out;
};

const collapse = (text: string): string => text.replace(/\s+/gu, ' ').trim();

/** 整张表里按字符数最多的脚本，用来在没被告知语言时猜演唱语言。 */
export const dominantSheetLanguage = (lines: ReadonlyArray<Pick<LyricSheetInputLine, 'fullText'>>): SheetLanguage => {
    const totals = new Map<SheetScript, number>();
    for (const line of lines) {
        for (const segment of splitScriptSegments(line.fullText.normalize('NFKC'))) {
            totals.set(segment.script, (totals.get(segment.script) ?? 0) + Array.from(segment.text).length);
        }
    }
    let best: SheetScript = 'latin';
    let bestCount = 0;
    for (const [script, count] of totals) {
        if (count > bestCount) {
            best = script;
            bestCount = count;
        }
    }
    return best;
};

/**
 * 规范整张歌词表。**不删行**：每一条输入都对应一条输出，顺序不变，行级时间不变。
 */
export const cleanLyricSheet = (
    lines: ReadonlyArray<LyricSheetInputLine>,
    options: CleanSheetOptions = {},
): CleanedSheet => {
    const language = options.language ?? dominantSheetLanguage(lines);
    const keepPunctuation = options.keepPunctuation === true;
    const target = scriptOfLanguage(language);
    let changedLines = 0;

    const cleaned = lines.map((line): CleanedSheetLine => {
        const folded = collapse(line.fullText.normalize('NFKC'));
        const original = keepPunctuation ? folded : collapse(dropPunctuation(folded));
        // 制作名单与纯音乐占位行不参与切段：如果按脚本切，「作词 : Will Jennings」会变成
        // 「Will Jennings + 译文 作词」，那是把标签当歌词搬走。整行留着，只标不可对齐。
        // 判据用去掉标点之前的文本，因为「作词:」的冒号是它自己的标记。
        if (CREDIT_LINE.test(folded) || PLACEHOLDER_LINE.test(folded)) {
            const changed = original !== line.fullText;
            if (changed) changedLines += 1;
            return {
                text: original,
                translation: line.translation,
                romanization: line.romanization,
                startTime: line.startTime,
                endTime: line.endTime,
                alignable: false,
                changed,
                ...(!changed && line.words && line.words.length > 0 ? { words: line.words } : {}),
            };
        }
        const segments = splitScriptSegments(original);
        const kept = segments.filter(segment => segment.script === target);
        const translated = segments.filter(segment => segment.script !== target);

        const primary = kept.map(segment => segment.text).join(' ').trim();
        const translationParts = [line.translation ?? '', translated.map(segment => segment.text).join(' ').trim()]
            .map(part => part.trim())
            .filter(part => part.length > 0);
        const translation = Array.from(new Set(translationParts)).join(' ').trim();

        // 整行都没有演唱语言的文字：行留着（可能是纯译文行或标注行），但不送对齐器。
        const text = primary.length > 0 ? primary : original;
        const alignable = primary.length > 0
            && !PLACEHOLDER_LINE.test(text)
            && !CREDIT_LINE.test(text);

        const changed = text !== line.fullText
            || (translation || undefined) !== (line.translation || undefined);
        if (changed) changedLines += 1;

        const words = !changed && line.words && line.words.length > 0 ? line.words : undefined;
        return {
            text,
            translation: translation.length > 0 ? translation : undefined,
            romanization: line.romanization,
            startTime: line.startTime,
            endTime: line.endTime,
            alignable,
            changed,
            ...(words ? { words } : {}),
        };
    });

    return { lines: cleaned, language, changedLines };
};
