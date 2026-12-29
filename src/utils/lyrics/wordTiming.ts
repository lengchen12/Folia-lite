import type { Line, LyricData, Word } from '../../types';

// src/utils/lyrics/wordTiming.ts
// 逐字歌词的「对齐结果 → Line.words」这一段，纯函数：请求哪些行、用哪种语言的模型、
// 对齐器给出的词时间怎么落到 `fullText` 上，以及落到什么程度算这一行失败。
//
// 对齐本身在 analysis worker 里跑（electron/analysis/align.cjs，sherpa 的 compute() 是同步
// N-API，只能待在 utilityProcess）；这里只认它的读数：每行一个 words 列表 + coverage + reason。
//
// 一行失败的判据（行内覆盖率 < 0.5、对齐器给了 reason、返回的词和文本对不上）都用「保留原行」
// 处理：行级歌词本来就有按字数均分的占位词，退回它不会让这一行消失。整首的失败判据是
// MIN_SONG_COVERAGE——覆盖率不足一半就不写 `.fia`，由调用方把原因给用户看。
//
// 行内分布（2026-12-03 产品化）：生成逐字稿时默认不再直接采用对齐器的词起点，而是按词的字数在
// 行窗内均摊（redistributeWordsByLength；偏好 lyrics_word_distribution_v1 可关）。实测在同一份
// 可信参照上行内误差 0.445 → 0.337 s；对齐器的读数仍然决定行级窗口与词序，只是不再决定行内分布。

export type AlignLanguage = 'en' | 'zh';

/** One lyric line as the aligner wants it: text and the line's time window, in seconds. */
export interface AlignRequestLine {
    text: string;
    start: number;
    end: number;
}

/** One word or character the aligner placed, in track seconds. */
export interface AlignedToken {
    text: string;
    start: number;
    end: number;
}

/**
 * The aligner's answer for one line. `coverage` is how much of the line's window the last word
 * reached; `reason` is set when the line was refused (empty text, no model word, non-monotonic).
 */
export interface AlignLineResult {
    words: AlignedToken[];
    coverage: number;
    reason?: string;
}

/** A line below this share of its window aligned is kept at line level. */
export const MIN_LINE_COVERAGE = 0.5;

/** A song below this share of its lines aligned is not written: line-level lyrics are better than a guess. */
export const MIN_SONG_COVERAGE = 0.5;

/** The word-timing model that will run: Chinese wins only when the sheet really is Chinese. */
export type AlignLanguageHint = string;

const HAN = /\p{Script=Han}/u;
const HAN_GLOBAL = /\p{Script=Han}/gu;
const LATIN_WORD = /[A-Za-z]+/gu;
/** Letters or digits: the opposite of "this residue is punctuation the model never returns". */
const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
/** 一个「字」：没有该语言的对齐模型时，CJK 逐字切、西文/西里尔按词切（见 lineWordUnits）。 */
const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** 词内连接符：`don't`、`twenty-one` 不拆成两个词。 */
const WORD_JOINER = /['’-]/u;

/**
 * Lines that are not something a person sings: credits ("作词: …", "SP: …"), bracketed notes
 * ("【此版本为正式授权翻唱作品】"), and placeholder rows ("……", "---"). They carry no words the
 * aligner could place, and asking it to place them is what used to sink the whole song's coverage.
 * The patterns are deliberately narrow: a lyric line that merely starts with a bracket still counts,
 * because the bracket is usually a translation note ("(Oh) I love you").
 */
const CREDIT_LINE = /^\s*(?:作词|作曲|编曲|填词|原唱|演唱|翻唱|出品|制作人|制作|监制|混音师|混音|母带|和声|吉他|贝斯|贝司|鼓|钢琴|弦乐|大提琴|小提琴|录音师|录音|统筹|企划|营销|发行|词|曲|OP|SP|ISRC|版权|授权|策划|设计|美术|封面|导演|剪辑|摄影|配唱|人声|音频|后期)\s*[:：]/iu;
const NOTE_LINE = /^\s*[【[（(][^】\]）)]{0,40}[】\]）)]\s*$/u;
const PLACEHOLDER_LINE = /^[\s.·•…—\-_=*＊、,，。!！?？~～/\\|]+$/u;
const PRINTED_TIME_LINE = /^\s*\d{1,3}[:：]\d{2}(?:[.:]\d{1,3})?\s*$/u;

/** Whether the aligner should be asked about this line at all. */
export const isSingableLine = (text: string): boolean => {
    const trimmed = text.trim();
    if (!trimmed) return false;
    if (CREDIT_LINE.test(trimmed)) return false;
    if (NOTE_LINE.test(trimmed)) return false;
    if (PLACEHOLDER_LINE.test(trimmed)) return false;
    if (PRINTED_TIME_LINE.test(trimmed)) return false;
    return true;
};

/** Script buckets we can name, so a failure can say "this language has no model here". */
export type UnsupportedScript = 'cyrillic' | 'kana' | 'hangul' | 'arabic' | 'thai' | 'devanagari';

const OTHER_SCRIPTS: ReadonlyArray<{ script: UnsupportedScript; pattern: RegExp }> = [
    { script: 'cyrillic', pattern: /\p{Script=Cyrillic}/gu },
    { script: 'kana', pattern: /[\p{Script=Hiragana}\p{Script=Katakana}]/gu },
    { script: 'hangul', pattern: /\p{Script=Hangul}/gu },
    { script: 'arabic', pattern: /\p{Script=Arabic}/gu },
    { script: 'thai', pattern: /\p{Script=Thai}/gu },
    { script: 'devanagari', pattern: /\p{Script=Devanagari}/gu },
];

const countOf = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

interface ScriptCensus {
    /** Han characters, the unit the Chinese model works in. */
    han: number;
    /** Latin words, doubled: a word carries about as much as two Han characters. */
    latin: number;
    /** Characters of scripts neither model handles. */
    other: number;
    /** Which of those scripts dominates, when any appeared. */
    main: UnsupportedScript | null;
}

const censusOf = (text: string): ScriptCensus => {
    let other = 0;
    let main: UnsupportedScript | null = null;
    let best = 0;
    for (const { script, pattern } of OTHER_SCRIPTS) {
        const hits = countOf(text, pattern);
        if (hits > best) {
            best = hits;
            main = script;
        }
        other += hits;
    }
    return { han: countOf(text, HAN_GLOBAL), latin: countOf(text, LATIN_WORD) * 2, other, main };
};

const scriptOfCensus = (census: ScriptCensus): AlignLanguage | 'other' => {
    if (census.han === 0 && census.latin === 0) return 'other';
    return census.han >= census.latin ? 'zh' : 'en';
};

export interface LyricAlignmentPlan {
    /** Which model to ask. */
    language: AlignLanguage;
    /** Set when the sheet is mostly a script neither model reads (Russian, Japanese kana, …). */
    unsupported: UnsupportedScript | null;
    /** Indices of lines that are translations of a neighbouring line, not what is sung. */
    translations: ReadonlySet<number>;
}

/**
 * Reads the sheet before the aligner does: which model to ask, whether a `zh`/`en` model can read it
 * at all, and which lines are translations rather than lyrics.
 *
 * The vote is per character (Han) against words (Latin, doubled). A title containing Han no longer
 * decides on its own — 「Wolven Storm 狼之风暴」 is an English sheet with Chinese translations, and it
 * used to go to the Chinese model and fail. The title only breaks a tie or answers for an empty sheet.
 *
 * Translation lines are found by script: in a `zh` sheet a line whose characters are mostly Latin,
 * next to a Chinese line (or starting at the same instant), is the translation, not a lyric.
 */
export const planLyricAlignment = (
    lines: ReadonlyArray<Pick<Line, 'fullText'> & Partial<Pick<Line, 'startTime'>>>,
    hint: AlignLanguageHint = '',
    // 演唱语言覆盖：这首歌实际唱的是哪种语言，由用户指定。
    // 自动判定只看字面（汉字字数对拉丁词数），碰上「中文翻唱 + 英文原词」这种表就反了。
    override: AlignLanguage | null = null,
): LyricAlignmentPlan => {
    const singable = lines
        .map((line, index) => ({
            index,
            start: typeof line.startTime === 'number' && Number.isFinite(line.startTime) ? line.startTime : null,
            census: censusOf(line.fullText),
            singable: isSingableLine(line.fullText),
        }))
        .filter(item => item.singable);

    let han = 0;
    let latin = 0;
    let other = 0;
    const scriptTotals = new Map<UnsupportedScript, number>();
    // A line that starts at the same instant as the line before it and uses a different script is
    // that line's translation. Drop it before the vote: in a Chinese sheet with English translations
    // the two languages are present in equal measure, and counting the translation pulls the vote to
    // a tie (which then went to whatever the title said).
    const sameStartTranslations = new Set<number>();
    for (let i = 1; i < singable.length; i += 1) {
        const previous = singable[i - 1];
        const start = singable[i].start;
        if (start === null || previous.start === null) continue;
        if (Math.abs(start - previous.start) >= 0.25) continue;
        if (scriptOfCensus(previous.census) !== scriptOfCensus(singable[i].census)) {
            sameStartTranslations.add(singable[i].index);
        }
    }
    for (const item of singable) {
        if (sameStartTranslations.has(item.index)) continue;
        han += item.census.han;
        latin += item.census.latin;
        other += item.census.other;
        if (item.census.main && item.census.other > 0) {
            scriptTotals.set(item.census.main, (scriptTotals.get(item.census.main) ?? 0) + item.census.other);
        }
    }

    const hintIsHan = HAN.test(hint);
    const language: AlignLanguage = override ?? (han > 0 && han !== latin
        ? (han > latin ? 'zh' : 'en')
        : (hintIsHan ? 'zh' : 'en'));

    let unsupported: UnsupportedScript | null = null;
    const kana = scriptTotals.get('kana') ?? 0;
    // 用户点名了语言就不再报「没有模型」：这个决定是他做的，我们只负责照做。
    // 日文歌的汉字会算进 han，假名往往占不到 `other > han + latin`，所以假名单独看占比。
    if (override === null && (other > han + latin || (kana > 0 && kana * 4 >= han + latin))) {
        let best = 0;
        for (const [script, hits] of scriptTotals) {
            if (hits > best) {
                best = hits;
                unsupported = script;
            }
        }
    }

    const scripts = singable.map(item => scriptOfCensus(item.census));
    const translations = new Set<number>(sameStartTranslations);
    for (let i = 0; i < singable.length; i += 1) {
        if (translations.has(singable[i].index)) continue;
        const script = scripts[i];
        if (script === 'other' || script === language) continue;
        const previous = i > 0 ? scripts[i - 1] : null;
        const next = i + 1 < scripts.length ? scripts[i + 1] : null;
        const previousStart = i > 0 ? singable[i - 1].start : null;
        const sameStart = previousStart !== null
            && singable[i].start !== null
            && Math.abs((singable[i].start as number) - previousStart) < 0.25;
        if (previous === language || next === language || sameStart) translations.add(singable[i].index);
    }

    return { language, unsupported, translations };
};

/** The model to ask: see `planLyricAlignment`. */
export const alignLanguageFor = (
    lines: ReadonlyArray<Pick<Line, 'fullText'> & Partial<Pick<Line, 'startTime'>>>,
    hint: AlignLanguageHint = '',
    override: AlignLanguage | null = null,
): AlignLanguage => planLyricAlignment(lines, hint, override).language;

const INSTRUMENTAL_LYRIC_LINE = /纯音乐|纯音樂|請欣賞|请欣赏|instrumental|no lyrics|无歌词|無歌詞/i;

/**
 * Instrumental tracks sometimes carry a one-line placeholder as their "lyrics" («纯音乐，请欣赏»).
 * Aligning that line can only fail, so it is worth recognising before the model is asked.
 */
export const looksInstrumentalLyrics = (texts: ReadonlyArray<string>): boolean => {
    const singable = texts.filter(isSingableLine);
    if (singable.length === 0 || singable.length > 2) return false;
    return singable.some(text => INSTRUMENTAL_LYRIC_LINE.test(text));
};

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const isAlignableLine = (line: Line): boolean => (
    isSingableLine(line.fullText)
    && isFiniteNumber(line.startTime)
    && isFiniteNumber(line.endTime)
    && line.endTime > line.startTime
);

/** The lines of `lyrics` the aligner is asked about, in line order. */
export const alignRequestLines = (lyrics: LyricData): AlignRequestLine[] => lyrics.lines
    .filter(isAlignableLine)
    .map(line => ({ text: line.fullText, start: line.startTime, end: line.endTime }));

/**
 * Where `token` starts in `line`, at or after `from`.
 *
 * The English aligner lower-cases its tokens (`every` for the lyric's `Every`), so a case-sensitive
 * miss gets one case-folded retry. When folding changes the string's length (a few scripts do) the
 * folded offsets no longer map back to the line, so the miss stands and the line is refused instead
 * of being guessed at.
 */
const findTokenInLine = (line: string, token: string, from: number): number => {
    const exact = line.indexOf(token, from);
    const foldedLine = line.toLowerCase();
    if (foldedLine.length !== line.length) return exact;
    const folded = foldedLine.indexOf(token.toLowerCase(), from);
    // An exact-case hit may sit later than the intended word (`You ... you`): the aligner
    // speaks in lower case, so the earliest match at/after `from` is the one to take.
    if (folded < 0) return exact;
    return exact < 0 || folded < exact ? folded : exact;
};

/**
 * The words of one line from the aligner's tokens, timed, with their text joining back to
 * `fullText` exactly: the gap between two tokens (spaces, punctuation the model dropped) stays on the
 * word before it, as the parser formats do. Null when this line cannot be used: the aligner refused
 * it, its coverage is under MIN_LINE_COVERAGE, its times are not monotonic, or its tokens are not the
 * line's text in order (an OOV word makes the model's word list diverge from the lyric text).
 */
export const wordsFromAlignedLine = (
    fullText: string,
    result: AlignLineResult | undefined,
): Word[] | null => {
    if (!result || result.reason || !(result.coverage >= MIN_LINE_COVERAGE)) return null;
    const words: Word[] = [];
    let cursor = 0;
    let previousEnd = -Infinity;
    for (const token of result.words) {
        const text = token.text.trim();
        if (!text) continue;
        if (!(token.end > token.start) || token.start < previousEnd - 0.001) return null;
        const at = findTokenInLine(fullText, text, cursor);
        if (at < 0) return null;
        // Keep the line's own spelling: the tokens are what the model heard, `fullText` is the sheet,
        // and the words have to join back to the sheet exactly.
        const spelled = fullText.slice(at, at + text.length);
        const gap = fullText.slice(cursor, at);
        if (gap && words.length > 0) words[words.length - 1].text += gap;
        words.push({ text: words.length > 0 ? spelled : gap + spelled, startTime: token.start, endTime: token.end });
        cursor = at + text.length;
        previousEnd = token.end;
    }
    if (words.length === 0) return null;
    const rest = fullText.slice(cursor);
    // A residue made of punctuation is not a divergent word list: the model never returns commas or
    // full stops, and a tag sheet ends most of its lines with one. Hanging it on the last word keeps
    // the line; letters or digits left over still mean the model's word list was a different list.
    if (rest.trim() && HAS_LETTER_OR_DIGIT.test(rest)) return null;
    if (rest) words[words.length - 1].text += rest;
    return words;
};

export interface AlignedWordTiming {
    lyrics: LyricData;
    /** Lines that got real word times. */
    alignedLines: number;
    /** Lines that were asked about (the lines the aligner saw). */
    totalLines: number;
}

/**
 * Puts the aligner's answers on `lyrics`: `results[k]` belongs to the k-th line of
 * `alignRequestLines(lyrics)` (same order, same length). Lines it cannot use keep the words they had.
 * `isWordByWord` is only claimed when every line was placed — one line's estimated words exported as
 * word timings is a lie `.fia` would carry into every later export.
 */
export const applyAlignedWordTiming = (
    lyrics: LyricData,
    results: ReadonlyArray<AlignLineResult>,
): AlignedWordTiming => {
    const lineIndices: number[] = [];
    lyrics.lines.forEach((line, index) => {
        if (isAlignableLine(line)) lineIndices.push(index);
    });
    if (results.length !== lineIndices.length) {
        throw new Error(`word timing: ${results.length} answers for ${lineIndices.length} lines`);
    }
    const lines = [...lyrics.lines];
    let alignedLines = 0;
    lineIndices.forEach((lineIndex, k) => {
        const line = lyrics.lines[lineIndex];
        const words = wordsFromAlignedLine(line.fullText, results[k]);
        if (!words) return;
        lines[lineIndex] = { ...line, words };
        alignedLines += 1;
    });
    const totalLines = lineIndices.length;
    const isWordByWord = totalLines > 0 && alignedLines === totalLines ? true : lyrics.isWordByWord;
    return { lyrics: { ...lyrics, lines, isWordByWord }, alignedLines, totalLines };
};

/** 行内均摊时每个词至少保留的时长（秒）；极短行装不下时退化成等分。 */
export const MIN_WORD_SECONDS = 0.03;

const roundMillis = (seconds: number): number => Math.round(seconds * 1000) / 1000;

const equalSplitWords = (words: ReadonlyArray<Word>, startTime: number, endTime: number): Word[] => {
    const span = endTime - startTime;
    const count = words.length;
    return words.map((word, index) => ({
        ...word,
        startTime: roundMillis(startTime + (span * index) / count),
        endTime: roundMillis(startTime + (span * (index + 1)) / count),
    }));
};

/**
 * 把算好的词起点修正成「单调、每词 ≥MIN_WORD_SECONDS、末词留出自身时长」的最终分配。
 * 行短到连一个间隔都放不下时退化成等分（此时 30 ms 不可达，单调与末词钉行尾优先）。
 */
const assignWordStarts = (line: Line, starts: number[]): Line => {
    const words = line.words;
    const startTime = line.startTime;
    const endTime = line.endTime;
    const count = words.length;
    const span = endTime - startTime;
    const gap = Math.min(MIN_WORD_SECONDS, span / count);
    // 末词至少 MinWordSeconds：顶过头就把后面的起点依次往回拉，仍然保持单调。
    const latest = endTime - gap;
    if (starts[count - 1] > latest) {
        starts[count - 1] = Math.max(startTime + (count - 1) * gap, latest);
        for (let index = count - 2; index >= 1; index -= 1) {
            starts[index] = Math.min(starts[index], starts[index + 1] - gap);
        }
    }
    for (let index = 1; index < count; index += 1) {
        if (!(starts[index] > starts[index - 1])) {
            return { ...line, words: equalSplitWords(words, startTime, endTime) };
        }
    }
    return {
        ...line,
        words: words.map((word, index) => ({
            ...word,
            startTime: roundMillis(starts[index]),
            endTime: roundMillis(index + 1 < count ? starts[index + 1] : endTime),
        })),
    };
};

/**
 * 把一行的词起点按字数在 `[line.startTime, line.endTime]` 里重新均摊，返回新行（不改入参）。
 *
 * 口径与离线实验 dev/align/wordref-ratio.mjs 完全一致：首词起点 = 行起点，末词终点 = 行终点，
 * 中间按累计字数权重；权重是 `text.trim().length`，中文按字、拉丁按字符，标点也吃时长。
 * 保证单调、每词至少 MIN_WORD_SECONDS（不足时向后挪；末词自己的时长也要留，所以到行尾前
 * 会把前面几个词往回拉）。窗口短到装不下时退化成等分——此时 30 ms 不可达，单调与末词钉行尾
 * 优先。单词行、空行、全标点行（trim 后无字数）、`words` 为空、行窗无效：原样返回同一个对象。
 */
export const redistributeWordsByLength = (line: Line): Line => {
    const words = line.words;
    if (words.length < 2) return line;
    const startTime = line.startTime;
    const endTime = line.endTime;
    if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || !(endTime > startTime)) return line;
    // 全标点行（「......」「——」这类占位/间奏标记）没有可均摊的字数，原样返回。
    if (!words.some(item => HAS_LETTER_OR_DIGIT.test(item.text))) return line;
    const weights = words.map(word => word.text.trim().length);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    if (!(total > 0)) return line;

    const count = words.length;
    const span = endTime - startTime;
    const gap = Math.min(MIN_WORD_SECONDS, span / count);
    const starts: number[] = new Array<number>(count);
    starts[0] = startTime;
    let cumulative = weights[0];
    for (let index = 1; index < count; index += 1) {
        starts[index] = Math.max(startTime + (span * cumulative) / total, starts[index - 1] + gap);
        cumulative += weights[index];
    }
    return assignWordStarts(line, starts);
};

/**
 * 行内「字数 + 对齐器节奏」的混合分配（实验口径，默认不启用）。
 *
 * `redistributeWordsByLength` 只看字数，会抹掉对齐器对「这一句哪里唱得快、哪里拖长」的判断；
 * 但完全信对齐器又会回到 P0 的 0.445 s。这里把两者按 `rhythmWeight` 加权：
 * `(1-w) × 累计字数占比 + w × 对齐器给的相对位置`，再走同一套修正（单调、每词 ≥30 ms、末词钉行尾）。
 * `w = 0` 与按字数均摊一致，`w = 1` 尽量贴近对齐器（仍受单调与最短时长约束）。
 */
export const redistributeWordsBlended = (line: Line, rhythmWeight = 0.5): Line => {
    const words = line.words;
    if (words.length < 2) return line;
    const startTime = line.startTime;
    const endTime = line.endTime;
    if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || !(endTime > startTime)) return line;
    if (!words.some(item => HAS_LETTER_OR_DIGIT.test(item.text))) return line;
    const weights = words.map(word => word.text.trim().length);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    if (!(total > 0)) return line;

    const weight = Number.isFinite(rhythmWeight) ? Math.min(1, Math.max(0, rhythmWeight)) : 0.5;
    const count = words.length;
    const span = endTime - startTime;
    const starts: number[] = new Array<number>(count);
    starts[0] = startTime;
    let cumulative = weights[0];
    for (let index = 1; index < count; index += 1) {
        const byLength = cumulative / total;
        // 对齐器的起点可能落在行窗外面（整首偏移时尤其常见），夹回 0..1 再混。
        const byRhythm = Math.min(1, Math.max(0, (words[index].startTime - startTime) / span));
        starts[index] = startTime + span * ((1 - weight) * byLength + weight * byRhythm);
        cumulative += weights[index];
    }
    return assignWordStarts(line, starts);
};

/**
 * 一行的「词元」原文区间：CJK 逐字、西文/西里尔按词（词内撇号与连字符不拆）；
 * 分隔符与标点跟着前一个词元走，所以把这些区间按顺序拼起来正好是整行原文。
 */
const lineWordUnits = (text: string): { start: number; end: number }[] => {
    const tokens: { start: number; end: number }[] = [];
    let index = 0;
    while (index < text.length) {
        const char = text[index];
        if (CJK_CHAR.test(char)) {
            tokens.push({ start: index, end: index + 1 });
            index += 1;
            continue;
        }
        if (!HAS_LETTER_OR_DIGIT.test(char)) {
            index += 1;
            continue;
        }
        const start = index;
        index += 1;
        while (index < text.length) {
            const next = text[index];
            if (HAS_LETTER_OR_DIGIT.test(next)) {
                index += 1;
                continue;
            }
            if (
                WORD_JOINER.test(next)
                && index + 1 < text.length
                && HAS_LETTER_OR_DIGIT.test(text[index + 1])
            ) {
                index += 2;
                continue;
            }
            break;
        }
        tokens.push({ start, end: index });
    }
    // 分隔符与标点跟着**前一个**词元走（与 wordsFromAlignedLine 的 gap 口径一致）：
    // 词元 j 的范围到「下一个词元的起点」为止，所以标点不会跑到下一个词前面。
    return tokens.map((token, position) => ({
        start: position === 0 ? 0 : token.start,
        end: position + 1 < tokens.length ? tokens[position + 1].start : text.length,
    }));
};

/**
 * 没有对齐模型的语言（俄语、日语假名等）的退路：**不改用错的模型**，直接在每一行自己的
 * `[startTime, endTime]` 里按字数均摊词时间。行时间来自歌词本身或听写窗口，所以「一句从哪开始、
 * 到哪结束」仍然是真的，只有行内分布是估的——这比拿 en 模型硬对俄语文本可靠得多。
 *
 * 只对「有行时间」的可唱行动手；一行都没有返回 null（纯文本歌词没有时间锚，均摊到哪都说不通）。
 */
export const divideTimedLinesByLength = (
    lyrics: LyricData,
    skipLines: ReadonlySet<number> = new Set(),
): { lyrics: LyricData; dividedLines: number; totalLines: number } | null => {
    const lines = [...lyrics.lines];
    let dividedLines = 0;
    let totalLines = 0;
    lyrics.lines.forEach((line, index) => {
        if (skipLines.has(index)) return;
        if (!isSingableLine(line.fullText)) return;
        totalLines += 1;
        if (
            !Number.isFinite(line.startTime)
            || !Number.isFinite(line.endTime)
            || !(line.endTime > line.startTime)
        ) {
            return;
        }
        const units = lineWordUnits(line.fullText);
        if (units.length === 0) return;
        const words: Word[] = units.map(unit => ({
            text: line.fullText.slice(unit.start, unit.end),
            startTime: line.startTime,
            endTime: line.endTime,
        }));
        lines[index] = redistributeWordsByLength({ ...line, words });
        dividedLines += 1;
    });
    if (dividedLines === 0) return null;
    return {
        lyrics: {
            ...lyrics,
            lines,
            isWordByWord: dividedLines === totalLines ? true : lyrics.isWordByWord,
        },
        dividedLines,
        totalLines,
    };
};
