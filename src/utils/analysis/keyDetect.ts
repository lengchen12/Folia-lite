// src/utils/analysis/keyDetect.ts
// 每首歌的调性与 Camelot 记法：FFT → 12 音级 chroma → 与 Krumhansl–Schmuckler 的大/小调轮廓做
// Pearson 相关（24 个窗口各算一次），取最高者。
//
// 为什么不引库：Krumhansl 的调性轮廓是 1982 年论文里的一张 12 个数的表，写下来比引一个
// 音乐理论库便宜得多；FFT 与 wordOnsets.ts 一样是自己写的 radix-2 迭代实现（那边是 1024 点
// 谐通量，这边要的是低频分辨率，所以用 16384 点 / 1.024 s 窗、0.512 s hop）。
//
// 方法细节：
// 1. 每帧加 Hann 窗做 FFT，在 55–2000 Hz 里挑局部极大（峰值），每个峰按 A4=440 反查
//    midi = 69 + 12*log2(f/440)，折叠到最近的音级；能量按 mag² 加权，再乘一个「离音级多远」的
//    三角权重（偏离 0.5 个半音时归零）。这就是 chroma。
// 2. 每帧 chroma 先 L2 归一，再按帧 RMS 门槛（中位数的 0.3 倍）筛掉静音/淡出帧后累加：
//    响的段不因为响就压过轻的段。
// 3. 对每个 root × {大调, 小调} 旋转轮廓，算 Pearson r；r 最高的就是答案，
//    confidence = 最高 r − 次高 r（两个不同调之间）。经验上 > 0.06 算可信、< 0.03 应当标灰。
//
// 已知不准（写进 docs/plans/key-bpm.md，UI 用 confidence 兜）：
// - 强节奏电子乐/嘻哈：低频鼓点能量大、音高信息少，chroma 被噪声项拉平，容易大小调互换；
// - 无调性、吟唱、念白、纯打击乐：没有稳定的音级分布，结果基本是噪声，confidence 会很低；
// - 变调（升 key 的现场、变速混音）与 A4≠440 的录音（老唱片、部分古典）：整首按一个调猜，
//   中途转调的歌只能命中占多数的那个；432 Hz 调律会让音级整体偏低，低频段尤其明显；
// - 和声复杂的爵士/无调性现代作品：12 音级都饱满，轮廓相关差距小，confidence 低。
//
// 纯函数，不引库、不碰 DOM、不联网；输入是 16 kHz 单声道 PCM。

export interface KeyEstimate {
    /** 例如 `C major`、`F# minor`。等音统一按 Camelot 表里的写法（Db/Eb/Ab/Bb、C#/F#/G#）。 */
    key: string;
    /** 例如 `8B`（C major）、`8A`（A minor）。 */
    camelot: string;
    /** 最高相关 − 次高相关，0..1。低于 0.03 不可信。 */
    confidence: number;
}

export interface KeyOptions {
    /** 短于这么多秒的样本直接返回 null。默认 20 秒（比 BPM 宽松：音级分布累积得更快）。 */
    minSeconds?: number;
}

/** 16 kHz 下 1.024 s 的窗：0.98 Hz 一个 bin，低音 C2（65 Hz）附近也分得开。 */
const FFT_SIZE = 16384;
const HOP_SIZE = FFT_SIZE / 2;

/** 参与 chroma 的频率范围：低于 55 Hz 的次低频（底鼓/贝斯基频以下）不稳定，2 kHz 以上谐波拥挤。 */
const MIN_FREQUENCY = 55;
const MAX_FREQUENCY = 2000;
/** 峰高低于本帧最强峰的 2%，当作噪声不参与折叠。 */
const PEAK_FLOOR = 0.02;

/** 静音门槛：整段 RMS 低于它直接 null；单帧门槛是中位数 RMS 的这个比例。 */
const MIN_RMS = 1e-4;
const FRAME_GATE_RATIO = 0.3;

const A4_MIDI = 69;
const A4_HZ = 440;

/**
 * Krumhansl & Kessler (1982) 的调性轮廓（experiment 1 的平均评分，按主音起的 12 个音级）。
 * 大调与小调各一组；旋转到某个 root 就是「以它为 do / la」的期望分布。
 */
const MAJOR_PROFILE: readonly number[] = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE: readonly number[] = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/**
 * Camelot 轮盘。音级下标 0 = C；等音按混音软件的习惯只留一种写法
 * （大调用 Db/Eb/Ab/Bb，小调用 C#/Eb/F#/G#/Bb），这样 C#/Db 之类不会同时出现两个 key 名。
 */
const MAJOR_NAMES: readonly string[] = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MAJOR_CAMELOT: readonly string[] = ['8B', '3B', '10B', '5B', '12B', '7B', '2B', '9B', '4B', '11B', '6B', '1B'];
const MINOR_NAMES: readonly string[] = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
const MINOR_CAMELOT: readonly string[] = ['5A', '12A', '7A', '2A', '9A', '4A', '11A', '6A', '1A', '8A', '3A', '10A'];

interface FftPlan {
    readonly size: number;
    readonly real: Float64Array;
    readonly imag: Float64Array;
    readonly twiddleReal: Float64Array;
    readonly twiddleImag: Float64Array;
    readonly bitReverse: Uint16Array;
    readonly window: Float64Array;
    readonly magnitudes: Float64Array;
}

/** 建一个可复用的 FFT 计划；twiddle 与位反转只算一次（整首歌几百帧）。 */
const createPlan = (size: number): FftPlan => {
    const half = size / 2;
    const twiddleReal = new Float64Array(half);
    const twiddleImag = new Float64Array(half);
    for (let index = 0; index < half; index += 1) {
        const angle = (-2 * Math.PI * index) / size;
        twiddleReal[index] = Math.cos(angle);
        twiddleImag[index] = Math.sin(angle);
    }
    const bitReverse = new Uint16Array(size);
    for (let index = 0; index < size; index += 1) {
        let reversed = 0;
        let bits = size >> 1;
        let value = index;
        while (bits > 0) {
            reversed = (reversed << 1) | (value & 1);
            value >>= 1;
            bits >>= 1;
        }
        bitReverse[index] = reversed;
    }
    const window = new Float64Array(size);
    for (let index = 0; index < size; index += 1) window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (size - 1));
    return {
        size,
        real: new Float64Array(size),
        imag: new Float64Array(size),
        twiddleReal,
        twiddleImag,
        bitReverse,
        window,
        magnitudes: new Float64Array(half),
    };
};

/** 原地 radix-2 迭代 FFT。 */
const fft = (plan: FftPlan): void => {
    const { size, real, imag, bitReverse, twiddleReal, twiddleImag } = plan;
    for (let index = 0; index < size; index += 1) {
        const reversed = bitReverse[index];
        if (index < reversed) {
            const realSwap = real[index];
            real[index] = real[reversed];
            real[reversed] = realSwap;
            const imagSwap = imag[index];
            imag[index] = imag[reversed];
            imag[reversed] = imagSwap;
        }
    }
    for (let length = 2; length <= size; length <<= 1) {
        const half = length >> 1;
        const step = size / length;
        for (let start = 0; start < size; start += length) {
            for (let offset = 0; offset < half; offset += 1) {
                const twiddle = offset * step;
                const wReal = twiddleReal[twiddle];
                const wImag = twiddleImag[twiddle];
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

/** 把一帧的频谱峰折叠进 `frameChroma`（12 个音级，未归一）。 */
const foldFrame = (plan: FftPlan, samples: Float32Array, start: number, sampleRate: number, frameChroma: Float64Array): void => {
    const { size, real, imag, window, magnitudes } = plan;
    for (let index = 0; index < size; index += 1) {
        real[index] = samples[start + index] * window[index];
        imag[index] = 0;
    }
    fft(plan);
    const binHz = sampleRate / size;
    const lowBin = Math.max(1, Math.ceil(MIN_FREQUENCY / binHz));
    const highBin = Math.min(size / 2 - 2, Math.floor(MAX_FREQUENCY / binHz));
    let strongest = 0;
    for (let bin = lowBin; bin <= highBin; bin += 1) {
        const magnitude = Math.sqrt(real[bin] * real[bin] + imag[bin] * imag[bin]);
        magnitudes[bin] = magnitude;
        if (magnitude > strongest) strongest = magnitude;
    }
    if (!(strongest > 0)) return;
    const floor = strongest * PEAK_FLOOR;
    for (let bin = lowBin; bin <= highBin; bin += 1) {
        const magnitude = magnitudes[bin];
        if (magnitude < floor) continue;
        if (magnitude <= magnitudes[bin - 1] || magnitude < magnitudes[bin + 1]) continue;
        const frequency = bin * binHz;
        const midi = A4_MIDI + 12 * Math.log2(frequency / A4_HZ);
        const nearest = Math.round(midi);
        const deviation = Math.abs(midi - nearest);
        if (deviation >= 0.5) continue;
        // 三角窗：正好落在音级上权重 1，落在两个半音中间权重 0，避免把相邻音级都喂一半。
        const weight = magnitude * magnitude * Math.max(0, 1 - deviation * 2);
        const pitchClass = ((nearest % 12) + 12) % 12;
        frameChroma[pitchClass] += weight;
    }
};

const l2Normalize = (values: Float64Array): void => {
    let sum = 0;
    for (let index = 0; index < values.length; index += 1) sum += values[index] * values[index];
    const norm = Math.sqrt(sum);
    if (!(norm > 0)) return;
    for (let index = 0; index < values.length; index += 1) values[index] /= norm;
};

const median = (values: number[]): number => {
    if (!values.length) return 0;
    const sorted = values.slice().sort((left, right) => left - right);
    const middle = sorted.length >> 1;
    return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Pearson 相关；任何一边是常数时返回 0（无从谈「像不像」）。 */
const pearson = (left: Float64Array, right: ArrayLike<number>): number => {
    const count = Math.min(left.length, right.length);
    if (count === 0) return 0;
    let leftMean = 0;
    let rightMean = 0;
    for (let index = 0; index < count; index += 1) {
        leftMean += left[index];
        rightMean += right[index];
    }
    leftMean /= count;
    rightMean /= count;
    let covariance = 0;
    let leftVariance = 0;
    let rightVariance = 0;
    for (let index = 0; index < count; index += 1) {
        const leftDelta = left[index] - leftMean;
        const rightDelta = right[index] - rightMean;
        covariance += leftDelta * rightDelta;
        leftVariance += leftDelta * leftDelta;
        rightVariance += rightDelta * rightDelta;
    }
    const denominator = Math.sqrt(leftVariance * rightVariance);
    return denominator > 0 ? covariance / denominator : 0;
};

/** 把轮廓旋到以 `root` 为主音：chroma[pc] 对应的是音级 pc，不是音程。 */
const rotateProfile = (profile: readonly number[], root: number): Float64Array => {
    const rotated = new Float64Array(12);
    for (let pitchClass = 0; pitchClass < 12; pitchClass += 1) {
        rotated[pitchClass] = profile[(((pitchClass - root) % 12) + 12) % 12];
    }
    return rotated;
};

let plan: FftPlan | null = null;
const getPlan = (): FftPlan => {
    if (!plan) plan = createPlan(FFT_SIZE);
    return plan;
};

/**
 * 估算一段 16 kHz 单声道 PCM 的调性。
 *
 * null = 不猜：短于 20 秒、静音、或 chroma 全空。confidence 低时照常返回结果，由 UI 标灰。
 */
export const detectKey = (samples: Float32Array, sampleRate = 16000, options: KeyOptions = {}): KeyEstimate | null => {
    const minSeconds = options.minSeconds ?? 20;
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) return null;
    if (!(samples.length >= sampleRate * minSeconds)) return null;
    if (samples.length < FFT_SIZE) return null;

    let totalSquared = 0;
    for (let index = 0; index < samples.length; index += 1) totalSquared += samples[index] * samples[index];
    if (Math.sqrt(totalSquared / samples.length) < MIN_RMS) return null;

    const frameCount = Math.floor((samples.length - FFT_SIZE) / HOP_SIZE) + 1;
    if (frameCount < 2) return null;

    const analyzer = getPlan();
    const frameChromas: Float64Array[] = [];
    const frameLevels: number[] = [];
    for (let frame = 0; frame < frameCount; frame += 1) {
        const start = frame * HOP_SIZE;
        let sum = 0;
        for (let index = start; index < start + FFT_SIZE; index += 1) sum += samples[index] * samples[index];
        const level = Math.sqrt(sum / FFT_SIZE);
        const chroma = new Float64Array(12);
        foldFrame(analyzer, samples, start, sampleRate, chroma);
        let chromaSum = 0;
        for (let pitchClass = 0; pitchClass < 12; pitchClass += 1) chromaSum += chroma[pitchClass];
        // 全静音帧不占一票；保留帧再做 L2 归一，响度不参与权重。
        if (chromaSum > 0) {
            l2Normalize(chroma);
            frameChromas.push(chroma);
            frameLevels.push(level);
        }
    }
    if (!frameChromas.length) return null;

    const gate = Math.max(MIN_RMS, median(frameLevels) * FRAME_GATE_RATIO);
    const total = new Float64Array(12);
    for (let frame = 0; frame < frameChromas.length; frame += 1) {
        if (frameLevels[frame] < gate) continue;
        const chroma = frameChromas[frame];
        for (let pitchClass = 0; pitchClass < 12; pitchClass += 1) total[pitchClass] += chroma[pitchClass];
    }
    l2Normalize(total);
    let totalSum = 0;
    for (let pitchClass = 0; pitchClass < 12; pitchClass += 1) totalSum += total[pitchClass];
    if (!(totalSum > 0)) return null;

    let best = { score: -2, root: 0, minor: false };
    let second = -2;
    for (let root = 0; root < 12; root += 1) {
        for (const minor of [false, true]) {
            const score = pearson(total, rotateProfile(minor ? MINOR_PROFILE : MAJOR_PROFILE, root));
            if (score > best.score) {
                second = best.score;
                best = { score, root, minor };
            } else if (score > second) {
                second = score;
            }
        }
    }
    if (!(best.score > -2)) return null;
    const confidence = Math.max(0, Math.min(1, best.score - Math.max(second, -1)));

    const names = best.minor ? MINOR_NAMES : MAJOR_NAMES;
    const camelots = best.minor ? MINOR_CAMELOT : MAJOR_CAMELOT;
    return {
        key: `${names[best.root]} ${best.minor ? 'minor' : 'major'}`,
        camelot: camelots[best.root],
        confidence: Math.round(confidence * 1000) / 1000,
    };
};
