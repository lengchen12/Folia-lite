import type { LyricData, SongResult } from '../../types';
import { getLocalSong } from '../db';
import { generatedLyricsFileName, saveGeneratedLyrics } from './generatedLyrics';
import { isLocalPlaybackSong } from '../../utils/appPlaybackGuards';
import { resolveLocalSongLyrics } from '../../utils/lyrics/localSongLyrics';
import { buildFoliaLyricDocument, serializeFoliaLyricDocument } from '../../utils/lyrics/foliaLyricDocument';
import {
    MIN_SONG_COVERAGE,
    divideTimedLinesByLength,
    isSingableLine,
    looksInstrumentalLyrics,
    planLyricAlignment,
    redistributeWordsBlended,
    redistributeWordsByLength,
    wordsFromAlignedLine,
    type AlignLanguage,
} from '../../utils/lyrics/wordTiming';
import { runLineAlignment } from './textTimingRun';
import { asrLineRequests, asrWindowsFor, type WindowOptions } from './asrLineWindows';
import { STEM_RATE } from './vocalSamples';
import { detectOnsets, refineWordStarts } from '../../utils/lyrics/wordOnsets';
import { buildVocalEnvelope, estimateSheetOffset, trimLineEnd, nearestVocalOnset, singingSpan, LINE_START_DRIFT_SECONDS, type SheetOffset, type VocalEnvelope } from '../../utils/lyrics/vocalActivity';
import { writeTimingEvidence, type LineTimingEvidence } from './timingEvidence';
import { readWordDistribution } from './wordDistributionPreference';
import { getSingingLanguage } from './singingLanguage';

// src/services/lyrics/wordTimingRun.ts
// 逐字歌词的整条流水线：这首歌的人声整轨（htdemucs vocals）→ 16 kHz 单声道 → 按行喂给
// 分析进程里的强制对齐器（electron/analysis/align.cjs）→ 把每行的字/词时间写回 LyricData →
// 序列化成 Folia 自有格式 `.fia` 的文本。
//
// 人声/重采样/对齐这一段和「任意文本配行级时间轴」（textTimingRun 的 alignTextToAudio）共用
// runLineAlignment；本文件保留的只是逐字这一头：先拿到每行的窗口，再让对齐器给出词级时间。
// 窗口优先用歌词自己的 start/end；歌词没有时间（搜索来的纯文本、未定时的导入、听写草稿）时
// 由 asrLineWindows 用听写的真实时间当锚——这两种窗口都是「量」出来的，不是按整曲时长均分，
// 所以逐字结果不会因为歌词缺时间就整首失败。
//
// 为什么不落到用户目录：Folia 没有「写歌词侧车文件」的通道（electron/preload.cjs 只有读取），
// 而 AGENTS.md 禁止改用户文件。生成的 `.fia` 文本进 local_music 的 localLyricsContent
// （localLyricsOrigin='upload'），播放链本来就按内容嗅探 `.fia`（LocalFileLyricAdapter），
// 所以不需要文件名/扩展名也能读回来。导出成真文件仍然走原来的歌词导出对话框。
//
// 失败一律是不写：原来那行级歌词还在库里，播放不受影响；UI 拿 failure 码自己出文案。

export type WordTimingPhase = 'separating' | 'aligning' | 'writing';

export interface WordTimingProgress {
    phase: WordTimingPhase;
    /** separating: finished stem segments; aligning/writing: absent. */
    done?: number;
    count?: number;
}

export type WordTimingFailure =
    | 'not-local'
    | 'no-lyrics'
    | 'no-lines'
    | 'model-missing'
    | 'vocals-unavailable'
    | 'vocals-failed'
    | 'cancelled'
    | 'align-declined'
    | 'coverage-low'
    | 'unsupported-language'
    | 'instrumental-lyrics'
    | 'write-failed';

export type WordTimingResult =
    | {
        ok: true;
        fia: string;
        language: AlignLanguage;
        alignedLines: number;
        totalLines: number;
        /** Existing line timings the measurement disagreed with by more than a second. */
        lineDrift: { lines: number; worstSeconds: number };
        /** 行首与最近人声起音相差 ≥0.2 s 的行数（只提示，不改时间）。 */
        lineStartDrift: { lines: number; worstSeconds: number };
        /** 行尾被收掉 ≥0.15 s 的行数（人声说这一行早就唱完了）。 */
        trimmed: { lines: number; worstSeconds: number };
        /** 整行都落在人声区间外的行数：不送对齐器，也不算进覆盖率分母。 */
        unsung: { lines: number };
        /**
         * `'line-window'` = 这首歌的语言没有对齐模型，结果是「行时间是真的、行内按字数均分」，
         * 不是对齐器的测量值；null = 正常路径（对齐器真的逐词量过）。
         */
        fallback: 'line-window' | null;
        /**
         * 整首时间轴平移校正：歌词表的行首与实测人声起音系统性错开，且错得一致（中位 ≥0.25 s、
         * IQR ≤0.6 s），于是整首按中位偏差挪了一次再对齐。null = 没校（不需要，或不够像平移）。
         */
        sheetOffset: SheetOffset | null;
    }
    | { ok: false; failure: WordTimingFailure; detail?: string };

export interface WordTimingOptions {
    onProgress?: (progress: WordTimingProgress) => void;
    /**
     * The first line the singing actually starts on (its text, as marked in the timeline). Lines above
     * it are skipped: aligning them places words in an intro that has none, and their failure is then
     * reported as the whole song's. Absent means "the first text line".
     */
    anchorText?: string;
    /**
     * 听写窗口：`fine` 把 ASR 窗口缩到 5 s（P0：参考可信子集 ≤100 ms 命中率 13.0% → 19.6%，
     * 代价是听写调用 ×5，单首从 25–30 s 变成约 2 分钟）；`standard`/缺省用 25 s。
     * 只在歌词缺行时间、需要从听写里量窗口时才起作用；有行时间时走歌词自己的窗口。
     * 默认是 `standard`：P0 逐曲复核里 20 首改善 8、变差 8、持平 4，不适合替所有歌做决定。
     */
    transcript?: 'standard' | 'fine';
    /**
     * 实验臂：用人声轨的起音（onset）把每个词的起点吸到附近的强起音上（wordOnsets.ts）。
     * 只动 `startTime`：词序、行时间、词尾一律不动；起音只当「候选」，不接受就不动。
     * **默认 false**：还没做过 A/B 对照（离线参照集上的收益未知），未经对照前不进默认路径。
     * 人声 PCM 现在无论如何都会留下（行尾收尾要用），所以这条开关只影响「是否拿起音改时间」。
     */
    refineOnsets?: boolean;
    /**
     * 行内分布：`proportional` 把每行的词起点按字数在行窗内均摊（默认，与离线实验同口径），
     * `aligned` 保留对齐器自己给出的词起点，`blended` 把两者按 `blendedRhythmWeight` 混合
     * （**实验口径**，不进设置、不做默认）。缺省时从偏好 `lyrics_word_distribution_v1` 读；
     * 批量处理不单独给选项，走同一条链路自动继承。
     */
    distribution?: 'proportional' | 'aligned' | 'blended';
    /** `blended` 里对齐器节奏占的比重，0 = 纯字数、1 = 纯对齐器；默认 0.5。 */
    blendedRhythmWeight?: number;
    /**
     * 演唱语言覆盖（`zh` / `en`）：中文翻唱 + 英文原词的表格靠字面投票会判反，用户点名后就不再投票。
     * 缺省时从按曲偏好 `lyrics_singing_language_v1` 读；两边都没有就回到自动判定。
     */
    languageOverride?: AlignLanguage | null;
}

/** `fine` 对应的听写窗口长度（秒）；`transcribe.cjs` 把请求值钳在 2..25 s。 */
const FINE_TRANSCRIPT_CHUNK_SECONDS = 5;

// 一次只跑一单：人声分离本来就独占 GPU stem 通道（claimant 'lyricsAlign'），UI 也只有一个按钮。
// 批量生成时逐首串行调用；取消就是让 stem 运行发现 claimant 走了，它会自己停下来。
let cancelActive: (() => void) | null = null;

const lyricsFor = async (songId: string): Promise<LyricData | null> => {
    const localSong = await getLocalSong(songId);
    if (!localSong) return null;
    const local = await resolveLocalSongLyrics(localSong, 'local');
    if (local.lyrics) return local.lyrics;
    const embedded = await resolveLocalSongLyrics(localSong, 'embedded');
    return embedded.lyrics;
};

/** The gap kept between two words, and between two lines, when the repairs are laid out (seconds). */
export const WORD_GAP_SECONDS = 0.03;
export const LINE_GAP_SECONDS = 0.08;

/**
 * Spreads `count` word starts across `[from, to]`. The aligner's own rhythm is kept when it measured
 * one; when it handed back the same time for several words (a line crushed against its window end)
 * the character counts decide instead. A minimum gap is enforced afterwards, and a tail that
 * overflows the budget pulls the whole run back rather than piling up at the end.
 */
const spreadStarts = (
    positions: ReadonlyArray<number>,
    weights: ReadonlyArray<number>,
    from: number,
    to: number,
    gap: number,
): number[] => {
    const count = positions.length;
    if (count === 1) return [from];
    const span = Math.max(0, to - from);
    const step = Math.min(gap, span / (count - 1));
    const first = positions[0];
    const measured = positions[count - 1] - first;
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    let walked = 0;
    const starts = weights.map((weight, index) => {
        const ratio = measured > 0.001
            ? (positions[index] - first) / measured
            : totalWeight > 0 ? walked / totalWeight : index / (count - 1);
        walked += weight;
        return from + Math.min(1, Math.max(0, ratio)) * span;
    });
    for (let index = 1; index < count; index += 1) {
        starts[index] = Math.max(starts[index], starts[index - 1] + step);
    }
    const overflow = starts[count - 1] - to;
    if (overflow > 0) {
        for (let index = 0; index < count; index += 1) starts[index] -= (overflow * index) / (count - 1);
        for (let index = 1; index < count; index += 1) {
            starts[index] = Math.max(starts[index], starts[index - 1] + step);
        }
    }
    return starts.map(start => Math.round(start * 1000) / 1000);
};

/** Asks the running generation to stop; it resolves with failure 'cancelled' without writing. */
export const cancelWordTimingGeneration = (): void => {
    cancelActive?.();
};

/**
 * Writes the aligner's answers back onto the lines it was asked about. A line that had no times gets
 * them from its own words, so an untimed lyric comes out of this run timed as well as word-by-word.
 */
const applyAnswersToLines = (
    lyrics: LyricData,
    targets: ReadonlyArray<{ index: number; line: LyricData['lines'][number] }>,
    answers: ReadonlyArray<{ words?: ReadonlyArray<{ text: string; start: number; end: number }>; coverage?: number; reason?: string }>,
    // 收尾过的行右端：行窗口的「结束」不一定是歌词的结束，人声轨说它更早停，就用后者。
    // 只影响这一行的窗口与行内分布，行起点始终来自歌词/对齐器。
    endOverrides?: ReadonlyMap<number, number> | null,
) : { lyrics: LyricData; alignedLines: number; totalLines: number; lineDrift: { lines: number; worstSeconds: number } } => {
    const lines = [...lyrics.lines];
    let alignedLines = 0;
    // 「已有的行级时间」和「量出来的首字时间」可能不是同一件事：前者来自用户的 LRC/导入，
    // 后者来自对齐器。两者差得远说明其中一方错了，这里只记账、不擅自替换（替换是破坏性的），
    // 由 UI 提示用户。阈值取 1 秒：一秒以内的偏差在听感上还是「同一句」。
    const DRIFT_SECONDS = 1;
    let driftLines = 0;
    let worstDrift = 0;
    targets.forEach((target, position) => {
        const words = wordsFromAlignedLine(target.line.fullText, answers[position] as never);
        if (!words || words.length === 0) return;
        const endTime = endOverrides?.get(target.index) ?? target.line.endTime;
        const timed = endTime > target.line.startTime;
        if (timed) {
            const drift = Math.abs(words[0].startTime - target.line.startTime);
            if (drift > DRIFT_SECONDS) {
                driftLines += 1;
                worstDrift = Math.max(worstDrift, drift);
            }
        }
        lines[target.index] = {
            ...target.line,
            startTime: timed ? target.line.startTime : words[0].startTime,
            endTime: timed ? endTime : words[words.length - 1].endTime,
            words,
        };
        alignedLines += 1;
    });
    // 一个词只有「起点」是量出来的：终点就取下一个词的起点，末字终点到行末。对齐器是按行独立
    // 开窗算的（窗口前后各带 0.3 s 余量），行与行之间没有人接缝，于是会出现三种形态：同一行里
    // 几个词拿到同一个时间；上一行末字压到下一行首字；行尾几个字被挤在行终点上（用户截图里的
    // 整行末三字同时间）。这里按整首歌一条时间线重排一次：全局单调、词间留 30 ms、行间留 80 ms；
    // 行终点装不下的行宁可让末字撑出行末，也不把字压成同一个时间。
    let cursor = 0;
    targets.forEach((target, position) => {
        const line = lines.at(target.index);
        const words = line?.words;
        if (!line || !words || words.length === 0) return;
        // 收尾过的行，`lines` 里的 endTime 已经是人声轨给的收尾点。
        const endTime = line.endTime;
        const timed = endTime > line.startTime;
        // 下一行（有行时间的）的起点是这一行词的上限；没有就交给对齐器自己的跨度。
        const nextTimedStart = targets
            .slice(position + 1)
            .map(item => lines.at(item.index))
            .find(item => item && item.endTime > item.startTime)?.startTime ?? Number.POSITIVE_INFINITY;
        const low = Math.max(timed ? line.startTime : 0, cursor > 0 ? cursor + LINE_GAP_SECONDS : 0);
        // 人声轨已经把这一行收短了：末字可以贴住收尾点，但不允许再用上一行的游标把它撑回去
        // （撑回去等于把行尾那段没人唱的空白又摊回字与字之间，正是「行末对不上」的来源）。
        const trimmedEnd = endOverrides?.get(target.index) ?? null;
        const needed = Math.max(0, words.length - 1) * WORD_GAP_SECONDS;
        const high = timed
            ? Math.max(low + needed, Math.min(endTime, nextTimedStart - LINE_GAP_SECONDS))
            : Math.max(low + needed, words[words.length - 1].startTime + WORD_GAP_SECONDS);
        const starts = spreadStarts(
            words.map(word => word.startTime),
            words.map(word => Math.max(1, word.text.replace(/\s+/gu, '').length)),
            low,
            high,
            WORD_GAP_SECONDS,
        );
        const lastDuration = Math.max(
            WORD_GAP_SECONDS,
            timed
                ? Math.max(0, endTime - starts[starts.length - 1])
                : words[words.length - 1].endTime - words[words.length - 1].startTime,
        );
        const lastEnd = starts[starts.length - 1] + lastDuration;
        const repaired = words.map((word, index) => ({
            ...word,
            startTime: starts[index],
            endTime: index + 1 < starts.length ? starts[index + 1] : lastEnd,
        }));
        cursor = lastEnd;
        lines[target.index] = {
            ...line,
            startTime: timed ? line.startTime : repaired[0].startTime,
            endTime: timed ? (trimmedEnd === null ? Math.max(endTime, cursor) : endTime) : cursor,
            words: repaired,
        };
    });
    const isWordByWord = alignedLines === targets.length ? true : lyrics.isWordByWord;
    return {
        lyrics: { ...lyrics, lines, isWordByWord },
        alignedLines,
        totalLines: targets.length,
        lineDrift: { lines: driftLines, worstSeconds: worstDrift },
    };
};

/**
 * 行尾收尾：人声轨的能量包络说这一行什么时候真唱完，就用它当窗口右端。行首一概不动——
 * LRC 的行首实测很准（到最近起音中位 14–90 ms），只有右端被「下一行什么时候开始」拉长，
 * 8 首参照里平均拉长 1.72 倍，行内每个字都跟着晚。
 *
 * 返回 null 表示这首歌没有一行值得收（纯音乐前奏、人声分离失败给的静音轨等），调用方保持原样。
 */
const buildLineEndOverrides = (
    targets: ReadonlyArray<{ index: number; line: LyricData['lines'][number] }>,
    envelope: VocalEnvelope,
): ReadonlyMap<number, number> | null => {
    const overrides = new Map<number, number>();
    for (const target of targets) {
        const { startTime, endTime } = target.line;
        if (!(endTime > startTime)) continue;
        const trimmed = trimLineEnd(envelope, startTime, endTime);
        if (trimmed !== null) overrides.set(target.index, trimmed);
    }
    return overrides.size > 0 ? overrides : null;
};

/**
 * 整首平移对齐窗口：只改对齐器看到的 start/end，不动歌词原文。`delta` 由
 * `estimateSheetOffset` 给出（正数 = 唱得比歌词晚，窗口该往后挪）。
 */
const shiftLineWindows = (
    lines: ReadonlyArray<{ text: string; start: number; end: number }>,
    delta: number,
): ReadonlyArray<{ text: string; start: number; end: number }> => lines.map(line => ({
    text: line.text,
    start: Math.max(0, line.start + delta),
    end: Math.max(0.2, line.end + delta),
}));

const evidenceSummary = (values: ReadonlyArray<number>): { lines: number; worstSeconds: number } => {    let worst = 0;
    for (const value of values) worst = Math.max(worst, Math.abs(value));
    return { lines: values.length, worstSeconds: worst / 1000 };
};

/**
 * 人声证据：行首与最近起音的偏差、行尾被收掉多少。只记账给 UI 提示，不改任何时间。
 * 行首偏差只收 ≥200 ms 的（再小的差异在听感上还是同一句，标出来只会变成噪音）。
 */
const buildTimingEvidence = (
    targets: ReadonlyArray<{ index: number; line: LyricData['lines'][number] }>,
    envelope: VocalEnvelope,
): LineTimingEvidence => {
    const startDriftMs: Record<number, number> = {};
    const trimmedMs: Record<number, number> = {};
    for (const target of targets) {
        const { startTime, endTime } = target.line;
        if (!(endTime > startTime)) continue;
        const key = Math.round(startTime * 1000);
        const onset = nearestVocalOnset(envelope, startTime);
        if (onset !== null) {
            const drift = Math.round((onset - startTime) * 1000);
            if (Math.abs(drift) >= LINE_START_DRIFT_SECONDS * 1000) startDriftMs[key] = drift;
        }
        const trimmed = trimLineEnd(envelope, startTime, endTime);
        if (trimmed !== null) trimmedMs[key] = Math.round((endTime - trimmed) * 1000);
    }
    return { startDriftMs, trimmedMs };
};

/**
 * 实验臂（`options.refineOnsets`）：拿人声轨的起音把已对齐行的每个词起点吸到附近最强的那条起音上。
 * `refineWordStarts` 保证只改 `startTime`、保持单调、无起音零改动；这里只负责把整首歌的行串起来。
 * 任何一步失败都静默退回未细化的结果——这条臂是拿来和 A 臂对照的，不能让整首歌因此失败。
 */
const refineStartsOnVocalOnsets = (
    applied: ReturnType<typeof applyAnswersToLines>,
    scoped: ReadonlyArray<{ index: number; line: LyricData['lines'][number] }>,
    samples: Float32Array,
): ReturnType<typeof applyAnswersToLines> => {
    try {
        const onsets = detectOnsets(samples, STEM_RATE);
        if (onsets.length === 0) return applied;
        const lines = [...applied.lyrics.lines];
        let changed = 0;
        for (const target of scoped) {
            const line = lines.at(target.index);
            if (!line || line.words.length === 0) continue;
            const refined = refineWordStarts(line.words, onsets, line.startTime, line.endTime);
            if (refined.moved === 0) continue;
            lines[target.index] = { ...line, words: refined.words };
            changed += 1;
        }
        if (changed === 0) return applied;
        return { ...applied, lyrics: { ...applied.lyrics, lines } };
    } catch {
        return applied;
    }
};

/**
 * Runs the whole pipeline for one local song. Writes nothing: the `.fia` text comes back in the
 * result, and `saveWordTimingLyrics` is what puts it into the library. Callers localize `failure`.
 */
export const generateWordTimingLyrics = async (
    song: SongResult,
    options: WordTimingOptions = {},
): Promise<WordTimingResult> => {
    const onProgress = options.onProgress ?? (() => {});
    if (!isLocalPlaybackSong(song)) return { ok: false, failure: 'not-local' };
    const songId = song.localRef.songId;
    const lyrics = await lyricsFor(songId);
    if (!lyrics || lyrics.lines.length === 0) return { ok: false, failure: 'no-lyrics' };
    // An instrumental track often ships a one-line placeholder as its lyrics («纯音乐，请欣赏»).
    // There is nothing to align, and "different model" would not help.
    if (looksInstrumentalLyrics(lyrics.lines.map(line => line.fullText))) {
        return { ok: false, failure: 'instrumental-lyrics' };
    }
    // The sheet also decides which model can read it, and which of its lines are translations rather
    // than lyrics: a Chinese sheet with English translations used to send every Chinese line to a
    // model asked for the English ones, and a Russian sheet used to be handed to the Chinese model.
    const hint = `${song.name} ${song.artists.map(artist => artist.name).join(' ')}`;
    // 用户点名的演唱语言优先：中文翻唱 + 英文原词的表格靠字面投票会判反，这一层覆盖是唯一解。
    const languageOverride = options.languageOverride ?? getSingingLanguage(songId);
    const plan = planLyricAlignment(lyrics.lines, hint, languageOverride);
    // Every line that is actually sung is a candidate - not only the ones that already carry times.
    // Lyrics that arrived as plain text (a search, an import, a dictation) have no window at all, and
    // filtering them out here is what used to end as "no lines to align" or, worse, as zero-width
    // windows the aligner refuses for every line. Credits and notes are dropped the other way: they
    // are not sung, so aligning them only buries real lines under failed ones.
    const targets = lyrics.lines
        .map((line, index) => ({ index, line }))
        .filter(target => isSingableLine(target.line.fullText) && !plan.translations.has(target.index));
    if (targets.length === 0) return { ok: false, failure: 'no-lines' };
    // The listener marked where the singing starts; everything above that line is not this run's job.
    const anchorText = options.anchorText?.trim();
    const anchorAt = anchorText ? targets.findIndex(target => target.line.fullText.trim() === anchorText) : -1;
    const scoped = anchorAt > 0 ? targets.slice(anchorAt) : targets;
    const lines = scoped.map(({ line }) => ({
        text: line.fullText,
        start: line.endTime > line.startTime ? line.startTime : 0,
        end: line.endTime > line.startTime ? line.endTime : line.startTime,
    }));
    const language = plan.language;
    // 没有对齐模型的语言（俄语、假名、谚文……）：不拿 en/zh 模型硬对，直接在行窗内按字数均分。
    // 前提是行有时间——那是歌词或听写给出的事实；行内分布是估的，所以用 fallback 让 UI 说明。
    if (plan.unsupported) {
        const divided = divideTimedLinesByLength(lyrics, plan.translations);
        if (!divided) return { ok: false, failure: 'unsupported-language', detail: plan.unsupported };
        options.onProgress?.({ phase: 'writing' });
        const document = buildFoliaLyricDocument(divided.lyrics, {
            song: {
                title: song.name,
                artist: song.artists.map(artist => artist.name).join(' / '),
                album: song.album.name,
                durationMs: song.durationMs,
            },
            source: 'local',
        });
        return {
            ok: true,
            fia: serializeFoliaLyricDocument(document),
            language,
            alignedLines: divided.dividedLines,
            totalLines: divided.totalLines,
            lineDrift: { lines: 0, worstSeconds: 0 },
            lineStartDrift: { lines: 0, worstSeconds: 0 },
            trimmed: { lines: 0, worstSeconds: 0 },
            unsung: { lines: 0 },
            fallback: 'line-window',
            sheetOffset: null,
        };
    }
    // A lyric without times asks the transcript where its words are; window and word times both come
    // out of that measurement, so the `.fia` it writes is timed even though the input was not.
    const untimed = lines.filter(line => !(line.end > line.start)).length;
    const needsWindows = untimed > 0;

    // 首次「量窗口」与覆盖率不足时的重测都走同一个闭包，所以窗口选项只在这里决定一次。
    const windowOptions: WindowOptions = options.transcript === 'fine'
        ? { chunkSeconds: FINE_TRANSCRIPT_CHUNK_SECONDS }
        : {};
    // 行内分布也只决定一次：偏好可关，批量处理不传该选项就继承同一个默认。
    const distribution = options.distribution ?? readWordDistribution();

    const controller = new AbortController();
    cancelActive = () => controller.abort();
    // 分离人声本来就要跑（对齐器吃 16 kHz 单声道），这里只是把 44.1 kHz 的原始人声留下来，
    // 给行尾收尾算能量包络；`refineOnsets` 实验臂也用同一份样本，没有额外成本。
    let vocalSamples: Float32Array | null = null;
    // 样本只在对齐器的回调里赋值，TS 看不见那次赋值，直接读会被收窄成恒 null；经函数读一次。
    const currentVocalSamples = () => vocalSamples;
    try {
        const attempt = (fromTranscript: boolean, windowLines: ReadonlyArray<{ text: string; start: number; end: number }> = lines) => runLineAlignment(song, windowLines, language, {
            signal: controller.signal,
            onVocals: samples => { vocalSamples = samples; },
            onProgress: progress => {
                if (progress.phase === 'vocals') {
                    onProgress({ phase: 'separating', done: progress.done, count: progress.count });
                } else {
                    onProgress({ phase: 'aligning' });
                }
            },
            deriveWindows: fromTranscript
                ? samples => asrWindowsFor(
                    windowLines.map(line => line.text),
                    samples,
                    song.durationMs / 1000,
                    windowOptions,
                ).then(windows => (windows ? asrLineRequests(windows) : null))
                : undefined,
        });
        let aligned = await attempt(needsWindows);
        if (!aligned.ok) return { ok: false, failure: aligned.failure, detail: aligned.detail };
        // 收尾比对齐早：对齐器给的是词起点，行窗只决定「词在行里怎么排」，右端收紧之后
        // 行内不会再被塞进一段没人唱的空白。
        const samples = currentVocalSamples();
        const envelope = samples ? buildVocalEnvelope(samples, STEM_RATE) : null;
        // 整首偏移：歌词表整体早/晚于音频（抓轨对不齐、歌词来自另一版母带、LRC 整体偏）。
        // 只在窗口来自歌词本身时才校——听写窗口本来就是量出来的，不需要再挪一遍。
        // 判据在 `estimateSheetOffset` 里：行数够、中位偏差 ≥0.25 s、IQR ≤0.6 s 才认「整首平移」。
        let sheetOffset: SheetOffset | null = null;
        let timedTargets = scoped;
        if (envelope && !needsWindows) {
            const estimate = estimateSheetOffset(scoped.map(({ line }) => line), envelope);
            if (estimate) {
                const retried = await attempt(false, shiftLineWindows(lines, estimate.seconds));
                if (retried.ok && retried.answers.length > 0) {
                    aligned = retried;
                    sheetOffset = estimate;
                    // 对齐器吃的是挪过的窗口，写回的行时间也得挪到同一个坐标上，否则词会落在行外。
                    timedTargets = scoped.map(({ index, line }) => ({
                        index,
                        line: {
                            ...line,
                            startTime: Math.max(0, line.startTime + estimate.seconds),
                            endTime: Math.max(0, line.endTime + estimate.seconds),
                        },
                    }));
                }
            }
        }
        // 前奏/间奏/尾奏里本来就唱不到的行不是失败：整行落在人声区间外就摘出对齐目标，
        // 也不算进覆盖率分母（否则一首前奏 30 s 的歌会被自己的前奏判失败）。
        const singingSpanRange = envelope ? singingSpan(envelope) : null;
        const SINGING_EDGE_TOLERANCE = 0.5;
        const singing = singingSpanRange === null ? timedTargets : timedTargets.filter(({ line }) => !(
            line.endTime <= singingSpanRange.start + SINGING_EDGE_TOLERANCE
            || line.startTime >= singingSpanRange.end - SINGING_EDGE_TOLERANCE
        ));
        const sungTargets = singing.length > 0 ? singing : timedTargets;
        const unsungLines = timedTargets.length - sungTargets.length;
        // answers 是按「送出去的行」顺序排的；摘掉区间外的行之后要把答案按行号重新对上。
        const positionOf = new Map(timedTargets.map((target, position) => [target.index, position]));
        const pickAnswers = (answers: ReadonlyArray<unknown>) => sungTargets.map(
            target => answers[positionOf.get(target.index) ?? -1] as never,
        );
        const endOverrides = envelope ? buildLineEndOverrides(sungTargets, envelope) : null;
        // 证据只用于 UI 提示：行首离人声起音多远、行尾被收掉多少。不改时间、不落库。
        const evidence = envelope ? buildTimingEvidence(sungTargets, envelope) : null;
        if (evidence) writeTimingEvidence(songId, evidence);
        let applied = applyAnswersToLines(lyrics, sungTargets, pickAnswers(aligned.answers), endOverrides);
        if (
            applied.alignedLines / Math.max(1, applied.totalLines) < MIN_SONG_COVERAGE
            && aligned.windowsFrom === 'caller'
        ) {
            // The windows came from the sheet's own times. When the whole sheet is shifted (a rip with
            // an offset, a synced translation), every window is wrong together and coverage says so.
            // Measuring the singing again costs one more separation pass and rescues the song.
            const retried = await attempt(true);
            if (retried.ok) {
                const again = applyAnswersToLines(lyrics, sungTargets, pickAnswers(retried.answers), endOverrides);
                if (again.alignedLines > applied.alignedLines) {
                    aligned = retried;
                    applied = again;
                }
            }
        }
        if (applied.alignedLines / Math.max(1, applied.totalLines) < MIN_SONG_COVERAGE) {
            return {
                ok: false,
                failure: 'coverage-low',
                detail: `${applied.alignedLines}/${applied.totalLines}`,
            };
        }
        const refineSamples = currentVocalSamples();
        if (options.refineOnsets && refineSamples) {
            applied = refineStartsOnVocalOnsets(applied, sungTargets, refineSamples);
        }
        // 行内分布：默认按字数在行窗内均摊，不再直接用对齐器的词起点。行窗与词序仍是量出来的，
        // 这一步只重排「词在行窗里的位置」；偏好关闭时保持对齐器自己的估算（aligned）。
        if (distribution === 'proportional') {
            applied = {
                ...applied,
                lyrics: {
                    ...applied.lyrics,
                    lines: applied.lyrics.lines.map(line => (
                        line.words.length > 1 ? redistributeWordsByLength(line) : line
                    )),
                },
            };
        } else if (distribution === 'blended') {
            applied = {
                ...applied,
                lyrics: {
                    ...applied.lyrics,
                    lines: applied.lyrics.lines.map(line => (
                        line.words.length > 1
                            ? redistributeWordsBlended(line, options.blendedRhythmWeight)
                            : line
                    )),
                },
            };
        }
        onProgress({ phase: 'writing' });
        const document = buildFoliaLyricDocument(applied.lyrics, {
            song: {
                key: aligned.key,
                title: song.name,
                artist: song.artists.map(artist => artist.name).join(' / '),
                album: song.album.name,
                durationMs: song.durationMs,
            },
            source: 'local',
        });
        return {
            ok: true,
            fia: serializeFoliaLyricDocument(document),
            language,
            alignedLines: applied.alignedLines,
            totalLines: applied.totalLines,
            lineDrift: applied.lineDrift,
            lineStartDrift: evidenceSummary(Object.values(evidence?.startDriftMs ?? {})),
            trimmed: evidenceSummary(Object.values(evidence?.trimmedMs ?? {})),
            unsung: { lines: unsungLines },
            fallback: null,
            sheetOffset,
        };
    } finally {
        cancelActive = null;
    }
};

/** The file name the generated document would have if it were exported: the panel hands it to the player. */
export const wordTimingFileName = generatedLyricsFileName;

/** Stores the generated `.fia` text on the song's library record (localLyricsContent). */
export const saveWordTimingLyrics = saveGeneratedLyrics;
