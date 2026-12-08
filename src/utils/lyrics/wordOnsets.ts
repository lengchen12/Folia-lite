import type { Word } from '../../types';

// src/utils/lyrics/wordOnsets.ts
// 逐字歌词的第二条路：用人声轨的「起音」（onset）只做「词起点候选」。
//
// 第一轮实验的结论是误差几乎全在行内（行首 MAE≈0.01 s，行内≈0.41 s），换窗口、重听写都
// 没有用——对齐器能听见字，却把行内几个字的间距摊错了。人声轨上的起音是**音频自己说的**
// 「一个新音节从这里开始」，不依赖模型的分词：把它当成候选，只把词起点吸到最近的强起音上，
// 词序/行时间/词尾一律不动。
//
// 这个文件是纯函数：输入 PCM（44.1 kHz 单声道人声分轨）与词列表，输出起音点或细化后的词。
// 不引库，FFT 是自己写的 radix-2 迭代实现（1024 点、Hann 窗）。默认参数只在实验臂里用，
// 产品默认路径不开（见 wordTimingRun 的 refineOnsets）。
//
// 为什么是 spectral flux：人声起音是宽带的能量突增，频谱幅度谱的正向差分（只累加变大，
// 忽略衰减）对音高不敏感，比波形包络更少被连音/颤音误触。局部中位数归一化让阈值不依赖
// 整首歌的响度；RMS 噪声底把「安静段落里的数值毛刺」挡掉。

export interface OnsetPoint {
    /** Frame centre, in seconds on the track's own clock. */
    time: number;
    /** flux / (local median * 1.5 + eps): >= 1 is the candidate threshold. */
    strength: number;
}

export interface OnsetOptions {
    /** Window length in milliseconds. The FFT is fixed at 1024 points. Default 20. */
    frameMs?: number;
    /** Frame step in milliseconds. 5 ms keeps two onsets 100 ms apart resolvable. Default 5. */
    hopMs?: number;
}

export interface WordRefineOptions {
    /** How far either side of the current start an onset may pull it. Default 120 ms. */
    searchMs?: number;
    /** A shift smaller than this is left alone. Default 20 ms. */
    minShiftMs?: number;
    /** Minimum distance kept from the previous word's corrected start, and from this word's end. */
    minGapMs?: number;
}

/** Structurally a `Word`: only the three timing fields are ever read or written. */
export type LyricWord = Word;

/** Fixed: the FFT is radix-2 and the experiment's resolution was specified at 1024 points. */
const FFT_SIZE = 1024;
const FFT_HALF = FFT_SIZE / 2;
const EPS = 1e-9;

// Twiddles and the bit-reversal permutation are computed once: a 5-minute song is ~60k frames
// (hop 5 ms), and doing either per frame dominated the first prototype.
const TWIDDLE_REAL = new Float64Array(FFT_HALF);
const TWIDDLE_IMAG = new Float64Array(FFT_HALF);
const BIT_REVERSE = new Uint16Array(FFT_SIZE);
(() => {
    for (let k = 0; k < FFT_HALF; k += 1) {
        const angle = (-2 * Math.PI * k) / FFT_SIZE;
        TWIDDLE_REAL[k] = Math.cos(angle);
        TWIDDLE_IMAG[k] = Math.sin(angle);
    }
    for (let index = 0; index < FFT_SIZE; index += 1) {
        let reversed = 0;
        let bits = FFT_SIZE >> 1;
        let value = index;
        while (bits > 0) {
            reversed = (reversed << 1) | (value & 1);
            value >>= 1;
            bits >>= 1;
        }
        BIT_REVERSE[index] = reversed;
    }
})();

/** In-place radix-2 iterative FFT; `real`/`imag` must be FFT_SIZE long. */
const fft = (real: Float64Array, imag: Float64Array): void => {
    for (let index = 0; index < FFT_SIZE; index += 1) {
        const reversed = BIT_REVERSE[index];
        if (index < reversed) {
            const realSwap = real[index];
            real[index] = real[reversed];
            real[reversed] = realSwap;
            const imagSwap = imag[index];
            imag[index] = imag[reversed];
            imag[reversed] = imagSwap;
        }
    }
    for (let length = 2; length <= FFT_SIZE; length <<= 1) {
        const half = length >> 1;
        const twiddleStep = FFT_SIZE / length;
        for (let start = 0; start < FFT_SIZE; start += length) {
            for (let offset = 0; offset < half; offset += 1) {
                const twiddle = offset * twiddleStep;
                const wReal = TWIDDLE_REAL[twiddle];
                const wImag = TWIDDLE_IMAG[twiddle];
                const even = start + offset;
                const odd = even + half;
                const oddReal = real[odd] * wReal - imag[odd] * wImag;
                const oddImag = real[odd] * wImag + imag[odd] * wReal;
                real[odd] = real[even] - oddReal;
                imag[odd] = imag[even] - oddImag;
                real[even] += oddReal;
                imag[even] += oddImag;
            }
        }
    }
};

const insertSorted = (sorted: number[], value: number): void => {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (sorted[middle] < value) low = middle + 1;
        else high = middle;
    }
    sorted.splice(low, 0, value);
};

const removeSorted = (sorted: number[], value: number): void => {
    let low = 0;
    let high = sorted.length - 1;
    let found = -1;
    while (low <= high) {
        const middle = (low + high) >> 1;
        if (sorted[middle] === value) { found = middle; break; }
        if (sorted[middle] < value) low = middle + 1;
        else high = middle - 1;
    }
    if (found >= 0) sorted.splice(found, 1);
};

const medianOf = (values: number[]): number => {
    if (values.length === 0) return 0;
    const sorted = values.slice().sort((left, right) => left - right);
    const middle = sorted.length >> 1;
    return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Median of `values[i - radius .. i + radius]` for every i, with a sliding sorted window. */
const localMedians = (values: Float64Array, radius: number): Float64Array => {
    const count = values.length;
    const medians = new Float64Array(count);
    if (count === 0) return medians;
    const sorted: number[] = [];
    let windowStart = 0;
    let windowEnd = Math.min(count - 1, radius);
    for (let index = 0; index <= windowEnd; index += 1) insertSorted(sorted, values[index]);
    for (let index = 0; index < count; index += 1) {
        const wantStart = Math.max(0, index - radius);
        const wantEnd = Math.min(count - 1, index + radius);
        while (windowStart < wantStart) {
            removeSorted(sorted, values[windowStart]);
            windowStart += 1;
        }
        while (windowEnd < wantEnd) {
            windowEnd += 1;
            insertSorted(sorted, values[windowEnd]);
        }
        const length = sorted.length;
        medians[index] = length % 2 === 1
            ? sorted[(length - 1) >> 1]
            : (sorted[length / 2 - 1] + sorted[length / 2]) / 2;
    }
    return medians;
};

/**
 * Vocal-stem onsets as candidate word starts.
 *
 * Per frame: Hann-windowed amplitude spectrum → spectral flux (positive bin differences only) and
 * RMS. Flux is normalised by the median flux within ±0.25 s, so one loud chorus does not set the
 * threshold for the whole song. A frame is an onset when it is a local flux maximum, its normalised
 * strength is at least 1, and its RMS clears 20 % of the track's median frame RMS (the noise floor).
 * `time` is the frame centre. With the defaults (20 ms frame, 5 ms hop) two onsets 100 ms apart are
 * two separate local maxima and both survive.
 */
export const detectOnsets = (
    samples: Float32Array,
    sampleRate: number,
    options: OnsetOptions = {},
): OnsetPoint[] => {
    const frameMs = options.frameMs ?? 20;
    const hopMs = options.hopMs ?? 5;
    if (!(sampleRate > 0) || samples.length === 0 || !(frameMs > 0) || !(hopMs > 0)) return [];
    const frameLength = Math.max(2, Math.min(FFT_SIZE, Math.round((sampleRate * frameMs) / 1000)));
    const hopSize = Math.max(1, Math.round((sampleRate * hopMs) / 1000));
    const frameCount = samples.length >= frameLength
        ? Math.floor((samples.length - frameLength) / hopSize) + 1
        : 0;
    if (frameCount === 0) return [];

    // Hann over the real frame length. A frame shorter than 1024 is zero-padded by the FFT buffers.
    const window = new Float64Array(frameLength);
    for (let index = 0; index < frameLength; index += 1) {
        window[index] = 0.5 * (1 - Math.cos((2 * Math.PI * index) / Math.max(1, frameLength - 1)));
    }

    const real = new Float64Array(FFT_SIZE);
    const imag = new Float64Array(FFT_SIZE);
    const previousMagnitude = new Float64Array(FFT_HALF);
    const flux = new Float64Array(frameCount);
    const frameRms = new Float64Array(frameCount);

    for (let frame = 0; frame < frameCount; frame += 1) {
        const start = frame * hopSize;
        let sumSquares = 0;
        for (let index = 0; index < frameLength; index += 1) {
            const sample = samples[start + index];
            sumSquares += sample * sample;
            real[index] = sample * window[index];
        }
        for (let index = frameLength; index < FFT_SIZE; index += 1) real[index] = 0;
        imag.fill(0);
        frameRms[frame] = Math.sqrt(sumSquares / frameLength);
        fft(real, imag);
        let frameFlux = 0;
        for (let bin = 1; bin < FFT_HALF; bin += 1) {
            const magnitude = Math.sqrt(real[bin] * real[bin] + imag[bin] * imag[bin]);
            // Frame 0 has no predecessor; treating the zero buffer as one would make any music
            // start look like a huge onset (and steady noise pass the strength gate).
            if (frame > 0 && magnitude > previousMagnitude[bin]) {
                frameFlux += magnitude - previousMagnitude[bin];
            }
            previousMagnitude[bin] = magnitude;
        }
        flux[frame] = frameFlux;
    }

    const medianRadius = Math.max(1, Math.round(250 / hopMs));
    const fluxMedian = localMedians(flux, medianRadius);
    const noiseFloor = 0.2 * medianOf(Array.from(frameRms));

    const onsets: OnsetPoint[] = [];
    for (let frame = 0; frame < frameCount; frame += 1) {
        const previous = frame > 0 ? flux[frame - 1] : -Infinity;
        const next = frame + 1 < frameCount ? flux[frame + 1] : -Infinity;
        if (!(flux[frame] > previous) || !(flux[frame] >= next)) continue;
        if (!(frameRms[frame] > noiseFloor)) continue;
        const strength = flux[frame] / (fluxMedian[frame] * 1.5 + EPS);
        if (!(strength >= 1)) continue;
        onsets.push({
            time: (frame * hopSize + frameLength / 2) / sampleRate,
            strength,
        });
    }
    return onsets;
};

/**
 * Pulls word starts onto nearby onsets. Product semantics, fixed by the experiment owner:
 *  - only `startTime` changes; text, order, `endTime`, line start/end are untouched;
 *  - each word (the first one included) takes the strongest onset within ±`searchMs`;
 *  - a move under `minShiftMs` is not a move;
 *  - the new start must stay at least `minGapMs` after the previous word's *corrected* start, at
 *    least `minGapMs` before this word's own end, and inside `[lineStart, lineEnd]`; otherwise the
 *    word keeps its original start;
 *  - words are walked in order using the already-corrected previous start, so starts stay monotonic
 *    and can never cross;
 *  - no onsets → the same words, unchanged, and `moved === 0`.
 */
export const refineWordStarts = (
    words: readonly LyricWord[],
    onsets: readonly OnsetPoint[],
    lineStart: number,
    lineEnd: number,
    options: WordRefineOptions = {},
): { words: LyricWord[]; moved: number } => {
    const searchSeconds = Math.max(0, options.searchMs ?? 120) / 1000;
    const minShift = Math.max(0, options.minShiftMs ?? 20) / 1000;
    const minGap = Math.max(0, options.minGapMs ?? 30) / 1000;
    const refined = words.map(word => ({ ...word }));
    if (refined.length === 0 || onsets.length === 0) return { words: refined, moved: 0 };

    // Onsets are linear in time; the search window is small, so a binary search bounds the scan.
    const times = onsets.map(onset => onset.time);
    let moved = 0;
    for (let index = 0; index < refined.length; index += 1) {
        const word = refined[index];
        const originalStart = word.startTime;
        const previousStart = index > 0 ? refined[index - 1].startTime : -Infinity;
        const low = Math.max(
            lineStart,
            previousStart === -Infinity ? lineStart : previousStart + minGap,
        );
        const high = Math.min(lineEnd, word.endTime - minGap);
        if (!(high >= low)) continue;

        // First onset at or after `originalStart - searchSeconds`.
        let left = 0;
        let right = times.length;
        const searchFrom = originalStart - searchSeconds;
        while (left < right) {
            const middle = (left + right) >> 1;
            if (times[middle] < searchFrom) left = middle + 1;
            else right = middle;
        }
        let best: OnsetPoint | null = null;
        for (let cursor = left; cursor < onsets.length; cursor += 1) {
            const onset = onsets[cursor];
            if (onset.time > originalStart + searchSeconds) break;
            if (best === null || onset.strength > best.strength
                || (onset.strength === best.strength
                    && Math.abs(onset.time - originalStart) < Math.abs(best.time - originalStart))) {
                best = onset;
            }
        }
        if (best === null) continue;
        if (Math.abs(best.time - originalStart) < minShift - EPS) continue;
        if (best.time < low - EPS || best.time > high + EPS) continue;
        if (best.time === originalStart) continue;
        word.startTime = best.time;
        moved += 1;
    }
    return { words: refined, moved };
};
