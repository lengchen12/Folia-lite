import type { SongResult } from '../../types';
import { isLocalPlaybackSong } from '../../utils/appPlaybackGuards';
import {
    MIN_SONG_COVERAGE,
    alignLanguageFor,
    type AlignLanguage,
    type AlignLineResult,
    type AlignRequestLine,
} from '../../utils/lyrics/wordTiming';
import { splitLyricGraphemes } from '../../utils/lyrics/graphemeTiming';
import { canRunDrumStem } from '../analysis/drumHits';
import { alignLyricLines, lyricsAlignModels } from '../analysis/lyricsAlign';
import { claimStemTrack, releaseTrackStems } from '../analysis/trackStemRun';
import { VOCAL_TRACK_STEM_TASK } from '../analysis/vocalTrackStem';
import { getPlaybackAnalysisTarget } from '../playbackRecovery/representationRegistry';
import { resampleToModelRate, separateVocalSamples } from './vocalSamples';
import { asrLineRequests, asrWindowsFor, ASR_WINDOW_PAD } from './asrLineWindows';

// src/services/lyrics/textTimingRun.ts
// 「任意文本 → 行级时间轴」：文本不一定是这首歌现有的歌词（LLM 搜回来的、用户导入的纯文本、
// 粘贴进来的都算），所以只有音频一侧是已知的：人声整轨（htdemucs vocals）→ 16 kHz 单声道 →
// 分析进程里的强制对齐器（electron/analysis/align.cjs）。
//
// 这条流水线和 wordTimingRun 的逐字路径是同一段（人声分离 / 重采样 / 对齐 / 读音语言 / 失败码），
// 区别只在两头：输入是纯文本、输出是行级时间。因此底层引擎 `runLineAlignment` 放在这里，
// 两个入口都只做自己那头的转换——逐字入口还要拿回对齐器的原始词级结果，行级入口把它压成行。
//
// 纯文本没有窗口给对齐器（align.cjs 每行都要 start/end），所以窗口由 `estimateLineWindows`
// 按口播长度从歌曲时长里估。这是本文件唯一「猜」的地方，也是 `coverage` 存在的理由：估偏的行
// 对齐器会拒绝，覆盖率把这件事如实报给调用方，低于 MIN_SONG_COVERAGE 就不写库。

export type TextTimingProgress = {
    phase: 'vocals' | 'align';
    /** 0..1 within the phase; alignment has no finer progress, so its value jumps from 0 to 1. */
    value: number;
};

export type TextTimingFailure =
    | 'not-local'
    | 'no-lines'
    | 'model-missing'
    | 'vocals-unavailable'
    | 'vocals-failed'
    | 'cancelled'
    | 'align-declined'
    | 'coverage-low';

export interface TextTimingLine {
    text: string;
    startMs: number;
    endMs: number;
}

export type TextTimingResult =
    | {
        ok: true;
        lines: TextTimingLine[];
        coverage: number;
        /** The first aligned line's position in the caller's own list (0 without an anchor). */
        firstLine: number;
    }
    | { ok: false; failure: TextTimingFailure };

export interface TextTimingOptions {
    onProgress?: (progress: TextTimingProgress) => void;
    signal?: AbortSignal;
    /**
     * The line the singing starts on, as a position among the non-blank lines (blank lines are dropped
     * before aligning, so they do not count). Everything before it is left alone: those lines are not
     * sung, or not the listener's problem, and aligning them anyway is what used to pull the whole
     * timeline into the intro. The returned `lines` cover only this suffix and `firstLine` tells the
     * caller where it begins.
     */
    anchorLineIndex?: number;
}

/** The engine's progress keeps the stem segment counters wordTimingRun's UI already shows. */
export interface LineAlignmentProgress {
    phase: 'vocals' | 'align';
    /** 0..1 within the phase. */
    value: number;
    /** vocals: finished stem segments (absent on 'align'). */
    done?: number;
    count?: number;
}

export interface LineAlignmentOptions {
    onProgress?: (progress: LineAlignmentProgress) => void;
    signal?: AbortSignal;
    /**
     * Better windows than the caller's own, derived once the vocals are decoded. Used when the text
     * has no times at all: the transcript's timestamps say where the speech really is, so the
     * aligner is not asked to search a guess (asrLineWindows.ts).
     */
    deriveWindows?: (samples: Float32Array) => Promise<AlignRequestLine[] | null>;
    /**
     * The isolated vocal stem at its native rate (44.1 kHz), before it is downsampled to 16 kHz.
     * wordTimingRun's onset experiment needs the full-rate stem; handing it out here means that arm
     * does not pay for a second separation pass over the same song.
     */
    onVocals?: (samples: Float32Array) => void;
}

export type LineAlignmentFailure = Exclude<TextTimingFailure, 'coverage-low'>;

export type LineAlignmentResult =
    | {
        ok: true;
        language: AlignLanguage;
        key: string;
        answers: AlignLineResult[];
        /** The windows actually used, so a caller can keep them when the aligner places too little. */
        requests: AlignRequestLine[];
        windowsFrom: 'caller' | 'asr';
    }
    | { ok: false; failure: LineAlignmentFailure; detail?: string };

/**
 * The shared pipeline: vocals stem → 16 kHz mono → aligner answers for `requests`, in request order.
 * Exported because the line-level wrapper below throws the word tokens away, and wordTimingRun needs
 * them; `requests` also stays a parameter because that entry already has real line windows and must
 * not trade them for estimated ones. Writes nothing and never touches the library.
 */
export const runLineAlignment = async (
    song: SongResult,
    requestsIn: ReadonlyArray<AlignRequestLine>,
    language: AlignLanguage,
    options: LineAlignmentOptions = {},
): Promise<LineAlignmentResult> => {
    const { signal } = options;
    if (signal?.aborted) return { ok: false, failure: 'cancelled' };
    if (!isLocalPlaybackSong(song)) return { ok: false, failure: 'not-local' };
    if (requestsIn.length === 0) return { ok: false, failure: 'no-lines' };
    const models = await lyricsAlignModels();
    const present = language === 'zh' ? models.align_zh : models.align_en;
    if (!present) return { ok: false, failure: 'model-missing', detail: language };
    if (!canRunDrumStem()) return { ok: false, failure: 'vocals-unavailable' };

    const { key, representation } = getPlaybackAnalysisTarget(song);
    // Dropping the claimant is how the stem run learns to stop; the aligner itself has no cancel.
    const stop = (): void => claimStemTrack('lyricsAlign', null);
    signal?.addEventListener('abort', stop);
    claimStemTrack('lyricsAlign', key);
    try {
        const vocals = await separateVocalSamples(song, key, representation, 'lyricsAlign', (done, count) => {
            options.onProgress?.({ phase: 'vocals', value: count > 0 ? done / count : 0, done, count });
        });
        if (signal?.aborted) return { ok: false, failure: 'cancelled' };
        if (!vocals) return { ok: false, failure: 'vocals-failed' };
        options.onVocals?.(vocals);
        options.onProgress?.({ phase: 'align', value: 0 });
        const samples = await resampleToModelRate(vocals);
        let requests: ReadonlyArray<AlignRequestLine> = [...requestsIn];
        let windowsFrom: 'caller' | 'asr' = 'caller';
        if (options.deriveWindows) {
            const derived = await options.deriveWindows(samples);
            if (derived && derived.length > 0) {
                requests = derived;
                windowsFrom = 'asr';
            }
        }
        const answer = await alignLyricLines(language, samples, [...requests]);
        if ('declined' in answer) return { ok: false, failure: 'align-declined', detail: answer.declined };
        return { ok: true, language, key, answers: answer.aligned, requests: [...requests], windowsFrom };
    } finally {
        signal?.removeEventListener('abort', stop);
        claimStemTrack('lyricsAlign', null);
        releaseTrackStems(key, VOCAL_TRACK_STEM_TASK);
    }
};

// Same weighting as estimatedLineTiming: CJK runs count per grapheme, other text per word.
const CJK_TOKEN = /[\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/;
const CJK_PUNCTUATION = /[，。！？、：；"'）]/;
const LINE_WEIGHT_FLOOR = 0.5;

const lineWeight = (text: string): number => {
    let weight = 0;
    for (const token of text.split(/\s+/)) {
        if (!token) continue;
        if (CJK_TOKEN.test(token)) {
            for (const grapheme of splitLyricGraphemes(token)) {
                if (!CJK_PUNCTUATION.test(grapheme)) weight += 1;
            }
        } else {
            weight += 1 + token.length * 0.15;
        }
    }
    return Math.max(weight, LINE_WEIGHT_FLOOR);
};

/**
 * Windows for text that has no timeline yet: the song's duration split by reading weight.
 * Deliberately the dumbest estimate: anything better (intro detection, a first alignment pass) would
 * need evidence we do not have before the vocals run, and the aligner clamps words to their window,
 * so a line whose estimate is far off fails and shows up in `coverage` instead of being invented.
 * Known limits: a long intro shifts the early windows late, a long outro shifts the late ones early.
 * The listener's marked start line is not used here - the estimate covers [0, duration] for the lines
 * from that line on, and the transcript's own timestamps (deriveWindows) are what really place them.
 */
const estimateLineWindows = (
    texts: ReadonlyArray<string>,
    durationMs: number,
): AlignRequestLine[] => {
    const weights = texts.map(lineWeight);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    // Unknown duration: a nominal second per line still gives the aligner a valid window; a
    // non-positive window would be refused outright, and coverage tells the caller it was a guess.
    const duration = durationMs > 0 ? durationMs / 1000 : texts.length;
    let cursor = 0;
    return texts.map((text, index) => {
        const end = index === texts.length - 1
            ? duration
            : cursor + (duration * weights[index]) / total;
        const window = { text, start: cursor, end: Math.max(end, cursor) };
        cursor = window.end;
        return window;
    });
};

interface LineSpan {
    start: number;
    end: number;
}

const spanFromAnswer = (answer: AlignLineResult | undefined): LineSpan | null => {
    if (!answer || answer.reason) return null;
    const first = answer.words.at(0);
    const last = answer.words.at(-1);
    // The aligner's per-line coverage measures how far the last word reached inside a window we
    // guessed, so it says nothing about this line; a placed line is judged by its word times alone.
    // The song-level coverage below is what tells the caller whether to trust the run.
    if (!first || !last || !(last.end > first.start)) return null;
    return { start: first.start, end: last.end };
};

/** Keeps placed lines in input order and non-overlapping (window padding can make neighbours touch). */
const clampToPrevious = (spans: ReadonlyArray<LineSpan | null>): Array<LineSpan | null> => {
    let previousEnd = 0;
    return spans.map(span => {
        if (!span) return null;
        const start = Math.max(span.start, previousEnd);
        // Collapsed to nothing means this line never really got placed; let the gap filler own it.
        if (!(span.end > start)) return null;
        previousEnd = span.end;
        return { start, end: span.end };
    });
};

/**
 * Fills unaligned runs from the gap between their placed neighbours. A timeline with holes or with
 * lines out of order is not playable, and the alternative (claiming the estimate is the answer) would
 * hide the guess; splitting the gap keeps every input line ordered while `coverage` still reports how
 * many lines the aligner really placed.
 */
const fillGaps = (
    texts: ReadonlyArray<string>,
    spans: ReadonlyArray<LineSpan | null>,
    duration: number,
): LineSpan[] => {
    const result: LineSpan[] = spans.map(span => span ?? { start: 0, end: 0 });
    let index = 0;
    while (index < spans.length) {
        if (spans[index]) {
            index += 1;
            continue;
        }
        let runEndIndex = index;
        while (runEndIndex < spans.length && !spans[runEndIndex]) runEndIndex += 1;
        const runStart = index > 0 ? result[index - 1].end : 0;
        const runEnd = runEndIndex < spans.length ? Math.max(spans[runEndIndex]?.start ?? runStart, runStart) : Math.max(duration, runStart);
        const weights = texts.slice(index, runEndIndex).map(lineWeight);
        const total = weights.reduce((sum, weight) => sum + weight, 0);
        const span = Math.max(runEnd - runStart, 0);
        let cursor = runStart;
        weights.forEach((weight, offset) => {
            const isLast = offset === weights.length - 1;
            const end = isLast ? runEnd : cursor + (span * weight) / total;
            result[index + offset] = { start: cursor, end: Math.max(end, cursor) };
            cursor = result[index + offset].end;
        });
        index = runEndIndex;
    }
    return result;
};

const toTimingLines = (texts: ReadonlyArray<string>, spans: ReadonlyArray<LineSpan>): TextTimingLine[] =>
    texts.map((text, index) => {
        const span = spans[index];
        const startMs = Math.round(span.start * 1000);
        return { text, startMs, endMs: Math.max(Math.round(span.end * 1000), startMs) };
    });

/**
 * Gives arbitrary text a line-level timeline from the song's audio. Used by the lyrics workspace when
 * the text is confirmed and the user starts assigning timings; never writes to the library, the caller
 * decides what to keep. Blank lines are separators in pasted text, so they are dropped and do not
 * count towards `coverage`; `lines` pairs with the non-blank input text in order.
 *
 * `anchorLineIndex` chooses the first line to align. The lines above it keep whatever they had: they
 * are the ones the listener said are not where the singing starts (an intro, a spoken sample, a line
 * from another verse), and asking the aligner to place them is what drags the rest of the sheet.
 */
export const alignTextToAudio = async (
    song: SongResult,
    lines: ReadonlyArray<string>,
    options: TextTimingOptions = {},
): Promise<TextTimingResult> => {
    const onProgress = options.onProgress ?? (() => {});
    if (!isLocalPlaybackSong(song)) return { ok: false, failure: 'not-local' };
    const texts = lines.map(line => line.trim()).filter(text => text.length > 0);
    if (texts.length === 0) return { ok: false, failure: 'no-lines' };

    const firstLine = Math.min(Math.max(Math.floor(options.anchorLineIndex ?? 0), 0), texts.length - 1);
    const target = texts.slice(firstLine);
    const language = alignLanguageFor(target.map(text => ({ fullText: text })), song.name);
    const requests = estimateLineWindows(target, song.durationMs);
    onProgress({ phase: 'vocals', value: 0 });
    const aligned = await runLineAlignment(song, requests, language, {
        signal: options.signal,
        onProgress: progress => onProgress({ phase: progress.phase, value: progress.value }),
        // The estimate above is the last resort: the transcript's own timestamps are measured from
        // this song's vocals, so the aligner gets a window that really contains the line.
        deriveWindows: samples => asrWindowsFor(target, samples, song.durationMs / 1000).then(
            windows => (windows ? asrLineRequests(windows) : null),
        ),
    });
    // An abort during the aligner only becomes visible here; the answers did arrive, but the caller
    // asked to stop, so reporting them as success would resurrect work the user cancelled.
    if (options.signal?.aborted) return { ok: false, failure: 'cancelled' };
    if (!aligned.ok) return { ok: false, failure: aligned.failure };
    onProgress({ phase: 'align', value: 1 });

    const duration = song.durationMs > 0 ? song.durationMs / 1000 : target.length;
    const spans = clampToPrevious(aligned.answers.map(spanFromAnswer));
    const placed = spans.filter(span => span !== null).length;
    const coverage = placed / target.length;
    if (coverage < MIN_SONG_COVERAGE) {
        // The aligner refused too many lines, but if the windows came from the transcript they are
        // already this song's real speech times. Refusing the whole run would throw away measured
        // timings for the sake of a strictness that only made sense against guessed windows.
        if (aligned.windowsFrom === 'asr') {
            // Drop the padding the aligner needed: the transcript's own times are the line's times.
            let previousEnd = 0;
            const measured = aligned.requests.map(request => {
                const start = Math.max(previousEnd, Math.max(0, request.start - ASR_WINDOW_PAD));
                const end = Math.max(start, Math.max(0, request.end - ASR_WINDOW_PAD));
                previousEnd = end;
                return {
                    text: request.text,
                    startMs: Math.round(start * 1000),
                    endMs: Math.round(end * 1000),
                };
            });
            return { ok: true, lines: measured, coverage, firstLine };
        }
        return { ok: false, failure: 'coverage-low' };
    }
    return { ok: true, lines: toTimingLines(target, fillGaps(target, spans, duration)), coverage, firstLine };
};
