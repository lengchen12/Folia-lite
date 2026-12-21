import { chartBandEdges, type SpectrumBandEdge } from '../../../utils/spectrumBands';

// src/components/audio-workspace/inspect/bandEnergy.ts
// 「看这首」六频带能量的纯算术：把 64 条对数频段按真实频率重叠比例拆进 6 个固定频带。
// 输入是 bands 的 0..255 字节（0 = −100 dB，255 = 0 dB）；输出每组瞬时 dB、线性占比、3 秒慢平均。
// 无 DOM / 无 store 访问，Node 可直接测。逐帧只算数，不持有任何 React 状态。

export const ENERGY_BAND_MIN_DB = -100;
export const ENERGY_BAND_MAX_DB = 0;
/** 与实时频谱的长期平均线同常数：3 秒时间常数。 */
export const ENERGY_AVERAGE_SECONDS = 3;

export interface EnergyBandDef {
    id: EnergyBandId;
    minHz: number;
    maxHz: number;
}

export type EnergyBandId = 'sub' | 'bass' | 'lowMid' | 'mid' | 'highMid' | 'high';

export const ENERGY_BANDS: readonly EnergyBandDef[] = [
    { id: 'sub', minHz: 20, maxHz: 60 },
    { id: 'bass', minHz: 60, maxHz: 250 },
    { id: 'lowMid', minHz: 250, maxHz: 500 },
    { id: 'mid', minHz: 500, maxHz: 2000 },
    { id: 'highMid', minHz: 2000, maxHz: 6000 },
    { id: 'high', minHz: 6000, maxHz: 16000 },
];

/** 一组权重：只列出与该频带重叠的 64 段下标，权重之和为 1。 */
export interface EnergyBandWeights {
    def: EnergyBandDef;
    indices: number[];
    weights: number[];
}

const roundWeight = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * 把每个频带与 64 段边界的重叠 Hz 长度归一成权重（重叠比例，和为 1）。
 * 段边界与频带边界不必对齐：跨越边界的段按重叠长度拆给相邻两组。
 */
export const energyBandWeights = (edges: readonly SpectrumBandEdge[] = chartBandEdges()): EnergyBandWeights[] => (
    ENERGY_BANDS.map(def => {
        const indices: number[] = [];
        const raw: number[] = [];
        let total = 0;
        for (let index = 0; index < edges.length; index += 1) {
            const edge = edges[index];
            const overlap = Math.max(0, Math.min(def.maxHz, edge.toHz) - Math.max(def.minHz, edge.fromHz));
            if (overlap <= 0) continue;
            indices.push(index);
            raw.push(overlap);
            total += overlap;
        }
        const weights = total > 0 ? raw.map(overlap => roundWeight(overlap / total)) : [];
        return { def, indices, weights };
    })
);

const clampByte = (value: number): number => Math.max(0, Math.min(255, Number.isFinite(value) ? value : 0));

/** 段字节 → dB（0 → −100，255 → 0，与实时频谱同一标度）。 */
export const spectrumByteToDb = (byte: number): number => (
    ENERGY_BAND_MIN_DB + (clampByte(byte) / 255) * (ENERGY_BAND_MAX_DB - ENERGY_BAND_MIN_DB)
);

/** 段字节 → 线性能量。0 字节视为 0（静音），其余为 10^(dB/10)。 */
export const spectrumByteToLinear = (byte: number): number => {
    const value = clampByte(byte);
    if (value <= 0) return 0;
    return Math.pow(10, spectrumByteToDb(value) / 10);
};

/** 线性能量 → dB，带 −100..0 的上下限（线性 0 记为 −100）。 */
export const linearToDb = (linear: number): number => {
    if (!(linear > 0) || !Number.isFinite(linear)) return ENERGY_BAND_MIN_DB;
    return Math.max(ENERGY_BAND_MIN_DB, Math.min(ENERGY_BAND_MAX_DB, 10 * Math.log10(linear)));
};

/** 每个频带本帧的线性能量（Σ 权重 × 段的线性能量）。 */
export const bandLinearEnergies = (
    bands: ArrayLike<number>,
    weights: readonly EnergyBandWeights[] = energyBandWeights(),
): Float32Array => {
    const out = new Float32Array(weights.length);
    for (let group = 0; group < weights.length; group += 1) {
        const entry = weights[group];
        let sum = 0;
        for (let slot = 0; slot < entry.indices.length; slot += 1) {
            const byte = bands[entry.indices[slot]] ?? 0;
            sum += entry.weights[slot] * spectrumByteToLinear(byte);
        }
        out[group] = sum;
    }
    return out;
};

export interface EnergyBandReading {
    id: EnergyBandId;
    /** 瞬时电平（dB，−100..0）。 */
    db: number;
    /** 所有频带线性能量之和；静音时全 0。 */
    share: number;
    /** 3 秒指数平均后的电平（dB）。 */
    averageDb: number;
    /** 慢平均能量的占比（细线标记）。 */
    averageShare: number;
}

/** 逐帧平滑状态：每组一条线性 EMA，时间用 performance.now()/1000 的秒。 */
export interface EnergyMeterState {
    average: Float32Array;
    lastAt: number | null;
}

export const createEnergyMeter = (count = ENERGY_BANDS.length): EnergyMeterState => ({
    average: new Float32Array(count),
    lastAt: null,
});

export const resetEnergyMeter = (meter: EnergyMeterState, count = ENERGY_BANDS.length): void => {
    meter.average = new Float32Array(count);
    meter.lastAt = null;
};

/**
 * 吃一帧 bands，推进 EMA，返回六组的读数。首帧直接把平均设为当前值，避免从 0 爬升；
 * dt 用于 alpha = 1 − exp(−dt / 3 s)。纯函数对 meter 做原地更新（与实时频谱的 meter 同模式）。
 */
export const advanceEnergyMeter = (
    meter: EnergyMeterState,
    bands: ArrayLike<number>,
    nowSeconds: number,
    weights: readonly EnergyBandWeights[] = energyBandWeights(),
): EnergyBandReading[] => {
    const linear = bandLinearEnergies(bands, weights);
    const count = linear.length;
    if (meter.average.length !== count) meter.average = new Float32Array(count);
    const previous = meter.lastAt;
    const dt = previous === null ? 0 : Math.max(0, Math.min(5, nowSeconds - previous));
    const alpha = previous === null ? 1 : 1 - Math.exp(-dt / ENERGY_AVERAGE_SECONDS);
    meter.lastAt = nowSeconds;

    let total = 0;
    let averageTotal = 0;
    for (let index = 0; index < count; index += 1) {
        const value = linear[index];
        total += value;
        meter.average[index] += (value - meter.average[index]) * alpha;
        averageTotal += meter.average[index];
    }

    const readings: EnergyBandReading[] = [];
    for (let index = 0; index < count; index += 1) {
        const value = linear[index];
        const average = meter.average[index];
        readings.push({
            id: ENERGY_BANDS[index].id,
            db: linearToDb(value),
            share: total > 0 ? value / total : 0,
            averageDb: linearToDb(average),
            averageShare: averageTotal > 0 ? average / averageTotal : 0,
        });
    }
    return readings;
};
