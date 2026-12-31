'use strict';

// 十段 HiFi 均衡器：参数校验与 mpv 的 lavfi af 串生成。纯函数，不碰进程。

const EQ_FREQUENCIES = Object.freeze([31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
const EQ_BAND_COUNT = EQ_FREQUENCIES.length;
const EQ_GAIN_MIN = -12;
const EQ_GAIN_MAX = 12;
const PREAMP_MIN_DB = -24;
const PREAMP_MAX_DB = 0;
// 低于半个最小步进的变化听不出来，不值得重开滤镜链。
const EQ_ACTIVE_THRESHOLD = 0.05;

const defaultEqualizer = () => ({ enabled: false, gains: new Array(EQ_BAND_COUNT).fill(0), preampDb: 0 });
const copyEqualizer = value => ({ enabled: value.enabled, gains: [...value.gains], preampDb: value.preampDb });

/** HifiEqualizerConfig 的校验；不合格时为 null。返回的是只含已知字段的副本。 */
const validateEqualizerConfig = value => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    if (typeof value.enabled !== 'boolean') return null;
    if (!Array.isArray(value.gains) || value.gains.length !== EQ_BAND_COUNT) return null;
    const gains = [];
    for (const gain of value.gains) {
        if (typeof gain !== 'number' || !Number.isFinite(gain)) return null;
        if (gain < EQ_GAIN_MIN || gain > EQ_GAIN_MAX) return null;
        gains.push(gain);
    }
    let preampDb = 0;
    if (value.preampDb !== undefined) {
        if (typeof value.preampDb !== 'number' || !Number.isFinite(value.preampDb)) return null;
        preampDb = Math.round(Math.max(PREAMP_MIN_DB, Math.min(PREAMP_MAX_DB, value.preampDb)) * 10) / 10;
    }
    return { enabled: value.enabled, gains, preampDb };
};

/**
 * 运行期配置的归一化：undefined 沿用 previous；null 或非法也沿用 previous（没有可沿用的就用关闭的平直配置）；
 * 合法值返回副本。
 */
const normalizeEqualizerConfig = (value, previous) => {
    const previousValid = previous === null || previous === undefined ? null : validateEqualizerConfig(previous);
    if (value === undefined) return copyEqualizer(previousValid ?? defaultEqualizer());
    if (value === null) return copyEqualizer(previousValid ?? defaultEqualizer());
    const valid = validateEqualizerConfig(value);
    if (valid) return valid;
    return copyEqualizer(previousValid ?? defaultEqualizer());
};

/** 均衡器是否真的会改变声音：开着且至少一段或预增益明显偏离平直。 */
const isEqualizerActive = eq => {
    const valid = eq === null || eq === undefined ? null : validateEqualizerConfig(eq);
    if (!valid || valid.enabled !== true) return false;
    return valid.preampDb < -EQ_ACTIVE_THRESHOLD || valid.gains.some(gain => Math.abs(gain) > EQ_ACTIVE_THRESHOLD);
};

const shortGain = gain => String(Number(gain.toFixed(2)));

/**
 * 生成 mpv 的 af 值：`lavfi=[lowshelf=...,equalizer=...,highshelf=...]`。关闭、静音或全平直时为 ''。
 * 0 增益的段省略，避免给 mpv 塞一串空转的滤镜；每段显式 precision=f64，避免 192 kHz 低频段在 FLTP
 * 输入下走单精度递归累积出 0.5–0.7 dB 误差（见 docs/plans/hifi-equalizer-p0.md）。
 */
const buildEqualizerAf = eq => {
    if (!isEqualizerActive(eq)) return '';
    const { gains, preampDb } = validateEqualizerConfig(eq);
    const segments = [];
    if (preampDb < -EQ_ACTIVE_THRESHOLD) segments.push(`volume=${shortGain(preampDb)}dB:precision=double`);
    for (let index = 0; index < EQ_BAND_COUNT; index += 1) {
        const gain = Number(gains[index].toFixed(2));
        if (gain === 0) continue;
        const frequency = EQ_FREQUENCIES[index];
        const value = shortGain(gains[index]);
        if (index === 0) segments.push(`lowshelf=f=${frequency}:g=${value}:t=s:w=1:precision=f64`);
        else if (index === EQ_BAND_COUNT - 1) segments.push(`highshelf=f=${frequency}:g=${value}:t=s:w=1:precision=f64`);
        else segments.push(`equalizer=f=${frequency}:t=q:w=1.4:g=${value}:precision=f64`);
    }
    if (segments.length === 0) return '';
    return `lavfi=[${segments.join(',')}]`;
};

module.exports = {
    EQ_FREQUENCIES,
    PREAMP_MIN_DB,
    PREAMP_MAX_DB,
    validateEqualizerConfig,
    normalizeEqualizerConfig,
    isEqualizerActive,
    buildEqualizerAf,
};
