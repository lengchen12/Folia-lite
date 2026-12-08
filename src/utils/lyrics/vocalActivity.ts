/**
 * 行尾收尾：LRC 只告诉我们「下一行什么时候开始」，从来没说「这一行什么时候唱完」。
 * 把窗口右端当成行尾，会让整行按 1.7 倍拉伸（8 首参照实测），而窗口里的空白越长、
 * 行内每个字被推得越晚。这里用人声轨的能量包络找「最后一个还有声音的帧」，
 * 作为这一行真正的结束点。
 *
 * 两个纯函数，都不碰 I/O：
 *  - `buildVocalEnvelope`：44.1 kHz 人声 PCM → 20 ms 帧 / 5 ms hop 的归一化能量包络；
 *  - `trimLineEnd`：在 [行首, 原窗口右端] 里找收尾点，收得不够多就返回 null（不动）。
 *
 * 归一化用该曲自己的分位数（p20 当静音底、p90 当满量程），所以不需要任何绝对阈值，
 * 也不受录制电平影响。不要拿 `wordOnsets` 的起音点当尺子：那个检测器每秒会报十几个起音，
 * 用它数「唱到哪」会一路数到窗口末尾。
 */

/** 帧长（秒）。20 ms 足够覆盖一个字的能量变化，又不会把字间停顿抹平。 */
export const VOCAL_FRAME_SECONDS = 0.02;

/** 帧移（秒）。5 ms 的话，收尾点的时间分辨率就是一个字的零头。 */
export const VOCAL_HOP_SECONDS = 0.005;

/** 「有声」的归一化阈值：0 是静音底、1 是满量程。0.22 大约等于比底噪高 1/4 满量程。 */
export const VOCAL_ACTIVITY_LEVEL = 0.22;

/** 收得比这还少（0.15 s）就不算收尾，避免把正常唱满的行削掉一点点。 */
export const MIN_LINE_TRIM_SECONDS = 0.12;
/**
 * 收尾阈值相对「这一行自己的峰值」的比例。整首的静音底只能说明「全曲最安静的地方有多安静」，
 * 句间的混响与串音往往比它响得多，用整首的绝对阈值会把它们全当成人声；相对峰值就只看「跟这句话
 * 比还有没有在唱」。0.35 ≈ −9 dB，副歌串音通常在这条线以下。
 */
export const LINE_TRIM_PEAK_RATIO = 0.35;
/** 「还在唱」至少得持续这么久，单帧的混响尖峰不算。 */
export const MIN_VOICED_RUN_SECONDS = 0.12;

/** 收尾点至少要离行首这么远，否则宁可不动。 */
export const MIN_LINE_ROOM_SECONDS = 0.1;

/** 找行首人声时，只在行起点前后这么大范围里看（秒）。 */
export const LINE_START_ONSET_RADIUS = 0.7;

/** 行首与最近人声起音差到这个量级才提示：200 ms 以内听感上还是同一句。 */
export const LINE_START_DRIFT_SECONDS = 0.2;

export interface VocalEnvelope {
    /** 帧移（秒）。 */
    readonly hop: number;
    /** 帧长（秒）。 */
    readonly frame: number;
    /** 每帧的归一化能量，0 = 静音底，1 = 该曲的满量程。 */
    readonly levels: Float32Array;
    /** 最后一个可用帧覆盖到的时间（秒）。 */
    readonly duration: number;
}

const percentile = (sorted: Float32Array, ratio: number): number => {
    if (sorted.length === 0) return 0;
    const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(ratio * (sorted.length - 1))));
    return sorted[index];
};

/**
 * 从人声 PCM 算归一化能量包络。样本太短（少于 20 帧）时返回 null——没有足够上下文，
 * 分位数阈值会不可靠。
 */
export const buildVocalEnvelope = (
    samples: Float32Array,
    sampleRate: number,
): VocalEnvelope | null => {
    if (sampleRate <= 0) return null;
    const frameLength = Math.max(1, Math.round(sampleRate * VOCAL_FRAME_SECONDS));
    const hopLength = Math.max(1, Math.round(sampleRate * VOCAL_HOP_SECONDS));
    const count = samples.length >= frameLength ? Math.floor((samples.length - frameLength) / hopLength) + 1 : 0;
    if (count < 20) return null;

    const raw = new Float32Array(count);
    for (let frame = 0; frame < count; frame += 1) {
        const start = frame * hopLength;
        let sum = 0;
        for (let index = 0; index < frameLength; index += 1) {
            const value = samples[start + index];
            sum += value * value;
        }
        raw[frame] = Math.sqrt(sum / frameLength);
    }

    // 3 帧滑动平均：单个字的收尾、气声、齿音都会让单帧能量跳一下，平均之后边界才稳。
    const smoothed = new Float32Array(count);
    for (let frame = 0; frame < count; frame += 1) {
        const from = Math.max(0, frame - 1);
        const to = Math.min(count - 1, frame + 1);
        let sum = 0;
        for (let index = from; index <= to; index += 1) sum += raw[index];
        smoothed[frame] = sum / (to - from + 1);
    }

    const sorted = Float32Array.from(smoothed).sort();
    const floor = percentile(sorted, 0.2);
    const ceiling = percentile(sorted, 0.9);
    const span = Math.max(1e-6, ceiling - floor);
    const levels = new Float32Array(count);
    for (let frame = 0; frame < count; frame += 1) {
        levels[frame] = Math.min(1, Math.max(0, (smoothed[frame] - floor) / span));
    }

    return {
        hop: hopLength / sampleRate,
        frame: frameLength / sampleRate,
        levels,
        duration: (count - 1) * (hopLength / sampleRate) + frameLength / sampleRate,
    };
};

/**
 * 在 `[from, to]` 里找最后一个「有声」帧，返回它覆盖到的结束时间（秒）。没有就返回 null。
 */
export const lastVocalEnd = (
    envelope: VocalEnvelope,
    from: number,
    to: number,
): number | null => {
    const lastIndex = Math.min(
        envelope.levels.length - 1,
        Math.floor(Math.max(0, to - envelope.frame) / envelope.hop),
    );
    const firstIndex = Math.max(0, Math.ceil(from / envelope.hop));
    for (let frame = lastIndex; frame >= firstIndex; frame -= 1) {
        if (envelope.levels[frame] >= VOCAL_ACTIVITY_LEVEL) {
            return frame * envelope.hop + envelope.frame;
        }
    }
    return null;
};

/**
 * 把一行的时间窗口右端收到「真正唱完」的位置。返回 null 表示不该动：
 * 没有声音、收得太少、或者窗口本来就已经贴紧。调用方负责保证收尾后还装得下这一行的字。
 */
/** 一行窗口里「跟这句话自己的响度比仍然算在唱」的阈值（p95 峰值 × {@link LINE_TRIM_PEAK_RATIO}）。 */
const lineTrimThreshold = (envelope: VocalEnvelope, firstIndex: number, lastIndex: number): number => {
    const window: number[] = [];
    for (let frame = firstIndex; frame <= lastIndex; frame += 1) {
        window.push(envelope.levels[frame]);
    }
    window.sort((left, right) => left - right);
    const peak = window.length > 0 ? window[Math.floor((window.length - 1) * 0.95)] : 0;
    return Math.max(VOCAL_ACTIVITY_LEVEL, peak * LINE_TRIM_PEAK_RATIO);
};

/**
 * 从窗口尾部往前找最后一段「持续有声」的末尾：至少 {@link MIN_VOICED_RUN_SECONDS} 的窗口里 70% 帧过阈。
 * 单帧尖峰（混响、串音、齿音）不算，这样句间停顿才能真正把行尾收回来。
 */
const sustainedVocalEnd = (
    envelope: VocalEnvelope,
    from: number,
    to: number,
    threshold: number,
): number | null => {
    const { hop, frame: frameSeconds, levels } = envelope;
    const lastIndex = Math.min(levels.length - 1, Math.floor(Math.max(0, to - frameSeconds) / hop));
    const firstIndex = Math.max(0, Math.ceil(from / hop));
    if (lastIndex < firstIndex) return null;
    const need = Math.max(1, Math.round(MIN_VOICED_RUN_SECONDS / hop));
    for (let frame = lastIndex; frame >= firstIndex; frame -= 1) {
        if (levels[frame] < threshold) continue;
        const begin = Math.max(firstIndex, frame - need + 1);
        let voiced = 0;
        for (let index = begin; index <= frame; index += 1) {
            if (levels[index] >= threshold) voiced += 1;
        }
        if (voiced >= (frame - begin + 1) * 0.7) return frame * hop + frameSeconds;
    }
    return null;
};

export const trimLineEnd = (
    envelope: VocalEnvelope,
    from: number,
    to: number,
): number | null => {
    if (!(to > from)) return null;
    const lastIndex = Math.min(
        envelope.levels.length - 1,
        Math.floor(Math.max(0, to - envelope.frame) / envelope.hop),
    );
    const firstIndex = Math.max(0, Math.ceil(from / envelope.hop));
    if (lastIndex < firstIndex) return null;
    const threshold = lineTrimThreshold(envelope, firstIndex, lastIndex);
    const sungEnd = sustainedVocalEnd(envelope, from, to, threshold);
    if (sungEnd === null) return null;
    if (sungEnd - from < MIN_LINE_ROOM_SECONDS) return null;
    if (to - sungEnd <= MIN_LINE_TRIM_SECONDS) return null;
    // 收尾点不会超过原窗口：`lastVocalEnd` 最多落在窗口内。
    return Math.min(to, sungEnd);
};

/**
 * 人声起音：能量从阈值下升到阈值上的那一帧。连续发声中间不会报，所以它是「这一句从哪开始」
 * 的候选，而不是「哪里有声音」。只用来和歌词行首对账，不用它改任何时间。
 */
export const vocalOnsets = (
    envelope: VocalEnvelope,
    from: number,
    to: number,
): number[] => {
    const onsets: number[] = [];
    const first = Math.max(3, Math.ceil(from / envelope.hop));
    const last = Math.min(envelope.levels.length - 1, Math.floor(Math.max(0, to) / envelope.hop));
    for (let frame = first; frame <= last; frame += 1) {
        if (envelope.levels[frame] < VOCAL_ACTIVITY_LEVEL) continue;
        if (
            envelope.levels[frame - 1] >= VOCAL_ACTIVITY_LEVEL
            || envelope.levels[frame - 2] >= VOCAL_ACTIVITY_LEVEL
            || envelope.levels[frame - 3] >= VOCAL_ACTIVITY_LEVEL
        ) continue;
        onsets.push(frame * envelope.hop);
    }
    return onsets;
};

export interface VocalSpan {
    /** 第一帧有声的起点（秒）。 */
    start: number;
    /** 最后一帧有声的结束（秒）。 */
    end: number;
}

/**
 * 整首歌「真正在唱」的区间：从第一帧有声到最后一帧有声。前奏、尾奏、纯器乐段里本来就唱不到的
 * 歌词行不是失败，只是不在人声范围里——用它把这些行摘出对齐目标（2026-12-03，P2）。
 *
 * 中间的静音段（间奏、长换气）不切分：调用方只看 span 的两端，起点必须落在「第一段人声」。
 * 2026-12-04 修：原来每遇到 >1.2 s 静音就把 start 挪到下一段起点，一首有间奏的歌会把主歌整段
 * 判成 unsung——而且 `wordTimingRun` 的分母跟着缩小，覆盖率仍然报 ok，失败是静默的。
 */
export const singingSpan = (envelope: VocalEnvelope): VocalSpan | null => {
    let start: number | null = null;
    let end: number | null = null;
    for (let frame = 0; frame < envelope.levels.length; frame += 1) {
        if (envelope.levels[frame] < VOCAL_ACTIVITY_LEVEL) continue;
        if (start === null) start = frame * envelope.hop;
        end = frame * envelope.hop + envelope.frame;
    }
    return start === null || end === null ? null : { start, end };
};

/** 整首偏移估计时，一行行首向外找起音的半径：两秒足够覆盖「抓轨对不齐」的量级。 */
export const SHEET_OFFSET_RADIUS_SECONDS = 2;
/** 中位偏差小于它就不动手：几十毫秒的错位听不出来，动了反而可能更差。 */
export const SHEET_OFFSET_MIN_SECONDS = 0.25;
/** 中位偏差的 IQR 大于它，说明不是「整首平移」而是局部乱，整首平移救不了。 */
export const SHEET_OFFSET_MAX_SPREAD_SECONDS = 0.6;

export interface SheetOffset {
    /** 正数：唱得比歌词晚，歌词表该整体往后挪。 */
    seconds: number;
    /** 参与估计的行数。 */
    lines: number;
    /** 偏差的四分位距，越小越像「整首平移」。 */
    spread: number;
}

/** 在一组排好序的秒数里取分位（与 `percentile` 同名会撞，故另起一个）。 */
const sharePercentile = (sorted: ReadonlyArray<number>, share: number): number => {
    if (sorted.length === 0) return 0;
    const at = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * share)));
    return sorted[at];
};

/**
 * 歌词表的行首与人声起音是不是「整首都错开」。
 *
 * 抓轨对不齐、歌词来自另一版母带、LRC 整体偏移，都会让每一行都晚/早差不多的量。这种错
 * 逐行手调是治不完的（用户原话：用桶分类，不要逐首 steel tuning），所以这里只回答
 * 「整首要不要平移、平多少」，局部抖动交给别的证据。
 *
 * 判据三条，缺一不动：参与行数够（≥8 行且 ≥60% 的行能找到起音）、中位偏差 ≥0.25 s、
 * 偏差的 IQR ≤0.6 s（说明大家错得一样多，是平移而不是乱）。
 */
export const estimateSheetOffset = (
    lines: ReadonlyArray<{ startTime: number; endTime: number }>,
    envelope: VocalEnvelope,
): SheetOffset | null => {
    const deltas: number[] = [];
    lines.forEach(line => {
        if (!(line.endTime > line.startTime)) return;
        const onset = nearestVocalOnset(envelope, line.startTime, SHEET_OFFSET_RADIUS_SECONDS);
        if (onset === null) return;
        deltas.push(onset - line.startTime);
    });
    if (deltas.length < 8 || deltas.length < lines.length * 0.6) return null;
    deltas.sort((left, right) => left - right);
    const median = sharePercentile(deltas, 0.5);
    if (Math.abs(median) < SHEET_OFFSET_MIN_SECONDS) return null;
    const spread = sharePercentile(deltas, 0.75) - sharePercentile(deltas, 0.25);
    if (spread > SHEET_OFFSET_MAX_SPREAD_SECONDS) return null;
    return { seconds: median, lines: deltas.length, spread };
};

/** 离 `at` 最近的人声起音；`radius` 内没有就返回 null。 */
export const nearestVocalOnset = (
    envelope: VocalEnvelope,
    at: number,
    radius: number = LINE_START_ONSET_RADIUS,
): number | null => {
    if (!Number.isFinite(at)) return null;
    let best: number | null = null;
    for (const candidate of vocalOnsets(envelope, at - radius, at + radius)) {
        if (best === null || Math.abs(candidate - at) < Math.abs(best - at)) best = candidate;
    }
    return best;
};

