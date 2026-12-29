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
    type AlignLineResult,
} from '../../utils/lyrics/wordTiming';
import { runLineAlignment, type LineAlignmentResult } from './textTimingRun';
import { STEM_RATE } from './vocalSamples';
import { detectOnsets, refineWordStarts } from '../../utils/lyrics/wordOnsets';
import {
    buildVocalEnvelope,
    estimateSheetOffset,
    singingSpan,
    type SheetOffset,
    type VocalEnvelope,
} from '../../utils/lyrics/vocalActivity';
import {
    correctLineWindow,
    fitCorrectedLines,
    trimRejectedLineEnd,
    type LineCorrectionCandidate,
} from '../../utils/lyrics/lineBoundaryCorrection';
import { writeTimingEvidence, type LineTimingEvidence } from './timingEvidence';
import { readWordDistribution } from './wordDistributionPreference';
import { getSingingLanguage } from './singingLanguage';

// src/services/lyrics/wordTimingRun.ts
// 逐字歌词的整条流水线：这首歌的人声整轨（htdemucs vocals）→ 16 kHz 单声道 → 按行喂给
// 分析进程里的强制对齐器（electron/analysis/align.cjs）→ 把每行的字/词时间写回 LyricData →
// 序列化成 Folia 自有格式 `.fia` 的文本。
//
// 人声/重采样/对齐这一段和「任意文本配行级时间轴」（textTimingRun 的 alignTextToAudio）共用
// runLineAlignment；本文件保留的只是逐字这一头：以歌词已有的行级 start/end 为搜索窗口，让对齐器
// 给出词级时间，再用行窗和人声包络校正行首尾；没有行级时间的纯文本不做猜测，直接返回失败。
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
    | 'lines-untimed'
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
        /** Existing line timings the accepted measurement changed by more than a second. */
        lineDrift: { lines: number; worstSeconds: number };
        /** 校正后行首移动 ≥0.2 s 的行数。 */
        lineStartDrift: { lines: number; worstSeconds: number };
        /** 校正后行尾被收掉 ≥0.15 s 的行数。 */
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
    /** Benchmark/test hook: use this lyric sheet instead of reading the song's library lyrics. */
    lyrics?: LyricData;
    onProgress?: (progress: WordTimingProgress) => void;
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
type TimingTarget = {
    index: number;
    line: LyricData['lines'][number];
};

const applyAnswersToLines = (
    lyrics: LyricData,
    targets: ReadonlyArray<TimingTarget>,
    answers: ReadonlyArray<{ words?: ReadonlyArray<{ text: string; start: number; end: number }>; coverage?: number; reason?: string } | undefined>,
    originalStarts?: ReadonlyMap<number, number>,
) : { lyrics: LyricData; alignedLines: number; totalLines: number; lineDrift: { lines: number; worstSeconds: number } } => {
    const lines = [...lyrics.lines];
    let alignedLines = 0;
    // 「已有的行级时间」和「量出来的首字时间」可能不是同一件事：前者来自用户的 LRC/导入，
    // 后者来自对齐器。这里只记账；后面 lineBoundaryCorrection 会在有限范围内校正行首尾，
    // 偏差大的行由 UI 提醒用户复核。阈值取 1 秒：一秒以内的偏差在听感上还是「同一句」。
    const DRIFT_SECONDS = 1;
    let driftLines = 0;
    let worstDrift = 0;
    targets.forEach((target, position) => {
        const words = wordsFromAlignedLine(target.line.fullText, answers[position] as never);
        if (!words || words.length === 0) return;
        const endTime = target.line.endTime;
        const timed = endTime > target.line.startTime;
        if (timed) {
            const driftFrom = originalStarts?.get(target.index) ?? target.line.startTime;
            const drift = Math.abs(words[0].startTime - driftFrom);
            if (drift > DRIFT_SECONDS) {
                driftLines += 1;
                worstDrift = Math.max(worstDrift, drift);
            }
        }
        const lineStart = timed ? target.line.startTime : words[0].startTime;
        const lineEnd = timed ? endTime : words[words.length - 1].endTime;
        lines[target.index] = {
            ...target.line,
            startTime: lineStart,
            endTime: lineEnd,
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
        const endTime = line.endTime;
        const timed = endTime > line.startTime;
        // 下一行（有行时间的）的起点是这一行词的上限；没有就交给对齐器自己的跨度。
        const nextTimedStart = targets
            .slice(position + 1)
            .map(item => lines.at(item.index))
            .find(item => item && item.endTime > item.startTime)?.startTime ?? Number.POSITIVE_INFINITY;
        const low = Math.max(timed ? line.startTime : 0, cursor > 0 ? cursor + LINE_GAP_SECONDS : 0);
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
            endTime: timed ? Math.max(endTime, cursor) : cursor,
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
 * Evidence for the timeline markers: only accepted corrections that actually moved a boundary
 * enough to be audible are recorded. Keys use the corrected start so the markers line up with the
 * saved draft.
 */
const buildCorrectionEvidence = (
    targets: ReadonlyArray<TimingTarget>,
    fitted: ReadonlyArray<{ start: number; end: number } | null>,
): LineTimingEvidence => {
    const startDriftMs: Record<number, number> = {};
    const trimmedMs: Record<number, number> = {};
    targets.forEach((target, position) => {
        const corrected = fitted[position];
        if (!corrected) return;
        const key = Math.round(corrected.start * 1000);
        const startDelta = Math.round((corrected.start - target.line.startTime) * 1000);
        if (Math.abs(startDelta) >= 200) startDriftMs[key] = startDelta;
        const endDelta = Math.round((target.line.endTime - corrected.end) * 1000);
        if (endDelta >= 150) trimmedMs[key] = endDelta;
    });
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
    const lyrics = options.lyrics ?? await lyricsFor(songId);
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
    const targets = lyrics.lines
        .map((line, index) => ({ index, line }))
        .filter(target => isSingableLine(target.line.fullText) && !plan.translations.has(target.index));
    if (targets.length === 0) return { ok: false, failure: 'no-lines' };
    // The aligner only corrects the boundaries of lines that already have times. Plain text with no
    // timestamps is a different task (and would need listening/transcribing, which this path must
    // not do): fail cleanly and leave the lyrics untouched.
    const timedScoped = targets.filter(({ line }) => (
        Number.isFinite(line.startTime)
        && Number.isFinite(line.endTime)
        && line.endTime > line.startTime
    ));
    if (timedScoped.length === 0) return { ok: false, failure: 'lines-untimed' };
    const lines = timedScoped.map(({ line }) => ({
        text: line.fullText,
        start: line.startTime,
        end: line.endTime,
    }));
    const language = plan.language;
    // 没有对齐模型的语言（俄语、假名、谚文……）：不拿 en/zh 模型硬对，直接在行窗内按字数均分。
    // 前提是行有时间——那是歌词给出的事实；行内分布是估的，所以用 fallback 让 UI 说明。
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
    // 行内分布也只决定一次：偏好可关，批量处理不传该选项就继承同一个默认。
    const distribution = options.distribution ?? readWordDistribution();

    const controller = new AbortController();
    cancelActive = () => controller.abort();
    // 分离人声本来就要跑（对齐器吃 16 kHz 单声道），这里只是把 44.1 kHz 的原始人声留下来，
    // 给行边界校正/行尾收尾算能量包络；`refineOnsets` 实验臂也用同一份样本，没有额外成本。
    let vocalSamples: Float32Array | null = null;
    // 样本只在对齐器的回调里赋值，TS 看不见那次赋值，直接读会被收窄成恒 null；经函数读一次。
    const currentVocalSamples = () => vocalSamples;
    try {
        const attempt = (windowLines: ReadonlyArray<{ text: string; start: number; end: number }> = lines) => (
            runLineAlignment(song, windowLines, language, {
                signal: controller.signal,
                onVocals: samples => { vocalSamples = samples; },
                onProgress: progress => {
                    if (progress.phase === 'vocals') {
                        onProgress({ phase: 'separating', done: progress.done, count: progress.count });
                    } else {
                        onProgress({ phase: 'aligning' });
                    }
                },
            })
        );
        let aligned = await attempt(lines);
        if (!aligned.ok) return { ok: false, failure: aligned.failure, detail: aligned.detail };
        const samples = currentVocalSamples();
        const envelope = samples ? buildVocalEnvelope(samples, STEM_RATE) : null;
        // 整首偏移：歌词表整体早/晚于音频（抓轨对不齐、歌词来自另一版母带、LRC 整体偏）。
        // 判据在 `estimateSheetOffset` 里：行数够、中位偏差 ≥0.25 s、IQR ≤0.6 s 才认「整首平移」。
        // 这一步只用行时间和人声包络，不看/不生成任何歌词文本。
        let sheetOffset: SheetOffset | null = null;
        let baseTargets: ReadonlyArray<TimingTarget> = timedScoped;
        if (envelope) {
            const estimate = estimateSheetOffset(timedScoped.map(({ line }) => line), envelope);
            if (estimate) {
                const retried = await attempt(shiftLineWindows(lines, estimate.seconds));
                if (retried.ok && retried.answers.length > 0) {
                    aligned = retried;
                    sheetOffset = estimate;
                    // 对齐器吃的是挪过的窗口，写回的行时间也得挪到同一个坐标上，否则词会落在行外。
                    baseTargets = timedScoped.map(({ index, line }) => ({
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
        const singing = singingSpanRange === null ? baseTargets : baseTargets.filter(({ line }) => !(
            line.endTime <= singingSpanRange.start + SINGING_EDGE_TOLERANCE
            || line.startTime >= singingSpanRange.end - SINGING_EDGE_TOLERANCE
        ));
        const sungTargets = singing.length > 0 ? singing : baseTargets;
        const unsungLines = baseTargets.length - sungTargets.length;
        const positionOf = new Map(baseTargets.map((target, position) => [target.index, position]));
        const answers = sungTargets.map(target => aligned.answers[positionOf.get(target.index) ?? -1] as never);

        // Aligner gives first/last word; snap those to the line's own search window and vocal
        // envelope. Rejected / low-confidence lines keep their original timestamp with no words.
        const candidates: LineCorrectionCandidate[] = sungTargets.map((target, position) => {
            const words = wordsFromAlignedLine(target.line.fullText, answers[position] as never);
            return {
                start: target.line.startTime,
                end: target.line.endTime,
                corrected: words && words.length > 0
                    ? correctLineWindow({
                        start: target.line.startTime,
                        end: target.line.endTime,
                    }, words, envelope)
                    : null,
            };
        });
        const fitted = fitCorrectedLines(candidates);
        const finalTargets: TimingTarget[] = sungTargets.map((target, position) => {
            const corrected = fitted[position];
            return corrected
                ? {
                    index: target.index,
                    line: {
                        ...target.line,
                        startTime: corrected.start,
                        endTime: corrected.end,
                    },
                }
                : target;
        });
        // 对齐器没有把握的行仍保留原行首、不造假词，但人声包络若能明确削掉一截多余行尾，
        // 只收尾不重写其它内容；这能把 LRC 常见的“行尾拉到下一行前”收回来。
        const fallbackEnds = new Map<number, number>();
        for (let position = 0; position < sungTargets.length; position += 1) {
            if (fitted[position]) continue;
            const target = sungTargets[position];
            const nextStart = position + 1 < finalTargets.length
                ? finalTargets[position + 1].line.startTime
                : null;
            const end = trimRejectedLineEnd({
                start: target.line.startTime,
                end: target.line.endTime,
            }, envelope, nextStart);
            if (end === null) continue;
            fallbackEnds.set(target.index, end);
            finalTargets[position] = {
                ...target,
                line: { ...target.line, endTime: end },
            };
        }
        const effectiveAnswers: Array<AlignLineResult | undefined> = answers.map((answer, position) => (
            fitted[position] ? answer : undefined
        ));
        const originalStarts = new Map(lyrics.lines.map((line, index) => [index, line.startTime]));
        let applied = applyAnswersToLines(lyrics, finalTargets, effectiveAnswers, originalStarts);
        if (fallbackEnds.size > 0) {
            applied = {
                ...applied,
                lyrics: {
                    ...applied.lyrics,
                    lines: applied.lyrics.lines.map((line, index) => {
                        const end = fallbackEnds.get(index);
                        return end === undefined ? line : { ...line, endTime: end };
                    }),
                },
            };
        }
        if (applied.alignedLines / Math.max(1, applied.totalLines) < MIN_SONG_COVERAGE) {
            return {
                ok: false,
                failure: 'coverage-low',
                detail: `${applied.alignedLines}/${applied.totalLines}`,
            };
        }
        const evidence = buildCorrectionEvidence(sungTargets, fitted);
        for (const [index, end] of fallbackEnds) {
            const target = sungTargets.find(item => item.index === index);
            if (!target) continue;
            const endDelta = Math.round((target.line.endTime - end) * 1000);
            if (endDelta >= 150) {
                evidence.trimmedMs[Math.round(target.line.startTime * 1000)] = endDelta;
            }
        }
        writeTimingEvidence(songId, evidence);
        const refineSamples = currentVocalSamples();
        if (options.refineOnsets && refineSamples) {
            applied = refineStartsOnVocalOnsets(applied, finalTargets, refineSamples);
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
            lineStartDrift: evidenceSummary(Object.values(evidence.startDriftMs)),
            trimmed: evidenceSummary(Object.values(evidence.trimmedMs)),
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
