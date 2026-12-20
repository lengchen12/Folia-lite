import type { LocalSong } from '../types';

// src/utils/audioQuality.ts
// 歌曲音质档位与规格串：元数据工作台和悬浮播放器共用的一份纯函数口径。
// 不碰 store / i18n / DOM：只认 LocalSong 上的音频规格与码率事实，判不出来就是 unknown。

export type AudioQualityTier =
    | 'cd-plus-plus'
    | 'cd-plus'
    | 'cd'
    | 'lossy-plus'
    | 'lossy'
    | 'lossy-minus'
    | 'unknown';

export type AudioQualitySource = Pick<
    LocalSong,
    'audioFormat' | 'bitrate' | 'duration' | 'fileSize' | 'fileName' | 'mimeType'
>;

export type AudioQualityInfo = {
    tier: AudioQualityTier;
    spec: string;
};

/** 无损常见后缀与编码名：只在老记录没有 `audioFormat` 时用来认，认不出来就按未知。 */
export const LOSSLESS_EXTENSIONS = new Set(['FLAC', 'WAV', 'WV', 'APE', 'AIFF', 'AIF', 'ALAC', 'TAK', 'TTA', 'DSF', 'DFF']);
export const LOSSLESS_CODECS = new Set(['FLAC', 'ALAC', 'APE', 'WAV', 'PCM', 'AIFF', 'WAVPACK', 'TAK', 'TTA', 'DSD', 'DSF', 'DFF']);

/** DSD 以 2.8 MHz/1 bit 记，位深与 CD 采样率的常识都不该套在它身上。 */
export const DSD_SAMPLE_RATE_FLOOR = 1_000_000;

const LOSSY_EXTENSIONS = new Set(['MP3', 'M4A', 'AAC', 'OGG', 'OPUS', 'WMA', 'MPC', 'AC3']);

const DSD_MARKERS = new Set(['DSD', 'DSF', 'DFF']);

type LossyFamily = 'mp3' | 'aac' | 'ogg' | 'other';

const trimmed = (value: string | undefined): string => (value ?? '').trim();

/** 文件后缀（只认文件名，不拿 codec 顶替），已有格式判定与 DSD 检测共用。 */
const fileExtensionOf = (song: AudioQualitySource): string | null => {
    const name = trimmed(song.fileName);
    const dot = name.lastIndexOf('.');
    if (dot > 0 && dot < name.length - 1) {
        const ext = name.slice(dot + 1).trim().toUpperCase();
        if (/^[A-Z0-9]{2,5}$/.test(ext)) return ext;
    }
    return null;
};

/** 文件格式：优先文件名后缀（`x.FLAC` → `FLAC`），没有后缀才退到标签里的 codec。 */
export const formatOf = (song: AudioQualitySource): string | null => {
    const ext = fileExtensionOf(song);
    if (ext) return ext;
    const codec = trimmed(song.audioFormat?.codec);
    return codec ? codec.toUpperCase() : null;
};

/** 实际码率（bps）：标签给的优先；没有就按体积/时长折算，折算值比标签更接近「真码率」。 */
export const bitrateBpsOf = (song: AudioQualitySource): number | null => {
    const declared = song.bitrate;
    if (typeof declared === 'number' && Number.isFinite(declared) && declared > 0) return declared;
    const duration = Number.isFinite(song.duration) ? song.duration : 0;
    const size = Number.isFinite(song.fileSize) ? song.fileSize : 0;
    if (duration <= 0 || size <= 0) return null;
    return Math.round((size * 8) / (duration / 1000));
};

/** 这份音频是不是无损；null = 标签没写、后缀也认不出来。 */
export const losslessOf = (song: AudioQualitySource): boolean | null => {
    const declared = song.audioFormat?.lossless;
    if (typeof declared === 'boolean') return declared;
    const format = formatOf(song);
    if (format && LOSSLESS_EXTENSIONS.has(format)) return true;
    const codec = trimmed(song.audioFormat?.codec).toUpperCase();
    if (codec && LOSSLESS_CODECS.has(codec)) return true;
    // 认得出是有损的常见后缀，就明确说「有损」；其余一律未知。
    if (format && LOSSY_EXTENSIONS.has(format)) return false;
    return null;
};

const positiveNumber = (value: number | undefined): number | null => (
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
);

const isDsd = (song: AudioQualitySource): boolean => {
    const ext = fileExtensionOf(song);
    const codec = trimmed(song.audioFormat?.codec).toUpperCase();
    const container = trimmed(song.audioFormat?.container).toUpperCase();
    if ((ext && DSD_MARKERS.has(ext)) || DSD_MARKERS.has(codec) || DSD_MARKERS.has(container)) {
        return true;
    }
    const sampleRate = positiveNumber(song.audioFormat?.sampleRate);
    const bits = positiveNumber(song.audioFormat?.bitsPerSample);
    return sampleRate !== null && sampleRate >= DSD_SAMPLE_RATE_FLOOR && bits === 1;
};

const lossyFamilyOf = (song: AudioQualitySource): LossyFamily | null => {
    const ext = fileExtensionOf(song);
    if (ext) {
        if (ext === 'MP3') return 'mp3';
        if (ext === 'AAC' || ext === 'M4A' || ext === 'MP4') return 'aac';
        if (ext === 'OGG' || ext === 'OPUS') return 'ogg';
        if (LOSSY_EXTENSIONS.has(ext)) return 'other';
    }
    const codec = trimmed(song.audioFormat?.codec).toUpperCase();
    const container = trimmed(song.audioFormat?.container).toUpperCase();
    const mime = trimmed(song.mimeType).toLowerCase();

    const tokens = `${codec} ${container}`;
    if (/MP3|MPEG\s*-?\s*1.*LAYER\s*-?\s*(3|III)|MPEG\s*LAYER\s*(3|III)/.test(tokens)) return 'mp3';
    if (/AAC|MPEG\s*-?\s*4|MP4|M4A/.test(tokens)) return 'aac';
    if (/VORBIS|OPUS|OGG/.test(tokens)) return 'ogg';
    if (/WMA|WINDOWS MEDIA|MUSEPACK|MPC|AC-?3|DOLBY DIGITAL|EAC3/.test(tokens)) return 'other';

    if (/audio\/(mpeg|mp3)/.test(mime)) return 'mp3';
    if (/audio\/(aac|mp4|x-m4a|m4a)/.test(mime)) return 'aac';
    if (/audio\/(ogg|opus|vorbis)/.test(mime)) return 'ogg';
    if (/audio\/(x-ms-wma|x-musepack|ac3|eac3)/.test(mime)) return 'other';
    return null;
};

const formatFixed = (value: number): string => value.toFixed(1).replace(/\.0$/, '');

const formatSampleRate = (hz: number): string => (
    hz >= 1_000_000
        ? `${formatFixed(hz / 1_000_000)}MHz`
        : `${formatFixed(hz / 1000)}kHz`
);

const formatBitrate = (bps: number): string => (
    bps >= 1_000_000
        ? `${formatFixed(bps / 1_000_000)}Mbps`
        : `${Math.round(bps / 1000)}kbps`
);

const specOfLossless = (
    label: string | null,
    bits: number | null,
    sampleRate: number | null,
    bps: number | null,
): string => {
    const parts: string[] = [];
    if (label) parts.push(label);
    if (bits !== null) parts.push(`${bits}bit`);
    if (sampleRate !== null) parts.push(formatSampleRate(sampleRate));
    if (bps !== null) parts.push(formatBitrate(bps));
    return parts.join(' · ');
};

const lossyTierOf = (family: LossyFamily, bps: number): AudioQualityTier => {
    switch (family) {
        case 'mp3':
            if (bps >= 224_000) return 'lossy-plus';
            if (bps >= 160_000) return 'lossy';
            return 'lossy-minus';
        case 'ogg':
            if (bps >= 192_000) return 'lossy-plus';
            if (bps >= 96_000) return 'lossy';
            return 'lossy-minus';
        case 'aac':
        case 'other':
        default:
            if (bps >= 224_000) return 'lossy-plus';
            if (bps >= 128_000) return 'lossy';
            return 'lossy-minus';
    }
};

const lossyLabelOf = (song: AudioQualitySource, family: LossyFamily): string => {
    const ext = fileExtensionOf(song);
    if (ext) return ext;
    const codec = trimmed(song.audioFormat?.codec).toUpperCase();
    if (family === 'mp3') return 'MP3';
    if (family === 'aac') return 'AAC';
    if (family === 'ogg') return /OPUS/.test(codec) ? 'OPUS' : 'OGG';
    return codec || 'AUDIO';
};

/**
 * 一首歌的音质档位 + tooltip 规格串。
 *
 * 规则与边界（任务书 §2）：DSD 归 CD++；无损按位深/采样率分 CD++ / CD+ / CD，
 * 低于 CD 规格或缺规格归 unknown；有损按编码族用连续码率阈值分有损+ / 有损 / 有损-；
 * 有损缺码率且折不出来、或编码未识别时同样归 unknown（spec 留空，原因由 tooltip 另说）。
 */
export const audioQualityInfoOf = (song: AudioQualitySource): AudioQualityInfo => {
    const sampleRate = positiveNumber(song.audioFormat?.sampleRate);
    const bits = positiveNumber(song.audioFormat?.bitsPerSample);
    const bps = bitrateBpsOf(song);
    const format = formatOf(song);
    const lossless = losslessOf(song);

    if (isDsd(song) && lossless !== false) {
        return {
            tier: 'cd-plus-plus',
            spec: specOfLossless('DSD', bits, sampleRate, bps),
        };
    }

    if (lossless === true) {
        let tier: AudioQualityTier = 'unknown';
        if (bits !== null && sampleRate !== null) {
            if (bits >= 24 && sampleRate >= 88_200) {
                tier = 'cd-plus-plus';
            } else if ((bits >= 24 && sampleRate >= 44_100 && sampleRate <= 48_000)
                || (bits === 16 && sampleRate > 48_000)) {
                tier = 'cd-plus';
            } else if (bits === 16 && (sampleRate === 44_100 || sampleRate === 48_000)) {
                tier = 'cd';
            }
        }
        return {
            tier,
            spec: tier === 'unknown' ? '' : specOfLossless(format, bits, sampleRate, bps),
        };
    }

    const family = lossyFamilyOf(song);
    if (lossless === false || family !== null) {
        if (bps === null || family === null) {
            return { tier: 'unknown', spec: '' };
        }
        const tier = lossyTierOf(family, bps);
        return {
            tier,
            spec: `${lossyLabelOf(song, family)} · ${formatBitrate(bps)}`,
        };
    }

    return { tier: 'unknown', spec: '' };
};

export const audioQualityTierOf = (song: AudioQualitySource): AudioQualityTier => (
    audioQualityInfoOf(song).tier
);
