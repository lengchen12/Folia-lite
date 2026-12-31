'use strict';

// HiFi 音频增益（ReplayGain 的固定增益伴随项）：独立的 lavfi 增益滤镜。
// 纯函数：校验配置、按 dB 生成增益段，不碰进程、不改 mpv 的 volume / replaygain。

const AUDIO_GAIN_RANGE = Object.freeze({ min: -60, max: 24 });
const AUDIO_GAIN_EPSILON = 0.0005;

const defaultAudioGain = () => ({ enabled: false, gainDb: 0 });

/** HifiAudioGainConfig 的校验；不合格时为 null。 */
const validateAudioGainConfig = value => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    if (typeof value.enabled !== 'boolean') return null;
    if (typeof value.gainDb !== 'number' || !Number.isFinite(value.gainDb)) return null;
    if (value.gainDb < AUDIO_GAIN_RANGE.min || value.gainDb > AUDIO_GAIN_RANGE.max) return null;
    return { enabled: value.enabled, gainDb: value.gainDb };
};

/** 运行期配置归一化：undefined / null / 非法沿用 previous，没有可沿用的就用中性关闭值。 */
const normalizeAudioGainConfig = (value, previous) => {
    const previousValid = previous === null || previous === undefined ? null : validateAudioGainConfig(previous);
    if (value === undefined || value === null) return previousValid ? { ...previousValid } : defaultAudioGain();
    const valid = validateAudioGainConfig(value);
    return valid ? valid : (previousValid ? { ...previousValid } : defaultAudioGain());
};

const isAudioGainActive = value => {
    const valid = value === null || value === undefined ? null : validateAudioGainConfig(value);
    return Boolean(valid && valid.enabled && Math.abs(valid.gainDb) > AUDIO_GAIN_EPSILON);
};

const linearFromDb = gainDb => 10 ** (gainDb / 20);

/** 生成独立的增益段；关闭、0 dB 或非法配置返回 ''。 */
const buildAudioGainAf = value => {
    if (!isAudioGainActive(value)) return '';
    const linear = Number(linearFromDb(value.gainDb).toFixed(12));
    return `volume=${linear}`;
};

module.exports = {
    AUDIO_GAIN_RANGE,
    validateAudioGainConfig,
    normalizeAudioGainConfig,
    isAudioGainActive,
    buildAudioGainAf,
};
