// src/components/audio-workspace/inspect/spectrumMeterMath.ts
// 实时频谱卡片的纯算术：Peak Hold 与长期平均线。不碰 DOM，Node 单测直接覆盖。
// 柱高是 0..255 的字节标度，对应 -100..0 dBFS；所以 30 dB/s 的衰减 = 76.5 units/s。

/** 峰值到达后保持不变的时间（秒）。 */
export const PEAK_HOLD_SEC = 0.5;
/** Peak Hold 结束后每秒回落的 dB 数。 */
export const PEAK_DECAY_DB_PER_SEC = 30;
/** 同上，换成 0..255 的字节标度。 */
export const PEAK_DECAY_UNITS_PER_SEC = (255 * PEAK_DECAY_DB_PER_SEC) / 100;
/** 长期平均线的时间常数（秒）。 */
export const AVERAGE_TAU_SEC = 3;
/** 单帧最多按这么多秒做衰减，标签页切回来时不至于一帧掉到 0。 */
const MAX_FRAME_DT_SEC = 0.25;

export interface SpectrumMeterState {
    /** 每段的峰值（字节标度）。 */
    readonly peak: Float32Array;
    /** 每段峰值保持到什么时候（秒，与传入的 timeSec 同一时钟）。 */
    readonly holdUntil: Float32Array;
    /** 每段的指数滑动平均（字节标度）。 */
    readonly average: Float32Array;
    /** 上一帧的时间；null 表示刚开始，第一帧直接把均值设成当前值。 */
    lastTime: number | null;
}

export const createSpectrumMeter = (bandCount: number): SpectrumMeterState => ({
    peak: new Float32Array(bandCount),
    holdUntil: new Float32Array(bandCount),
    average: new Float32Array(bandCount),
    lastTime: null,
});

export const resetSpectrumMeter = (state: SpectrumMeterState): void => {
    state.peak.fill(0);
    state.holdUntil.fill(0);
    state.average.fill(0);
    state.lastTime = null;
};

/**
 * 推进一步：峰值的 attack 立即跟上，hold 期间不下落，hold 结束后按时间线性衰减，
 * 均值按 `alpha = 1 - exp(-dt / 3s)` 做指数滑动平均。
 */
export const advanceSpectrumMeter = (
    state: SpectrumMeterState,
    values: ArrayLike<number>,
    timeSec: number,
): void => {
    const count = state.peak.length;
    const previousTime = state.lastTime;
    const first = previousTime === null;
    const dt = first ? 0 : Math.min(MAX_FRAME_DT_SEC, Math.max(0, timeSec - previousTime));
    const alpha = first ? 1 : 1 - Math.exp(-dt / AVERAGE_TAU_SEC);
    const previous = previousTime ?? timeSec;
    for (let index = 0; index < count; index += 1) {
        const value = values[index] ?? 0;
        if (value >= state.peak[index]) {
            state.peak[index] = value;
            state.holdUntil[index] = timeSec + PEAK_HOLD_SEC;
        } else {
            const decayFrom = Math.max(previous, state.holdUntil[index]);
            const decaySec = Math.max(0, timeSec - decayFrom);
            if (decaySec > 0) {
                state.peak[index] = Math.max(value, state.peak[index] - PEAK_DECAY_UNITS_PER_SEC * decaySec);
            }
        }
        state.average[index] += (value - state.average[index]) * alpha;
    }
    state.lastTime = timeSec;
};
