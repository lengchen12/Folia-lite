import type { AsrChunk } from '../../utils/lyrics/asrLyrics';
import { transcribeLyricAudio } from '../analysis/lyricsTranscribe';
import type { AlignRequestLine } from '../../utils/lyrics/wordTiming';
import { buildVocalEnvelope, VOCAL_ACTIVITY_LEVEL } from '../../utils/lyrics/vocalActivity';
import { MODEL_RATE } from './vocalSamples';

// src/services/lyrics/asrLineWindows.ts
// 「这段文本在这首歌里的哪一段」——用听写给的时间戳，而不是按歌曲时长均分。
//
// 为什么不能均分：歌曲有前奏、间奏、尾奏，副歌还会重复，按「总时长 ÷ 行数」推出来的窗口和真正的
// 行位置可以差十几秒；强制对齐器只认窗口里的声音，窗口偏了它就把整行判死，于是一整首歌都报
// 「覆盖率不够」。听写模型（SenseVoice / Qwen3-ASR）本来就会按语音段给出真实的起止时间，拿它当
// 锚点再让对齐器在窗口内精修，是把「猜」换成「量」的唯一办法。
//
// 这里只做文本与时间戳的配对：把每个转录块按字符摊开，拿到每个字符的近似时间，再按顺序把每行
// 歌词的字符喂进去（允许少量错字/漏字/多字），一行的窗口就是它第一个到最后一个字符的时间。
// 配不上的行由邻居的空隙按字数分掉，保证顺序与覆盖，不引入新的「全曲均分」。

/** One lyric line with the window the transcript says it lives in, in track seconds. */
export interface AsrLineWindow {
    text: string;
    start: number;
    end: number;
}

/** One character of the transcript, with the slice of time it was probably spoken in. */
interface TimedCharacter {
    char: string;
    start: number;
    end: number;
}

/** How many characters a line may lose before we call the match a failure. */
const MAX_MISS_RATIO = 0.5;
/** Smallest number of characters that must line up for a short line to count as matched. */
const MIN_MATCHED_CHARACTERS = 2;
/** Characters we are willing to skip ahead while looking for a line's first character. */
const MAX_SEEK = 48;
/** Windows are padded so the aligner can hear the first and last phoneme of the line. */
export const ASR_WINDOW_PAD = 0.45;
/** Seconds per unmatched opening line when nothing was matched at all: a sung character is ~0.3 s. */
const DEFAULT_SECONDS_PER_WEIGHT = 0.3;

/** Comparison form: letters and digits only, so punctuation and spacing never break a match. */
const comparisonText = (text: string): string =>
    text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Where voice actually happens inside a time range, or null when the range could not be scanned. */
type VoiceSpans = (fromSec: number, toSec: number) => Array<{ from: number; to: number }> | null;

/**
 * Lays the transcript's characters out on a timeline. A chunk's characters share the chunk's
 * interval evenly: the transcriber reports per-utterance times, not per-character ones, so this is
 * an interpolation *inside a real speech segment* - it never invents audio that is not there.
 *
 * When `voiceSpans` is given, the characters are spread over the parts of the chunk that actually
 * have voice instead of the whole chunk. That matters because these transcribers cut fixed 25 s
 * windows: a window whose first ten seconds are intro would otherwise hand the first lyric line a
 * start ten seconds too early, and every later line inherits the shift.
 */
const timedCharacters = (chunks: ReadonlyArray<AsrChunk>, voiceSpans?: VoiceSpans): TimedCharacter[] => {
    const characters: TimedCharacter[] = [];
    let previousEnd = -1;
    let previousText = '';
    for (const chunk of chunks) {
        const fullText = comparisonText(chunk.text);
        if (fullText.length === 0) continue;
        const start = Math.max(0, chunk.startSec);
        const end = Math.max(start, chunk.endSec);
        let text = fullText;
        let textStart = start;
        // Overlapping ASR windows hear their boundary twice, so the next chunk often starts with
        // the tail of the previous one ("... I know you" / "I know you go on"). Keeping both copies
        // lets a line end inside the first window even when its last words are only in the second.
        if (previousEnd > start && previousText.length > 0) {
            const maxDuplicate = Math.min(previousText.length, text.length);
            for (let size = maxDuplicate; size >= 4; size -= 1) {
                if (previousText.endsWith(text.slice(0, size))) {
                    text = text.slice(size);
                    textStart = Math.min(end, previousEnd);
                    break;
                }
            }
        }
        previousEnd = end;
        previousText = fullText;
        if (text.length === 0) continue;
        const spans = voiceSpans?.(textStart, end) ?? null;
        const total = spans ? spans.reduce((sum, span) => sum + (span.to - span.from), 0) : 0;
        if (!spans || spans.length === 0 || total <= 0) {
            const step = (end - textStart) / text.length;
            for (let index = 0; index < text.length; index += 1) {
                characters.push({
                    char: text[index],
                    start: textStart + step * index,
                    end: textStart + step * (index + 1),
                });
            }
            continue;
        }
        const timeAt = (fraction: number): number => {
            let remaining = total * Math.min(1, Math.max(0, fraction));
            for (const span of spans) {
                const length = span.to - span.from;
                if (remaining <= length) return span.from + remaining;
                remaining -= length;
            }
            return spans[spans.length - 1].to;
        };
        for (let index = 0; index < text.length; index += 1) {
            characters.push({
                char: text[index],
                start: timeAt(index / text.length),
                end: Math.max(timeAt(index / text.length), timeAt((index + 1) / text.length)),
            });
        }
    }
    return characters;
};

/** Text length as a weight for splitting a gap between two matched neighbours. */
const lineWeight = (text: string): number => Math.max(comparisonText(text).length, 1);

/**
 * Walks the transcript once, in order, matching every line's characters against it. Returns the
 * matched character span for each line (or null), which `windowsFromMatches` turns into seconds.
 */
const matchLines = (texts: ReadonlyArray<string>, characters: ReadonlyArray<TimedCharacter>): Array<{ from: number; to: number } | null> => {
    let cursor = 0;
    return texts.map(text => {
        const target = comparisonText(text);
        if (target.length === 0) return null;
        const maxMisses = Math.max(2, Math.floor(target.length * MAX_MISS_RATIO));
        const length = target.length;
        // Look one line ahead at most: a misheard character should be a substitution, not a reason
        // to abandon the whole line and place it backwards from the next match. A global DP is too
        // eager to find a short later fragment, so cap the transcript slice at the seek budget plus
        // the line itself (and its tolerated extra characters).
        const windowEnd = Math.min(characters.length, cursor + MAX_SEEK + length + maxMisses);
        const span = windowEnd - cursor;
        if (span <= 0) return null;
        const dp: Int32Array[] = Array.from({ length: length + 1 }, () => new Int32Array(span + 1).fill(Number.MAX_SAFE_INTEGER));
        const from: Uint8Array[] = Array.from({ length: length + 1 }, () => new Uint8Array(span + 1));
        // Starting a line is free anywhere inside the seek budget; anything farther is another line.
        for (let j = 0; j <= Math.min(span, MAX_SEEK); j += 1) dp[0][j] = 0;
        for (let i = 1; i <= length; i += 1) {
            dp[i][0] = i;
            from[i][0] = 2;
        }
        for (let i = 1; i <= length; i += 1) {
            for (let j = 1; j <= span; j += 1) {
                const substitution = dp[i - 1][j - 1] + (target[i - 1] === characters[cursor + j - 1].char ? 0 : 1);
                const deletion = dp[i - 1][j] + 1;
                const insertion = dp[i][j - 1] + 1;
                if (substitution <= deletion && substitution <= insertion) {
                    dp[i][j] = substitution;
                    from[i][j] = 1;
                } else if (deletion <= insertion) {
                    dp[i][j] = deletion;
                    from[i][j] = 2;
                } else {
                    dp[i][j] = insertion;
                    from[i][j] = 3;
                }
            }
        }
        let bestEnd = -1;
        let bestCost = Number.MAX_SAFE_INTEGER;
        for (let j = 1; j <= span; j += 1) {
            if (dp[length][j] < bestCost) {
                bestCost = dp[length][j];
                bestEnd = j;
            }
        }
        if (bestEnd < 0 || bestCost > maxMisses) return null;
        let i = length;
        let j = bestEnd;
        let matched = 0;
        while (i > 0 && j > 0) {
            const direction = from[i][j];
            if (direction === 1) {
                if (target[i - 1] === characters[cursor + j - 1].char) matched += 1;
                i -= 1;
                j -= 1;
            } else if (direction === 2) {
                i -= 1;
            } else if (direction === 3) {
                j -= 1;
            } else {
                break;
            }
        }
        if (matched < Math.min(MIN_MATCHED_CHARACTERS, target.length)) return null;
        if (matched / target.length < 1 - MAX_MISS_RATIO) return null;
        const start = cursor + j;
        const end = cursor + bestEnd - 1;
        cursor = end + 1;
        return { from: start, to: end };
    });
};

/**
 * The line windows, in track seconds. Matched lines take the time of their first and last matched
 * character; a run of unmatched lines is laid out over the gap between its matched neighbours by
 * text length, so ordering and coverage survive a repeated chorus or a misheard word.
 */
export const windowsFromChunks = (
    texts: ReadonlyArray<string>,
    chunks: ReadonlyArray<AsrChunk>,
    durationSec: number,
    voiceSpans?: VoiceSpans,
): AsrLineWindow[] => {
    const characters = timedCharacters(chunks, voiceSpans);
    if (characters.length === 0) return [];
    const matches = matchLines(texts, characters);

    const raw: Array<{ start: number; end: number } | null> = matches.map(match => (match
        ? {
            start: Math.max(0, characters[match.from].start - ASR_WINDOW_PAD),
            end: characters[match.to].end + ASR_WINDOW_PAD,
        }
        : null));

    // How long a character lasts in this performance, measured on the lines the transcript did
    // match. It is the only way to guess how far back an unmatched opening line starts: a song that
    // begins with a line the transcript missed would otherwise be stretched over the whole intro.
    const duration = durationSec > 0 ? durationSec : characters[characters.length - 1].end + ASR_WINDOW_PAD;
    let measuredSeconds = 0;
    let measuredWeight = 0;
    let measuredLines = 0;
    raw.forEach((span, position) => {
        if (!span) return;
        measuredSeconds += Math.max(0, span.end - span.start);
        measuredWeight += lineWeight(texts[position]);
        measuredLines += 1;
    });
    // Each measured window carries ASR_WINDOW_PAD on both sides, which is not singing time.
    const sungSeconds = Math.max(0, measuredSeconds - ASR_WINDOW_PAD * 2 * measuredLines);
    const secondsPerWeight = measuredWeight > 0 && measuredLines > 1
        ? Math.min(Math.max(sungSeconds / measuredWeight, 0.15), 0.8)
        : DEFAULT_SECONDS_PER_WEIGHT;
    const voiceOnset = voiceSpans?.(0, duration)?.[0]?.from ?? 0;

    // Leading and trailing gaps belong to the unmatched lines next to them.
    let index = 0;
    while (index < raw.length) {
        if (raw[index]) {
            index += 1;
            continue;
        }
        let runEnd = index;
        while (runEnd < raw.length && !raw[runEnd]) runEnd += 1;
        const weights = texts.slice(index, runEnd).map(lineWeight);
        const total = weights.reduce((sum, weight) => sum + weight, 0);
        const edge = raw.at(runEnd);
        const next = runEnd < raw.length && edge ? Math.max(edge.start, voiceOnset) : 0;
        // The opening run is placed backwards from the first matched line, not forwards from zero:
        // an intro has music in it, so stretching the lines over the intro is always wrong.
        const runStart = index > 0
            ? (raw[index - 1]?.end ?? 0)
            : (next > 0 ? Math.max(voiceOnset, next - total * secondsPerWeight) : voiceOnset);
        const ceiling = runEnd < raw.length && edge
            ? Math.max(edge.start, runStart)
            : Math.max(duration, runStart);
        let cursor = runStart;
        weights.forEach((weight, offset) => {
            const isLast = offset === weights.length - 1;
            const end = isLast ? ceiling : cursor + ((ceiling - runStart) * weight) / total;
            raw[index + offset] = { start: cursor, end: Math.max(end, cursor) };
            cursor = Math.max(end, cursor);
        });
        index = runEnd;
    }

    // Neighbouring windows must not overlap: the aligner clamps words into its window, and two
    // windows claiming the same second make the result depend on the order of the list.
    const spans = raw.map(span => span ?? { start: 0, end: 0 });
    for (let i = 1; i < spans.length; i += 1) {
        if (spans[i].start < spans[i - 1].end) {
            spans[i] = { start: spans[i - 1].end, end: Math.max(spans[i].end, spans[i - 1].end) };
        }
    }
    return texts.map((text, position) => ({
        text,
        start: spans[position].start,
        end: spans[position].end,
    }));
};

/** A run of voiced frames shorter than this is a breath or a drum, not a word. */
const MIN_VOICED_SECONDS = 0.18;

/** Silence shorter than this between two voiced runs is part of the same phrase. */
const MAX_GAP_SECONDS = 0.35;

/**
 * The vocal stem's own answer to "is anybody singing here". The transcribers cut fixed 25 s windows
 * and report no word times, so a chunk's text has to be spread over time - and spreading it over the
 * ten seconds of intro inside a 25 s window puts the first lyric line ten seconds early and pushes
 * every later line one place down the song (measured on 珊瑚海: 8 s of error from this alone).
 * Spreading it only over the loud runs is still a guess, but a guess that starts where voice starts.
 */
const voiceActivity = (samples: Float32Array, sampleRate: number): VoiceSpans => {
    const envelope = buildVocalEnvelope(samples, sampleRate);
    if (!envelope) return () => null;
    const { hop, frame, levels } = envelope;
    return (fromSec, toSec) => {
        const from = Math.max(0, Math.floor(fromSec / hop));
        const to = Math.min(levels.length, Math.ceil(toSec / hop));
        if (to <= from) return null;
        const spans: Array<{ from: number; to: number }> = [];
        let runStart = -1;
        for (let index = from; index <= to; index += 1) {
            const voiced = index < to && levels[index] >= VOCAL_ACTIVITY_LEVEL;
            if (voiced && runStart < 0) runStart = index;
            if (voiced || runStart < 0) continue;
            spans.push({
                from: runStart * hop,
                to: Math.min(toSec, index * hop + frame - hop),
            });
            runStart = -1;
        }
        if (spans.length === 0) return null;
        const merged: Array<{ from: number; to: number }> = [spans[0]];
        for (let index = 1; index < spans.length; index += 1) {
            const last = merged[merged.length - 1];
            if (spans[index].from - last.to <= MAX_GAP_SECONDS) last.to = spans[index].to;
            else merged.push(spans[index]);
        }
        const kept = merged.filter(span => span.to - span.from >= MIN_VOICED_SECONDS);
        return kept.length > 0 ? kept : null;
    };
};

/**
 * Transcribes the vocals and turns the result into line windows. Null means "the transcript could
 * not anchor anything" - no model, nothing recognised, or a transcript that shares no characters
 * with the text - and the caller then falls back to its own guess.
 */
export interface WindowOptions {
    /**
     * Window length for the anchoring pass. The drafter uses the worker's 25 s default; a caller who
     * wants line starts good to a fraction of a second can ask for shorter windows and pay the WER.
     */
    chunkSeconds?: number;
}

export const asrWindowsFor = async (
    texts: ReadonlyArray<string>,
    samples: Float32Array,
    durationSec: number,
    options: WindowOptions = {},
): Promise<AsrLineWindow[] | null> => {
    if (texts.length === 0 || samples.length === 0) return null;
    let chunks: AsrChunk[];
    try {
        const answer = await transcribeLyricAudio('auto', samples, { chunkSeconds: options.chunkSeconds });
        if ('declined' in answer) {
            console.warn('[LyricsWindows] no transcriber available:', answer.declined);
            return null;
        }
        chunks = answer.chunks;
    } catch (error) {
        console.warn('[LyricsWindows] transcription failed', error);
        return null;
    }
    if (chunks.length === 0) return null;
    // `textTimingRun` hands this function the resampled model input (16 kHz), not the 44.1 kHz stem.
    const voiceSpans = voiceActivity(samples, MODEL_RATE);
    // Require that the transcript actually covers a decent share of the text, otherwise the windows
    // would be a worse guess than the caller's own: one matched line out of thirty is not an anchor.
    const matched = windowsFromChunks(texts, chunks, durationSec, voiceSpans).filter(window => window.end > window.start);
    if (matched.length < Math.max(2, Math.ceil(texts.length * 0.5))) return null;
    return windowsFromChunks(texts, chunks, durationSec, voiceSpans);
};

/** Adapts the windows to the aligner's request shape. */
export const asrLineRequests = (windows: ReadonlyArray<AsrLineWindow>): AlignRequestLine[] =>
    windows.map(window => ({ text: window.text, start: window.start, end: window.end }));
