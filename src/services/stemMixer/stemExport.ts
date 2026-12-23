// src/services/stemMixer/stemExport.ts
// 「导出伴奏」的音频部分：分轨调音台分出来的每一块里，原曲与人声各有一条左右声道（顺序见
// stemMixerTask.ts 的 onChunk：原曲 L/R、鼓 L/R、贝斯 L/R、人声 L/R，按 ±2 满幅存 Int16）。
// 伴奏 = 原曲 − 人声，这里就按这个差值攒成立体声 PCM，最后补一个 WAV 头。
//
// 分轨是**边播边分**的：这一块从 `from` 到 `to` 的顺序就是时间顺序，播放头一离开 0 或者往回跳，
// 攒下的就不再是连续的一段（store 会直接报错让人重来），所以这里只做纯函数，不碰时钟。

/** 分轨模型与分析链都是 44.1 kHz（见 stemMixerTask.ts）。 */
export const STEM_EXPORT_SAMPLE_RATE = 44100;
/** 分轨块按 ±2 满幅存：Int16 → 浮点的换算与 worklet 的 SCALE 一致。 */
const SCALE = 2 / 32767;
/** 攒在内存里的上限：10 分钟立体声 16-bit 约 105 MB。 */
export const STEM_EXPORT_MAX_SECONDS = 10 * 60;
export const STEM_EXPORT_MAX_SAMPLES = STEM_EXPORT_MAX_SECONDS * STEM_EXPORT_SAMPLE_RATE;
/** 伴奏可选的人声保留比例（百分比）；100% 等于原曲，对伴奏没有意义，不提供。 */
export const STEM_VOCAL_PERCENTS = [0, 25, 50, 75] as const;
export type StemVocalPercent = (typeof STEM_VOCAL_PERCENTS)[number];
export const normalizeStemVocalPercent = (value: unknown): StemVocalPercent => {
    const numeric = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    const clamped = Math.min(STEM_VOCAL_PERCENTS[STEM_VOCAL_PERCENTS.length - 1], Math.max(0, numeric));
    let closest: StemVocalPercent = 0;
    for (const option of STEM_VOCAL_PERCENTS) {
        if (Math.abs(option - clamped) < Math.abs(closest - clamped)) closest = option;
    }
    return closest;
};

/**
 * 一块 [from, to) 的「伴奏」：立体声、交错（L R L R …）。
 *
 * 原曲和人声都是 ±2 满幅存的 Int16，差值落在 ±2 之内；WAV 是 ±1 满幅，超出就削顶（分离出的
 * 人声里偶有越界，宁可削这一点也不要让播放器把整段读成噪声）。
 */
export const instrumentalFromChunk = (data: Int16Array[], from: number, to: number, vocalPercent = 0): Int16Array => {
    const count = Math.max(0, to - from);
    const out = new Int16Array(count * 2);
    const originalLeft = data[0];
    const originalRight = data[1];
    const vocalsLeft = data[6];
    const vocalsRight = data[7];
    if (data.length < 8) return out;
    const keepVocal = Math.min(STEM_VOCAL_PERCENTS[STEM_VOCAL_PERCENTS.length - 1], Math.max(0, vocalPercent)) / 100;
    const removeVocal = 1 - keepVocal;
    for (let index = 0; index < count; index += 1) {
        for (let channel = 0; channel < 2; channel += 1) {
            const original = channel === 0 ? originalLeft[index] : originalRight[index];
            const vocals = channel === 0 ? vocalsLeft[index] : vocalsRight[index];
            const value = (original - vocals * removeVocal) * SCALE;
            const clamped = value > 1 ? 1 : value < -1 ? -1 : value;
            out[index * 2 + channel] = Math.round(clamped * 32767);
        }
    }
    return out;
};

/** 44 字节的 canonical WAV 头 + PCM 数据（16-bit、双声道、44.1 kHz）。 */
export const buildWav = (interleaved: Int16Array, sampleRate = STEM_EXPORT_SAMPLE_RATE): ArrayBuffer => {
    const channels = 2;
    const bitsPerSample = 16;
    const blockAlign = (channels * bitsPerSample) / 8;
    const dataBytes = interleaved.length * 2;
    const buffer = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buffer);
    const writeAscii = (offset: number, text: string) => {
        for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
    };
    writeAscii(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeAscii(8, 'WAVE');
    writeAscii(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitsPerSample, true);
    writeAscii(36, 'data');
    view.setUint32(40, dataBytes, true);
    new Int16Array(buffer, 44, interleaved.length).set(interleaved);
    return buffer;
};

const cleanFilePart = (text: string, maxLength: number): string => (text || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .replace(/[. ]+$/g, '');

export interface StemExportNameOptions {
    artist?: string;
}

/** 文件名：`歌名 - 歌手 - instrumental.wav`（歌手为空时省略）；每首歌只保留这一份。 */
export const stemExportFileName = (title: string, suffix: string, options: StemExportNameOptions = {}): string => {
    const cleaned = cleanFilePart(title, 60);
    const cleanedSuffix = cleanFilePart(suffix, 40) || 'instrumental';
    const artist = cleanFilePart(options.artist ?? '', 40);
    return `${cleaned || 'instrumental'}${artist ? ` - ${artist}` : ''} - ${cleanedSuffix}.wav`;
};
