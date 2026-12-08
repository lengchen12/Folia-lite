import type { Line, LyricData } from '../../types';
import { buildTimedWords } from './estimatedLineTiming';

// src/utils/lyrics/asrLyrics.ts
// 把听写结果切成歌词行，并给每行一个粗略时间。
//
// 输入是 electron/analysis/transcribe.cjs 的窗口输出：25 s 一块、块与块之间已去重，每块只有一段
// 文本，没有标点（SenseVoice）或不一定会断句（Qwen3-ASR 带标点但长句仍很长）。所以这里做三件事：
//   1. 先按句末标点断，再按分句标点断，最后按长度硬断 - ASR 不保证给出句子边界，长度不能无限长；
//   2. 把一块的时间按各行的字数/词数比例分下去 - 这是「粗时间」，够播放器滚动，不够逐字；
//   3. 用 buildTimedWords 补出词级时间（与解析器对行级 lrc 的处理一致），逐字精修由 T3 的对齐器做。
//
// 这些时间只是估计值：`.fia` 里不会声明 isWordByWord，面板上也会写明是机器识别。

export interface AsrChunk {
    startSec: number;
    endSec: number;
    text: string;
}

/** 一行最多多少个汉字：歌词行普遍 12-20 字，22 是留了余量的上限。 */
export const ASR_MAX_HAN_PER_LINE = 22;
/** 一行最多多少个西文词：对应上面 22 个汉字的信息量。 */
export const ASR_MAX_WORDS_PER_LINE = 10;
/** 分句标点只有在这一行已经够长时才断，否则一行会被逗号切得太碎。 */
const ASR_TARGET_RATIO = 0.6;

const HAN_CHARACTER = /[\u3400-\u9fff\uf900-\ufaff]/;
const LATIN_WORD_CHARACTER = /[A-Za-z'’]/;
const SENTENCE_END = /[。．.！？!?…]/;
const CLAUSE_END = /[，、；;：:—–]/;

const hanCount = (text: string): number => {
    let count = 0;
    for (const character of text) if (HAN_CHARACTER.test(character)) count += 1;
    return count;
};

const latinWordCount = (text: string): number => (text.match(/[A-Za-z'’]+/g) ?? []).length;

/**
 * The information in a piece of transcribed text, in "line units": one per Han character, two per
 * Latin word. Used both to decide where to break and to share a window's seconds between its lines.
 */
export const asrTextUnits = (text: string): number => hanCount(text) + latinWordCount(text) * 2;

/**
 * Breaks one window's text into lyric lines. Punctuation ends a line when it is a sentence end, or a
 * clause end once the line is long enough; past the maximum length it breaks anyway, preferring a
 * space so a Latin word is not cut in half.
 */
export const splitAsrChunkText = (
    text: string,
    maxHan: number = ASR_MAX_HAN_PER_LINE,
    maxWords: number = ASR_MAX_WORDS_PER_LINE,
): string[] => {
    const lines: string[] = [];
    let buffer = '';
    let han = 0;
    let words = 0;
    let inWord = false;

    const flush = (): void => {
        const line = buffer.replace(/\s+/g, ' ').trim();
        if (line) lines.push(line);
        buffer = '';
        han = 0;
        words = 0;
        inWord = false;
    };

    const targetHan = Math.ceil(maxHan * ASR_TARGET_RATIO);
    const targetWords = Math.ceil(maxWords * ASR_TARGET_RATIO);

    for (const character of text) {
        if (/\s/.test(character)) {
            // A single space between Latin words; do not let ASR output of odd whitespace reach the line.
            buffer += ' ';
            inWord = false;
            continue;
        }

        buffer += character;
        if (HAN_CHARACTER.test(character)) {
            han += 1;
            inWord = false;
        } else if (LATIN_WORD_CHARACTER.test(character)) {
            if (!inWord) {
                words += 1;
                inWord = true;
            }
        } else {
            inWord = false;
        }

        if (SENTENCE_END.test(character)) {
            flush();
            continue;
        }
        if (CLAUSE_END.test(character) && (han >= targetHan || words >= targetWords)) {
            flush();
            continue;
        }
        if (han < maxHan && words < maxWords) continue;

        if (inWord) {
            const cut = buffer.lastIndexOf(' ');
            if (cut > 0) {
                const tail = buffer.slice(cut + 1);
                buffer = buffer.slice(0, cut);
                flush();
                buffer = tail;
                han = hanCount(tail);
                words = latinWordCount(tail);
                inWord = true;
                continue;
            }
        }
        flush();
    }

    flush();
    return lines;
};

const roundMs = (seconds: number): number => Math.round(seconds * 1000) / 1000;

/**
 * Turns transcribed windows into lyric lines with rough times. Time is shared between a window's
 * lines by their text units, so a long line is on screen longer than a short one; each line also gets
 * token-level times from `buildTimedWords`, which is what every line-synced source already carries.
 */
export const asrDraftLines = (chunks: readonly AsrChunk[]): Line[] => {
    const lines: Line[] = [];
    for (const chunk of chunks) {
        const texts = splitAsrChunkText(chunk.text);
        if (texts.length === 0) continue;
        const start = chunk.startSec;
        const span = Math.max(chunk.endSec - chunk.startSec, 0.4);
        const weights = texts.map(text => Math.max(asrTextUnits(text), 1));
        const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
        let cursor = start;

        texts.forEach((text, index) => {
            const share = index === texts.length - 1
                ? start + span - cursor
                : (weights[index] / totalWeight) * span;
            const startTime = roundMs(cursor);
            const endTime = roundMs(cursor + Math.max(share, 0.2));
            lines.push({
                words: buildTimedWords(text, startTime, endTime),
                startTime,
                endTime,
                fullText: text,
            });
            cursor += share;
        });
    }

    // ????? 1 s ???transcribe.cjs ? OVERLAP_SECONDS???????????????
    // ????????? N ?????? N-1 ??? - ??????????????
    for (let index = 1; index < lines.length; index += 1) {
        const previous = lines[index - 1];
        const line = lines[index];
        if (line.startTime < previous.endTime) {
            line.startTime = previous.endTime;
            line.words = buildTimedWords(line.fullText, line.startTime, Math.max(line.endTime, line.startTime + 0.2));
        }
        if (line.endTime <= line.startTime) line.endTime = roundMs(line.startTime + 0.2);
    }
    return lines;
};

/** A lyric document of line-level drafts: no `isWordByWord`, because these times are estimates. */
export const asrDraftLyrics = (chunks: readonly AsrChunk[]): LyricData => ({ lines: asrDraftLines(chunks) });

/** Characters of text the drafts carry, for the panel's "recognized N characters" line. */
export const asrDraftChars = (lines: readonly { fullText: string }[]): number => (
    lines.reduce((sum, line) => sum + line.fullText.replace(/\s+/g, '').length, 0)
);
