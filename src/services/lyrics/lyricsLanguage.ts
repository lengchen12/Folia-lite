import { getLocalSongsWithLyrics } from '../db';
import type { Line, LocalSong } from '../../types';
import { createStaffCreditMatcher, detectLeadingStaffBlock } from '../../utils/lyrics/staffCredits';
import { parseFoliaLyricDocument } from '../../utils/lyrics/foliaLyricDocument';
import { readStoredString, setStoredString } from '../../stores/storagePrimitives';
import { isInstrumentalSong } from '../instrumentalGenres';
import { readStoredInstrumentalGenres } from '../../stores/useLyricSettingsStore';

// src/services/lyrics/lyricsLanguage.ts
// 歌词的语言清点：一首歌的正文里，有多大比例的字不是用户当前界面语言的文字。
//
// 判据只有一条：**非当前语言字符占比 > 阈值（默认 20%）就该被翻译**。它不是「翻成中文」，
// 也不是「只认英语」——用户界面是日文，就把日文以外的字符算作外语；界面是印尼文（拉丁字母），
// 中文、日文、韩文、西里尔字母都算外语。所以阈值和用户语言都是显式参数，不写死。
//
// 只统计演唱文本：时间戳、词级标签、作词/作曲这类署名行、`//` 注音与译文行都不算。
// 清点只读一次曲库（带正文的全表），循环里不查数据库；结果按签名 + 阈值缓存 30 分钟。
export type ScriptId =
    | 'han'
    | 'hiragana'
    | 'katakana'
    | 'hangul'
    | 'latin'
    | 'cyrillic'
    | 'greek'
    | 'arabic'
    | 'thai'
    | 'devanagari'
    | 'other';

export type ScriptCensus = Record<ScriptId, number>;

export type LyricsCensusLine = {
    index: number;
    text: string;
    census: ScriptCensus;
};

export type LyricsLanguageCensus = {
    /** 去掉时间戳与词标签之后还有内容的行数。 */
    lineCount: number;
    total: number;
    counts: ScriptCensus;
    dominant: ScriptId | null;
    dominantShare: number;
    second: ScriptId | null;
    secondShare: number;
    /** 非当前语言字符的占比（census 不知道「当前语言」，由 needsTranslation 传入后才有意义）。 */
    perLine: LyricsCensusLine[];
};

/** 界面语言（= 用户当前语言）。目标语言只区分脚本：中文、日文、韩文各是一种文字，拉丁/西里尔等各算一类。 */
export type LyricsTargetLanguage = 'zh' | 'ja' | 'ko' | 'en' | 'id' | 'ru' | 'other';

export type TranslationNeedReason = 'none' | 'foreign' | 'unknown';

export type TranslationNeed = {
    needed: boolean;
    reason: TranslationNeedReason;
    /** 外语行数 ÷ 唱词行数（按行判，0–1）。reason 为 unknown 时是 0。 */
    foreignShare: number;
    /** 被判为外语的行数。 */
    foreignLines: number;
    /** 参与判定的唱词行数。 */
    lineCount: number;
};

export type LyricsSourceField =
    | 'localLyricsContent'
    | 'localSidecarLyricsContent'
    | 'embeddedLyricsContent';

export type LibraryLanguageEntry = {
    songId: string;
    title: string;
    artist: string;
    dominant: ScriptId | null;
    dominantShare: number;
    second: ScriptId | null;
    secondShare: number;
    /** 非当前语言字符占比，0–1。 */
    foreignShare: number;
    /** 曲库里已有非空译文（localTranslationLyricsContent 或侧车镜像）。 */
    hasTranslation: boolean;
    need: TranslationNeed;
    /** 参与计算的正文取自哪个字段（排查"为什么算成这样"时直接看这个）。 */
    sourceField: LyricsSourceField;
    /** 参与计算的字符总数（不含空白、标点、数字）。 */
    totalChars: number;
    /** 参与判定的唱词行数。 */
    totalLines: number;
    /** 其中被判为外语的行数。 */
    foreignLines: number;
    /** 各脚本的字符计数。 */
    scriptCounts: ScriptCensus;
    /** 参与计算的正文前几行，给"看计算"面板用。 */
    sampleText: string;
};

/** 默认阈值：非当前语言字符超过 20% 才算「值得翻译」。 */
export const DEFAULT_FOREIGN_THRESHOLD = 0.2;
export const MIN_FOREIGN_THRESHOLD = 0.05;
export const MAX_FOREIGN_THRESHOLD = 0.95;
const CACHE_TTL_MS = 30 * 60 * 1000;

const emptyCensus = (): ScriptCensus => ({
    han: 0,
    hiragana: 0,
    katakana: 0,
    hangul: 0,
    latin: 0,
    cyrillic: 0,
    greek: 0,
    arabic: 0,
    thai: 0,
    devanagari: 0,
    other: 0,
});

const scriptOf = (codePoint: number): ScriptId => {
    if (codePoint >= 0x4e00 && codePoint <= 0x9fff) return 'han';
    if (codePoint >= 0x3400 && codePoint <= 0x4dbf) return 'han';
    if (codePoint >= 0x3040 && codePoint <= 0x309f) return 'hiragana';
    if (codePoint >= 0x30a0 && codePoint <= 0x30ff) return 'katakana';
    if (codePoint >= 0xac00 && codePoint <= 0xd7af) return 'hangul';
    if (codePoint >= 0x1100 && codePoint <= 0x11ff) return 'hangul';
    if (
        (codePoint >= 0x41 && codePoint <= 0x5a) ||
        (codePoint >= 0x61 && codePoint <= 0x7a) ||
        (codePoint >= 0xc0 && codePoint <= 0x24f) ||
        (codePoint >= 0x1e00 && codePoint <= 0x1eff)
    ) return 'latin';
    if (codePoint >= 0x400 && codePoint <= 0x4ff) return 'cyrillic';
    if (codePoint >= 0x370 && codePoint <= 0x3ff) return 'greek';
    if (codePoint >= 0x600 && codePoint <= 0x6ff) return 'arabic';
    if (codePoint >= 0xe00 && codePoint <= 0xe7f) return 'thai';
    if (codePoint >= 0x900 && codePoint <= 0x97f) return 'devanagari';
    return 'other';
};

/** 词级标签（`[00:12.34]<00:12.40>字`）不是歌词；剥掉标签后剩下的才是行级纯文本。 */
const STRIP_INLINE_TAGS = /<[^>]*>|\[[^\]]*\]/g;
const TRANSLATION_LINE = /^\s*(\/\/|~)\s*/;
// 署名行（作词/作曲/编曲/Produced by…）不是唱出来的，不能算进语言比例。
// 判据不自己造词表：复用歌词渲染层已有的 staff 识别（src/utils/lyrics/staffCredits.ts）——
// 它有词表 + 「冒号形状 + 只作用于开头块」的结构约束，是跟真实歌词文件摩擦出来的。
const staffLineMatcher = createStaffCreditMatcher();

/**
 * 库里的正文可能是一份序列化的 `.fia` JSON（导入工作台产物、导出再导入）。
 * 直接按行数 JSON 会把键名当成拉丁正文，一首中文歌会被算成「97.9% 外语」——
 * 所以先把文档解析成真正的歌词行，再走后面的统计。
 */
const linesOfDocument = (text: string): string[] => {
    const trimmed = text.trimStart();
    if (!trimmed.startsWith('{')) return text.split(/\r?\n/);
    try {
        const document = parseFoliaLyricDocument(text);
        if (document && document.lines.length > 0) {
            return document.lines.map(line => line.fullText);
        }
    } catch {
        // 不是合法文档：当普通文本处理。
    }
    return text.split(/\r?\n/);
};

export const censusText = (text: string): LyricsCensusLine[] => {
    // 先把原始文本变成行级纯文本（去时间戳、去词级标签），后面的统计只看这份文本。
    const plainLines = linesOfDocument(text).map((raw, index) => ({
        index,
        text: raw.replace(STRIP_INLINE_TAGS, '').trim(),
    }));
    const staffCandidates = plainLines.map(line => ({ fullText: line.text }) as Line);
    const staffBlock = detectLeadingStaffBlock(staffCandidates, staffLineMatcher);
    const skipped = new Set<number>(staffBlock?.memberIndexes ?? []);
    const lines: LyricsCensusLine[] = [];
    for (const entry of plainLines) {
        const line = entry.text;
        if (!line) continue;
        // 译文行与注音行是派的产物，不参与「这首歌在唱什么语言」的判定。
        if (TRANSLATION_LINE.test(line)) continue;
        if (skipped.has(entry.index)) continue;
        if (staffLineMatcher(staffCandidates[entry.index])) continue;
        const census = emptyCensus();
        for (const char of line) {
            const code = char.codePointAt(0);
            if (code === undefined) continue;
            if (/\s/.test(char)) continue;
            if (/[\p{P}\p{S}]/u.test(char)) continue;
            // 数字不是任何一种「文字」，别让 `2024`、时间戳残渣把外语占比抬上去。
            if (/\p{N}/u.test(char)) continue;
            census[scriptOf(code)] += 1;
        }
        lines.push({ index: entry.index, text: line, census });
    }
    return lines;
};
const scriptRank = (census: ScriptCensus): { dominant: ScriptId | null; dominantShare: number; second: ScriptId | null; secondShare: number; total: number } => {
    const entries = Object.entries(census) as [ScriptId, number][];
    let total = 0;
    for (const [, count] of entries) total += count;
    const sorted = entries.filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1]);
    if (total === 0 || sorted.length === 0) {
        return { dominant: null, dominantShare: 0, second: null, secondShare: 0, total };
    }
    const [dominant, dominantCount] = sorted[0];
    const [second, secondCount] = sorted[1] ?? [null, 0];
    return {
        dominant,
        dominantShare: dominantCount / total,
        second,
        secondShare: secondCount / total,
        total,
    };
};

export const censusLines = (lines: readonly LyricsCensusLine[]): LyricsLanguageCensus => {
    const counts = emptyCensus();
    for (const line of lines) {
        for (const key of Object.keys(counts) as ScriptId[]) counts[key] += line.census[key];
    }
    const ranked = scriptRank(counts);
    return {
        lineCount: lines.length,
        total: ranked.total,
        counts,
        dominant: ranked.dominant,
        dominantShare: ranked.dominantShare,
        second: ranked.second,
        secondShare: ranked.secondShare,
        perLine: [...lines],
    };
};

const LANGUAGE_SCRIPTS: Record<LyricsTargetLanguage, ReadonlySet<ScriptId>> = {
    zh: new Set(['han']),
    ja: new Set(['hiragana', 'katakana', 'han']),
    ko: new Set(['hangul', 'han']),
    en: new Set(['latin']),
    id: new Set(['latin']),
    ru: new Set(['cyrillic']),
    other: new Set(),
};

/** 界面语言（`zh-CN` / `en` / `in` …）→ 语言类；未知一律按 other（此时所有正文都算外语）。 */
export const userLanguageOfLocale = (locale: string): LyricsTargetLanguage => {
    const code = locale.toLowerCase().split('-')[0];
    if (code === 'zh') return 'zh';
    if (code === 'ja') return 'ja';
    if (code === 'ko') return 'ko';
    if (code === 'en') return 'en';
    if (code === 'in' || code === 'id') return 'id';
    if (code === 'ru') return 'ru';
    return 'other';
};

export const clampForeignThreshold = (value: number): number => {
    if (!Number.isFinite(value)) return DEFAULT_FOREIGN_THRESHOLD;
    return Math.min(MAX_FOREIGN_THRESHOLD, Math.max(MIN_FOREIGN_THRESHOLD, value));
};

/**
 * 判定：**外语行占唱词行的比例**是否超过阈值。
 * 为什么按行不按字：一首中文歌里一个英文 hook 的字符可能占到 20%，
 * 但它只是一两行；反过来一小段英文报幕字很少却占了很多行。按行更接近
 * 「这首歌有多少要翻」。阈值由调用方显式传入，默认 20%。
 */
export const needsTranslation = (
    census: LyricsLanguageCensus,
    userLanguage: LyricsTargetLanguage,
    foreignThreshold: number = DEFAULT_FOREIGN_THRESHOLD,
): TranslationNeed => {
    if (census.lineCount === 0) {
        return { needed: false, reason: 'unknown', foreignShare: 0, foreignLines: 0, lineCount: 0 };
    }
    const allowed = LANGUAGE_SCRIPTS[userLanguage];
    let lineCount = 0;
    let foreignLines = 0;
    for (const line of census.perLine) {
        const ranked = scriptRank(line.census);
        // 只有数字/标点的行不是唱词，不进分母。
        if (!ranked.dominant) continue;
        lineCount += 1;
        // 中文任务里，汉字占主导但带假名/韩文的行仍然是日文/韩文：日文歌词的汉字占比
        // 常常超过 60%，只看主导脚本会把很多日语歌算成「不需要翻译」（用户 2026-12-30）。
        const hasKanaOrHangul = line.census.hiragana > 0 || line.census.katakana > 0 || line.census.hangul > 0;
        if (!allowed.has(ranked.dominant) || (userLanguage === 'zh' && hasKanaOrHangul)) foreignLines += 1;
    }
    if (lineCount === 0) {
        return { needed: false, reason: 'unknown', foreignShare: 0, foreignLines: 0, lineCount: 0 };
    }
    const foreignShare = foreignLines / lineCount;
    const threshold = clampForeignThreshold(foreignThreshold);
    if (foreignShare > threshold) {
        return { needed: true, reason: 'foreign', foreignShare, foreignLines, lineCount };
    }
    return { needed: false, reason: 'none', foreignShare, foreignLines, lineCount };
};

const THRESHOLD_STORAGE_KEY = 'lyrics_foreign_threshold';

export const readForeignThreshold = (): number => {
    const stored = readStoredString(THRESHOLD_STORAGE_KEY);
    if (!stored) return DEFAULT_FOREIGN_THRESHOLD;
    return clampForeignThreshold(Number(stored));
};

export const saveForeignThreshold = (value: number): void => {
    const next = clampForeignThreshold(value);
    setStoredString(THRESHOLD_STORAGE_KEY, String(next));
};


const lyricSourceOf = (song: LocalSong): { field: LyricsSourceField; text: string } => {
    if (song.localLyricsContent) return { field: 'localLyricsContent', text: song.localLyricsContent };
    if (song.localSidecarLyricsContent) return { field: 'localSidecarLyricsContent', text: song.localSidecarLyricsContent };
    if (song.embeddedLyricsContent) return { field: 'embeddedLyricsContent', text: song.embeddedLyricsContent };
    return { field: 'localLyricsContent', text: '' };
};

const lyricTextOf = (song: LocalSong): string => lyricSourceOf(song).text;

const hasTranslationOf = (song: LocalSong): boolean =>
    Boolean(song.localTranslationLyricsContent?.trim() || song.embeddedTranslationLyricsContent?.trim());

type CacheEntry = { at: number; signature: string; userLanguage: LyricsTargetLanguage; threshold: number; entries: LibraryLanguageEntry[]; skippedInstrumental: number };

let cache: CacheEntry | null = null;

/** 上一次清点忽略掉的纯音乐首歌数；第一步界面上用它说明「为什么这首歌没出现」。 */
let lastSkippedInstrumental = 0;

export const lastSkippedInstrumentalCount = (): number => lastSkippedInstrumental;

const signatureOf = (songs: readonly LocalSong[], instrumental: ReadonlySet<string>): string => {
    // 只把与清点有关的变化算进签名：歌词正文、译文、曲库 id 集合、纯音乐标记。
    let hash = 2166136261;
    const feed = (value: string) => {
        for (let i = 0; i < value.length; i += 1) {
            hash ^= value.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
        }
    };
    feed(String(songs.length));
    for (const song of songs) {
        feed(song.id);
        feed(lyricTextOf(song).length.toString());
        feed(hasTranslationOf(song) ? '1' : '0');
        feed(instrumental.has(song.id) ? 'i' : '');
    }
    return (hash >>> 0).toString(36);
};

const entryKeyOf = (song: LocalSong, userLanguage: LyricsTargetLanguage, threshold: number): string => {
    const text = lyricTextOf(song);
    return [song.id, userLanguage, String(threshold), text.length, hasTranslationOf(song) ? '1' : '0'].join('|');
};

type PerSongCache = { key: string; entry: LibraryLanguageEntry | null };

/** 逐曲缓存：歌词正文长度与译文有无没变就不重新分词，整库第二次扫描只做一遍签名。 */
const perSongCache = new Map<string, PerSongCache>();

const entryOf = (song: LocalSong, userLanguage: LyricsTargetLanguage, threshold: number): LibraryLanguageEntry | null => {
    const key = entryKeyOf(song, userLanguage, threshold);
    const cached = perSongCache.get(song.id);
    if (cached && cached.key === key) return cached.entry;
    const text = lyricTextOf(song);
    if (!text.trim()) {
        perSongCache.set(song.id, { key, entry: null });
        return null;
    }
    const census = censusLines(censusText(text));
    if (census.lineCount === 0) {
        perSongCache.set(song.id, { key, entry: null });
        return null;
    }
    const need = needsTranslation(census, userLanguage, threshold);
    const source = lyricSourceOf(song);
    const entry: LibraryLanguageEntry = {
        songId: song.id,
        title: song.title || song.importedMetadata.title || song.filePath.split(/[\\/]/).pop() || song.id,
        artist: song.importedMetadata.artistNames.join(' / '),
        dominant: census.dominant,
        dominantShare: census.dominantShare,
        second: census.second,
        secondShare: census.secondShare,
        foreignShare: need.foreignShare,
        hasTranslation: hasTranslationOf(song),
        need,
        sourceField: source.field,
        totalChars: census.total,
        totalLines: need.lineCount,
        foreignLines: need.foreignLines,
        scriptCounts: census.counts,
        sampleText: census.perLine
            .slice(0, 6)
            .map(line => line.text)
            .join('\n')
            .slice(0, 400),
    };
    perSongCache.set(song.id, { key, entry });
    return entry;
};

export type ScanOptions = {
    /** 用户当前语言；不传就按界面语言之外的默认值（zh）算，调用方通常显式传 `userLanguageOfLocale(i18n.language)`。 */
    target?: LyricsTargetLanguage;
    /** 非当前语言字符占比阈值，0–1；默认 20%。 */
    foreignThreshold?: number;
    signal?: AbortSignal;
    /** 忽略 30 分钟缓存，强制重扫（用户在列表里点「清点曲库」时传 true）。 */
    force?: boolean;
};

/** 清点整库：一次读全表（带歌词正文），循环不查库；结果 30 分钟内复用。 */
export const scanLibraryLanguages = async (options: ScanOptions = {}): Promise<LibraryLanguageEntry[]> => {
    const userLanguage = options.target ?? 'zh';
    const threshold = clampForeignThreshold(options.foreignThreshold ?? readForeignThreshold());
    const songs = await getLocalSongsWithLyrics();
    // 纯音乐不进这一步：用户手标的标记 + 设置里的纯音乐流派白名单，两处任意命中就跳过。
    // 一首纯音乐没有演唱文本，留在列表里只会让「值得翻译」被噪声填满。
    const instrumentalMarkers = readStoredInstrumentalGenres();
    const instrumental = new Set<string>();
    for (const song of songs) {
        if (isInstrumentalSong(song, instrumentalMarkers)) instrumental.add(song.id);
    }
    const signature = signatureOf(songs, instrumental);
    if (
        !options.force
        && cache
        && cache.signature === signature
        && cache.userLanguage === userLanguage
        && cache.threshold === threshold
        && Date.now() - cache.at < CACHE_TTL_MS
    ) {
        lastSkippedInstrumental = cache.skippedInstrumental;
        return cache.entries;
    }
    const entries: LibraryLanguageEntry[] = [];
    let skippedInstrumental = 0;
    for (const song of songs) {
        if (options.signal?.aborted) break;
        if (instrumental.has(song.id)) {
            skippedInstrumental += 1;
            continue;
        }
        const entry = entryOf(song, userLanguage, threshold);
        if (entry) entries.push(entry);
    }
    lastSkippedInstrumental = skippedInstrumental;
    cache = { at: Date.now(), signature, userLanguage, threshold, entries, skippedInstrumental };
    return entries;
};

/** 清点结果里的「值得翻译」集合（不限译文有无）；界面上默认只列这个集合。 */
export const songsWorthTranslating = (entries: readonly LibraryLanguageEntry[]): LibraryLanguageEntry[] =>
    entries.filter(entry => entry.need.needed);

/** 只保留「值得翻译且还没有译文」的歌；批量翻译只跑这个集合。 */
export const songsNeedingTranslation = (entries: readonly LibraryLanguageEntry[]): LibraryLanguageEntry[] =>
    entries.filter(entry => entry.need.needed && !entry.hasTranslation);

/** 测试用：清掉模块级缓存。 */
export const resetLanguageScanCache = (): void => {
    cache = null;
    lastSkippedInstrumental = 0;
    perSongCache.clear();
};
