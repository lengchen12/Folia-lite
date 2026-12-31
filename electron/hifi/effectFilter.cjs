'use strict';

// HiFi 原生效果链（Phase 1）：高/低通、宽度、压缩。
// 纯函数：校验配置、按实测映射生成 mpv lavfi 串，不碰进程。

const { buildEqualizerAf } = require('./equalizerFilter.cjs');
const { buildAudioGainAf } = require('./audioGainFilter.cjs');

const EFFECTS_EPSILON = 0.0005;
const EFFECTS_RANGES = Object.freeze({
    highpass: Object.freeze({ min: 20, max: 2000 }),
    lowpass: Object.freeze({ min: 500, max: 20000 }),
    width: Object.freeze({ min: 0, max: 2 }),
    punch: Object.freeze({ min: 0, max: 1 }),
});
const EFFECT_IDS = Object.freeze(Object.keys(EFFECTS_RANGES));

const defaultEffects = () => ({ enabled: false, highpass: 20, lowpass: 20000, width: 1, punch: 0 });
const copyEffects = value => ({
    enabled: value.enabled,
    highpass: value.highpass,
    lowpass: value.lowpass,
    width: value.width,
    punch: value.punch,
});

/** HifiEffectsConfig 的校验；不合格时为 null。返回只含已知字段的副本。 */
const validateEffectsConfig = value => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    if (typeof value.enabled !== 'boolean') return null;
    const result = { enabled: value.enabled };
    for (const id of EFFECT_IDS) {
        const number = value[id];
        if (typeof number !== 'number' || !Number.isFinite(number)) return null;
        const { min, max } = EFFECTS_RANGES[id];
        if (number < min || number > max) return null;
        result[id] = number;
    }
    return result;
};

/** 运行期配置归一化：undefined / null / 非法沿用 previous，没有可沿用的就用中性关闭值。 */
const normalizeEffectsConfig = (value, previous) => {
    const previousValid = previous === null || previous === undefined ? null : validateEffectsConfig(previous);
    if (value === undefined || value === null) return copyEffects(previousValid ?? defaultEffects());
    const valid = validateEffectsConfig(value);
    return valid ? valid : copyEffects(previousValid ?? defaultEffects());
};

const isHighpassActive = effects => effects.highpass > EFFECTS_RANGES.highpass.min + EFFECTS_EPSILON;
const isLowpassActive = effects => effects.lowpass < EFFECTS_RANGES.lowpass.max - EFFECTS_EPSILON;
const isWidthActive = effects => Math.abs(effects.width - 1) > EFFECTS_EPSILON;
const isPunchActive = effects => effects.punch > EFFECTS_EPSILON;

/** 效果链是否至少有一段实际会挂进 af。width 还要求当前曲目声道数是 2。 */
const isEffectsActive = (effects, channels) => {
    const valid = effects === null || effects === undefined ? null : validateEffectsConfig(effects);
    if (!valid || valid.enabled !== true) return false;
    return isHighpassActive(valid)
        || isLowpassActive(valid)
        || (isWidthActive(valid) && channels === 2)
        || isPunchActive(valid);
};

// P0 实测：FFmpeg highpass/lowpass 的 q 宽度参数要换算成 10^(Q_dB/20) 才和 Web Biquad Q=0.7 对齐（见 hifi-effects-p0.md）。
const BIQUAD_Q = 10 ** (0.7 / 20);
const shortNumber = (value, digits = 9) => String(Number(value.toFixed(digits)));

// P0 静态曲线拟合得到的 punch → acompressor 参数映射。FFmpeg 的 knee 是线性宽度（1–8），
// threshold 的实际压缩起点与 Web 不同，所以不能照抄 Web 的 dB 数值。
const PUNCH_MAX_KNEE = 8;
const punchThresholdDb = punch => (punch <= 0.25 ? 0 : -35.2 * (punch - 0.25));
const punchRatio = punch => 1 + 7 * punch;
const punchKneeLin = punch => Math.min(PUNCH_MAX_KNEE, 10 ** ((30 - 18 * punch) / 20));

// Chromium DynamicsCompressorNode 的隐式自动 makeup：
// full_range_gain = Saturate(1, k); makeup = (1 / full_range_gain) ^ 0.6。
// k 要满足拐点处静态曲线斜率等于 1/ratio；数值求根即可，避免照抄 Web 的 +punch*3 dB 造成响度偏差。
const dbToLin = db => 10 ** (db / 20);
const linToDb = value => 20 * Math.log10(value);
const chromeMakeupGain = punch => {
    if (punch <= 0) return 1;
    const thresholdDb = -6 - 26 * punch;
    const ratio = punchRatio(punch);
    const kneeDb = 30 - 18 * punch;
    const slope = 1 / ratio;
    const threshold = dbToLin(thresholdDb);
    const kneeThresholdDb = thresholdDb + kneeDb;
    const kneeThreshold = dbToLin(kneeThresholdDb);
    const kneeCurve = (x, k) => (x < threshold ? x : threshold + (1 - Math.exp(-k * (x - threshold))) / k);
    const saturate = (x, k) => (x < kneeThreshold
        ? kneeCurve(x, k)
        : dbToLin(linToDb(kneeCurve(kneeThreshold, k)) + slope * (linToDb(x) - kneeThresholdDb)));
    let low = 0.0001;
    let high = 10000;
    for (let i = 0; i < 60; i += 1) {
        const k = Math.sqrt(low * high);
        const x = kneeThreshold;
        const localSlope = (linToDb(kneeCurve(x * 1.001, k)) - linToDb(kneeCurve(x, k)))
            / (linToDb(x * 1.001) - linToDb(x));
        if (localSlope < slope) high = k;
        else low = k;
    }
    const k = Math.sqrt(low * high);
    // P0 实测修正：高 punch 时 FFmpeg 的 RMS 检测器比 Web 更早脱离压缩（整体偏响），
    // 中段 punch 在接近 0 dB 输入时又压得更深（静态曲线偏低）；两项合起来把静态曲线和
    // 典型素材响度都收进 1 dB 内。
    const dynamicFitDb = 0.35 * punch ** 3 - 0.15 * Math.sin(Math.PI * punch);
    return (1 / saturate(1, k)) ** 0.6 * 10 ** (-dynamicFitDb / 20);
};

// P0 动态测量：Web 的 release=180 ms 是四段折线；FFmpeg 是单指数。按 90% 回复时间对齐，
// 各档 punch 的 release 映射为 180 / 145 / 80 / 65 ms（.25 / .5 / .75 / 1）。
const punchReleaseMs = punch => {
    if (punch <= 0.25) return 180;
    if (punch <= 0.5) return Math.round(180 - 140 * (punch - 0.25));
    if (punch <= 0.75) return Math.round(145 - 260 * (punch - 0.5));
    return Math.round(80 - 60 * (punch - 0.75));
};

/**
 * 生成效果链的 lavfi 串（不含均衡器）：highpass → lowpass → width → punch。
 * 关闭、中性、或只有不适用当前声道的宽度时为 ''。
 */
const buildEffectsAf = (effects, channels) => {
    const valid = effects === null || effects === undefined ? null : validateEffectsConfig(effects);
    if (!valid || valid.enabled !== true) return '';
    const segments = [];
    const highpass = Number(valid.highpass.toFixed(2));
    const lowpass = Number(valid.lowpass.toFixed(2));
    const width = Number(valid.width.toFixed(4));
    const punch = Number(valid.punch.toFixed(4));
    if (isHighpassActive(valid)) {
        segments.push(`highpass=f=${shortNumber(highpass, 2)}:t=q:w=${shortNumber(BIQUAD_Q)}:precision=f64`);
    }
    if (isLowpassActive(valid)) {
        segments.push(`lowpass=f=${shortNumber(lowpass, 2)}:t=q:w=${shortNumber(BIQUAD_Q)}:precision=f64`);
    }
    if (isWidthActive(valid) && channels === 2) {
        const direct = (1 + width) / 2;
        const cross = (1 - width) / 2;
        segments.push(`pan=stereo|c0=${shortNumber(direct, 8)}*c0+${shortNumber(cross, 8)}*c1|c1=${shortNumber(cross, 8)}*c0+${shortNumber(direct, 8)}*c1`);
    }
    if (isPunchActive(valid)) {
        segments.push(
            `acompressor=threshold=${shortNumber(dbToLin(punchThresholdDb(punch)))}`
            + `:ratio=${shortNumber(punchRatio(punch), 4)}`
            // Web 的 attack 是 8 ms；P0 实测 FFmpeg 在参数 2 ms 时的 90% 建立时间才与 Web 对齐。
            + `:attack=${shortNumber(2, 2)}`
            + `:release=${punchReleaseMs(punch)}`
            + `:knee=${shortNumber(punchKneeLin(punch))}`
            + `:makeup=${shortNumber(chromeMakeupGain(punch))}`
            + ':detection=rms:link=maximum',
        );
    }
    if (segments.length === 0) return '';
    return `lavfi=[${segments.join(',')}]`;
};

const innerLavfi = af => (
    typeof af === 'string' && af.startsWith('lavfi=[') && af.endsWith(']') ? af.slice(7, -1) : ''
);

/** 音频增益 → 均衡器 → 效果链合成单个 lavfi af 串；都空时返回 ''（绝不发 lavfi=[]）。 */
const buildNativeAf = (equalizer, effects, channels, audioGain = null) => {
    const segments = [
        buildAudioGainAf(audioGain),
        innerLavfi(buildEqualizerAf(equalizer)),
        innerLavfi(buildEffectsAf(effects, channels)),
    ].filter(Boolean);
    return segments.length === 0 ? '' : `lavfi=[${segments.join(',')}]`;
};

module.exports = {
    EFFECTS_RANGES,
    validateEffectsConfig,
    normalizeEffectsConfig,
    isEffectsActive,
    buildEffectsAf,
    buildNativeAf,
};
