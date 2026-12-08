// src/utils/analysis/tempoDetect.ts
// 每首歌的 BPM：短时能量包络 → 去趋势 → 自相关 → 在 60–200 BPM 里挑峰，再对半拍/双拍裁决一次。
//
// 为什么是能量而不是谱通量：拍点（底鼓、军鼓、贝斯）是宽带的能量突增，40 ms 帧的 RMS 已经足够；
// 能量包络不需要 FFT，四分钟的曲子只花几十毫秒，这是「播放器顺带算一下」而不是「分析任务」的
// 量级。代价是：持续的 pad/弦乐、无鼓的吟唱没有重复的能量峰，这里会返回低 confidence 或 null，
// 那正是 UI 该判「不可信」的场景（见 docs/plans/key-bpm.md）。
//
// 纯函数，不引库：输入是解码到 16 kHz 单声道的 Float32Array（analysis/trackAudio.ts 的
// decodeAtRate 给的就是这个），不碰 DOM、不联网。
//
// 已知局限：
// - 自由速度（rubato）、渐快渐慢、现场掌声/说话会稀释周期性，confidence 低；
// - 60 BPM 与 120 BPM、90 BPM 与 180 BPM 在能量包络上常常同样合理，这里只做一次裁决（见
//   OCTAVE_TIE_RATIO），不做节拍跟踪，所以「半拍」错误无法完全排除；
// - 少于 minSeconds 的样本不猜（返回 null）：几秒的间奏不足以谈 BPM。

export interface TempoEstimate {
    /** 每分钟拍数，保留一位小数。 */
    bpm: number;
    /** 0..1：归一化自相关峰值 × 与第二候选的对比。低于 0.3 不要当真。 */
    confidence: number;
}

export interface TempoOptions {
    /** 短于这么多秒的样本直接返回 null。默认 30 秒。 */
    minSeconds?: number;
}

/** 40 ms 帧：一次底鼓的衰减大致在这个长度内。 */
const FRAME_SECONDS = 0.04;
/** 10 ms hop：100 帧/秒，120 BPM 的拍距正好 50 帧，±1 帧 ≈ ±1.2 BPM。 */
const HOP_SECONDS = 0.01;

const MIN_BPM = 60;
const MAX_BPM = 200;
/** 半拍/双拍打平时偏向的区间：大多数流行歌的拍速在这里。 */
const PREFERRED_BPM = 120;
const PREFERRED_LOW = 110;
const PREFERRED_HIGH = 130;
/** 候选峰值达到最强候选的这个比例，才参与「偏向 110–130」的裁决。 */
const OCTAVE_TIE_RATIO = 0.9;

/** 低于这个 RMS 当作静音：没有能量就没有拍点。 */
const MIN_RMS = 1e-4;
/** 帧 RMS 的相对起伏小于它，说明是一段持续音而不是拍点（0.5%）。 */
const MIN_DYNAMIC_RANGE = 0.005;
/** 起音的对数能量跳变均值低于它，说明整段没有真正的起音（持续音/静音）。 */
const MIN_ONSET_CONTRAST = 0.004;
/** 归一化自相关峰低于这个值，说明没有可重复的能量模式，不猜。 */
const MIN_PEAK = 0.005;
/** 去趋势窗口半径（帧）：0.25 秒，压掉整首歌的响度起伏，保留逐个拍点。 */
const DETREND_RADIUS = 25;
/** 视为同一个峰/八度关系的频率容差（八度单位）。 */
const OCTAVE_TOLERANCE = 0.12;

const round1 = (value: number): number => Math.round(value * 10) / 10;
const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

/** 每帧的 RMS；顺便算出整段的 RMS，静音在 FFT/自相关之前就挡掉。 */
const frameRms = (samples: Float32Array, frameSize: number, hopSize: number): { rms: Float64Array; overall: number; dynamicRange: number } => {
    const count = Math.floor((samples.length - frameSize) / hopSize) + 1;
    const rms = new Float64Array(Math.max(0, count));
    let totalSquared = 0;
    let loudest = 0;
    let quietest = Number.POSITIVE_INFINITY;
    for (let frame = 0; frame < count; frame += 1) {
        const start = frame * hopSize;
        let sum = 0;
        for (let index = start; index < start + frameSize; index += 1) {
            const value = samples[index];
            sum += value * value;
        }
        totalSquared += sum;
        const value = Math.sqrt(sum / frameSize);
        rms[frame] = value;
        if (value > loudest) loudest = value;
        if (value < quietest) quietest = value;
    }
    const dynamicRange = loudest > 0 ? (loudest - quietest) / loudest : 0;
    return { rms, overall: Math.sqrt(totalSquared / Math.max(1, samples.length)), dynamicRange };
};

/**
 * 能量的对数差分，只留变大的那一半：一次起音是 level 跳上去，衰减是慢慢掉下来，
 * 只看正向差分，衰减段的形状就不会把周期性搅浑。
 */
const onsetNovelty = (rms: Float64Array): Float64Array => {
    const level = new Float64Array(rms.length);
    for (let index = 0; index < rms.length; index += 1) level[index] = Math.log(rms[index] + 1e-7);
    const novelty = new Float64Array(rms.length);
    for (let index = 1; index < rms.length; index += 1) novelty[index] = Math.max(0, level[index] - level[index - 1]);
    return novelty;
};

/** 减去滑窗均值：整首歌从安静到响的缓慢变化不该被当成 1 秒级的重复模式。 */
const detrend = (values: Float64Array, radius: number): Float64Array => {
    const count = values.length;
    const prefix = new Float64Array(count + 1);
    for (let index = 0; index < count; index += 1) prefix[index + 1] = prefix[index] + values[index];
    const out = new Float64Array(count);
    for (let index = 0; index < count; index += 1) {
        const low = Math.max(0, index - radius);
        const high = Math.min(count - 1, index + radius);
        out[index] = values[index] - (prefix[high + 1] - prefix[low]) / (high - low + 1);
    }
    return out;
};

/** 有偏归一化自相关：ac[lag] / ac[0]，重叠长度校正保证长 lag 不被样本数少而压低。 */
const autocorrelation = (values: Float64Array, maxLag: number): Float64Array => {
    const count = values.length;
    const ac = new Float64Array(maxLag + 1);
    for (let lag = 0; lag <= maxLag; lag += 1) {
        let sum = 0;
        for (let index = 0; index + lag < count; index += 1) sum += values[index] * values[index + lag];
        ac[lag] = count > lag ? sum / (count - lag) : 0;
    }
    const zero = ac[0];
    if (!(zero > 0)) return ac.fill(0);
    for (let lag = 0; lag <= maxLag; lag += 1) ac[lag] /= zero;
    return ac;
};

/** 整数 lag 附近的抛物线插值：把 ±1.2 BPM 的量化误差削掉。 */
const peakAt = (ac: Float64Array, index: number): { value: number; offset: number } => {
    const last = ac.length - 1;
    const at = Math.max(0, Math.min(last, index));
    if (at === 0 || at === last) return { value: ac[at], offset: 0 };
    const left = ac[at - 1];
    const center = ac[at];
    const right = ac[at + 1];
    const denominator = left - 2 * center + right;
    if (Math.abs(denominator) < 1e-12) return { value: center, offset: 0 };
    const offset = Math.max(-0.5, Math.min(0.5, (0.5 * (left - right)) / denominator));
    return { value: center - 0.25 * (left - right) * offset, offset };
};

/** bpm 与主候选是不是八度关系：同一个峰的两肩（±12%）不算「第二候选」。 */
const isOctaveRelated = (bpm: number, reference: number): boolean => {
    if (!(bpm > 0) || !(reference > 0)) return true;
    const octaves = Math.log2(bpm / reference);
    return Math.abs(octaves - Math.round(octaves)) < OCTAVE_TOLERANCE;
};

interface Candidate {
    lag: number;
    bpm: number;
    strength: number;
}

/**
 * 估算一段 16 kHz 单声道 PCM 的 BPM。
 *
 * null = 不猜：样本短于 30 秒、静音、或者能量包络里根本没有可重复的峰。
 * 置信度低（< 0.3）时应当照常显示数值但标为不可信，而不是当成 0。
 */
export const detectTempo = (samples: Float32Array, sampleRate = 16000, options: TempoOptions = {}): TempoEstimate | null => {
    const minSeconds = options.minSeconds ?? 30;
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) return null;
    if (!(samples.length >= sampleRate * minSeconds)) return null;

    const frameSize = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
    const hopSize = Math.max(1, Math.round(sampleRate * HOP_SECONDS));
    if (samples.length < frameSize * 4) return null;
    const hopSeconds = hopSize / sampleRate;

    const { rms, overall, dynamicRange } = frameRms(samples, frameSize, hopSize);
    if (rms.length < 8 || overall < MIN_RMS) return null;
    // 平稳的持续音（长音、drone、test tone）RMS 几乎不动，自相关会从数值毛刺里读出假的周期性。
    // 拍点意味着能量在 40 ms 尺度上起落，动态范围小于 0.5% 就不是节拍。
    if (dynamicRange < MIN_DYNAMIC_RANGE) return null;

    const minLag = Math.max(1, Math.round(60 / MAX_BPM / hopSeconds));
    const maxLag = Math.round(60 / MIN_BPM / hopSeconds);
    if (maxLag <= minLag + 2) return null;

    const envelope = detrend(onsetNovelty(rms), DETREND_RADIUS);
    // 起音的对数能量跳变要够大：持续音的 RMS 抖动（帧与波形不同相）只有千分之几，底鼓/军鼓是
    // 几十个百分点。平均值低于这个门槛就当「没有起音」，不要从数值毛刺里读出一个 BPM。
    let positiveSum = 0;
    let positiveCount = 0;
    for (let index = 0; index < envelope.length; index += 1) {
        if (envelope[index] > 0) {
            positiveSum += envelope[index];
            positiveCount += 1;
        }
    }
    if (positiveCount === 0 || positiveSum / positiveCount < MIN_ONSET_CONTRAST) return null;
    const ac = autocorrelation(envelope, maxLag);

    let bestIndex = minLag;
    for (let lag = minLag + 1; lag <= maxLag; lag += 1) {
        if (ac[lag] > ac[bestIndex]) bestIndex = lag;
    }

    // 半拍/双拍：同一个拍速的 2× 与 0.5× 在自相关上同样是峰。先取「候选」，再裁决。
    const candidateIndices = new Set<number>([bestIndex]);
    const double = bestIndex * 2;
    const half = Math.round(bestIndex / 2);
    if (double <= maxLag && double >= minLag) candidateIndices.add(double);
    if (half >= minLag && half <= maxLag) candidateIndices.add(half);
    const candidates: Candidate[] = [];
    for (const index of candidateIndices) {
        const peak = peakAt(ac, index);
        candidates.push({
            lag: index + peak.offset,
            bpm: 60 / ((index + peak.offset) * hopSeconds),
            strength: peak.value,
        });
    }
    // 搜索区间的两个端点（正好 60 / 200 BPM 附近）会因为插值把 bpm 推出范围，
    // 那不是「没有拍」，只是这一档被判到了边界上；剔除后从合法候选里再选。
    const usable = candidates.filter(candidate => candidate.bpm >= MIN_BPM && candidate.bpm <= MAX_BPM);
    if (usable.length === 0) return null;
    const strongest = Math.max(...usable.map(candidate => candidate.strength));
    const tied = usable.filter(candidate => candidate.strength >= strongest * OCTAVE_TIE_RATIO);
    const preferred = tied.filter(candidate => candidate.bpm >= PREFERRED_LOW && candidate.bpm <= PREFERRED_HIGH);
    const pickFrom = preferred.length ? preferred : tied;
    let chosen = pickFrom[0];
    for (const candidate of pickFrom) {
        const better = preferred.length
            ? Math.abs(Math.log2(candidate.bpm / PREFERRED_BPM)) < Math.abs(Math.log2(chosen.bpm / PREFERRED_BPM))
            : candidate.strength > chosen.strength;
        if (better) chosen = candidate;
    }

    // 第二候选：与主候选不是八度关系的峰里最强的那个。同拍速的邻肩不算。
    let runnerUp = 0;
    for (let lag = minLag; lag <= maxLag; lag += 1) {
        const bpm = 60 / (lag * hopSeconds);
        if (isOctaveRelated(bpm, chosen.bpm)) continue;
        if (ac[lag] > runnerUp) runnerUp = ac[lag];
    }

    const peak = Math.max(0, Math.min(1, chosen.strength));
    if (peak < MIN_PEAK) return null;
    const contrast = clamp01((peak - runnerUp) / Math.max(peak, 1e-9));
    const confidence = clamp01(peak) * (0.35 + 0.65 * contrast);

    const bpm = chosen.bpm;
    if (!Number.isFinite(bpm) || bpm < MIN_BPM - 1 || bpm > MAX_BPM + 1) return null;
    return { bpm: round1(bpm), confidence: round3(confidence) };
};
