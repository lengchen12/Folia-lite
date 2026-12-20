import { describe, expect, it } from 'vitest';
import {
    audioQualityInfoOf,
    audioQualityTierOf,
    type AudioQualitySource,
    type AudioQualityTier,
} from '@/utils/audioQuality';

// test/unit/utils/audioQuality.test.ts
// 七档判定与规格串的纯函数口径：DSD / 无损位深+采样率 / 有损按编码族的连续码率阈值 / 未知。

const song = (overrides: Partial<AudioQualitySource> = {}): AudioQualitySource => ({
    fileName: overrides.fileName ?? 'track',
    duration: overrides.duration ?? 0,
    fileSize: overrides.fileSize ?? 0,
    mimeType: overrides.mimeType ?? '',
    bitrate: overrides.bitrate,
    audioFormat: overrides.audioFormat,
});

const losslessSong = (params: {
    ext: string;
    bits?: number;
    sampleRate?: number;
    bitrate?: number;
    codec?: string;
    container?: string;
}): AudioQualitySource => song({
    fileName: `track.${params.ext}`,
    bitrate: params.bitrate,
    audioFormat: {
        lossless: true,
        bitsPerSample: params.bits,
        sampleRate: params.sampleRate,
        codec: params.codec,
        container: params.container,
    },
});

const lossySong = (params: {
    ext?: string;
    bitrate?: number;
    codec?: string;
    container?: string;
    mimeType?: string;
    fileSize?: number;
    duration?: number;
    declaredLossless?: boolean;
}): AudioQualitySource => song({
    fileName: params.ext ? `track.${params.ext}` : 'track',
    bitrate: params.bitrate,
    duration: params.duration,
    fileSize: params.fileSize,
    mimeType: params.mimeType,
    audioFormat: {
        lossless: params.declaredLossless,
        codec: params.codec,
        container: params.container,
    },
});

describe('audioQualityInfoOf', () => {
    it.each<{
        name: string;
        source: AudioQualitySource;
        tier: AudioQualityTier;
        spec: string;
    }>([
        {
            name: 'DSD: 1bit / 2.8MHz via DSF extension and format',
            source: losslessSong({
                ext: 'dsf',
                bits: 1,
                sampleRate: 2_822_400,
                codec: 'DSD',
            }),
            tier: 'cd-plus-plus',
            spec: 'DSD · 1bit · 2.8MHz',
        },
        {
            name: 'DSD: recognized from codec even without bit depth fields',
            source: losslessSong({ ext: 'bin', codec: 'DSD' }),
            tier: 'cd-plus-plus',
            spec: 'DSD',
        },
        {
            name: 'DSD: recognized from container DFF',
            source: losslessSong({ ext: 'bin', container: 'DFF' }),
            tier: 'cd-plus-plus',
            spec: 'DSD',
        },
        {
            name: 'lossless 24bit / 192kHz → CD++',
            source: losslessSong({ ext: 'flac', bits: 24, sampleRate: 192_000, bitrate: 4_800_000 }),
            tier: 'cd-plus-plus',
            spec: 'FLAC · 24bit · 192kHz · 4.8Mbps',
        },
        {
            name: 'lossless 24bit / 96kHz → CD++',
            source: losslessSong({ ext: 'flac', bits: 24, sampleRate: 96_000 }),
            tier: 'cd-plus-plus',
            spec: 'FLAC · 24bit · 96kHz',
        },
        {
            name: 'lossless 24bit / 88.2kHz → CD++',
            source: losslessSong({ ext: 'flac', bits: 24, sampleRate: 88_200 }),
            tier: 'cd-plus-plus',
            spec: 'FLAC · 24bit · 88.2kHz',
        },
        {
            name: 'lossless 24bit / 48kHz → CD+',
            source: losslessSong({ ext: 'flac', bits: 24, sampleRate: 48_000 }),
            tier: 'cd-plus',
            spec: 'FLAC · 24bit · 48kHz',
        },
        {
            name: 'lossless 24bit / 44.1kHz → CD+',
            source: losslessSong({ ext: 'flac', bits: 24, sampleRate: 44_100 }),
            tier: 'cd-plus',
            spec: 'FLAC · 24bit · 44.1kHz',
        },
        {
            name: 'lossless 16bit / 96kHz → CD+',
            source: losslessSong({ ext: 'flac', bits: 16, sampleRate: 96_000 }),
            tier: 'cd-plus',
            spec: 'FLAC · 16bit · 96kHz',
        },
        {
            name: 'lossless 16bit / 88.2kHz → CD+',
            source: losslessSong({ ext: 'flac', bits: 16, sampleRate: 88_200 }),
            tier: 'cd-plus',
            spec: 'FLAC · 16bit · 88.2kHz',
        },
        {
            name: 'lossless 16bit / 44.1kHz → CD',
            source: losslessSong({ ext: 'flac', bits: 16, sampleRate: 44_100 }),
            tier: 'cd',
            spec: 'FLAC · 16bit · 44.1kHz',
        },
        {
            name: 'lossless 16bit / 48kHz → CD',
            source: losslessSong({ ext: 'wav', bits: 16, sampleRate: 48_000 }),
            tier: 'cd',
            spec: 'WAV · 16bit · 48kHz',
        },
        {
            name: 'lossless 8bit / 22.05kHz → unknown (below CD)',
            source: losslessSong({ ext: 'flac', bits: 8, sampleRate: 22_050 }),
            tier: 'unknown',
            spec: '',
        },
        {
            name: 'lossless 16bit / 32kHz → unknown (below CD)',
            source: losslessSong({ ext: 'flac', bits: 16, sampleRate: 32_000 }),
            tier: 'unknown',
            spec: '',
        },
        {
            name: 'lossless missing bit depth → unknown',
            source: losslessSong({ ext: 'flac', sampleRate: 44_100 }),
            tier: 'unknown',
            spec: '',
        },
        {
            name: 'lossless missing sample rate → unknown',
            source: losslessSong({ ext: 'flac', bits: 16 }),
            tier: 'unknown',
            spec: '',
        },
        {
            name: 'old record without audioFormat → unknown',
            source: song({ fileName: 'track01' }),
            tier: 'unknown',
            spec: '',
        },
        {
            name: 'MP3 320kbps → lossy+',
            source: lossySong({ ext: 'mp3', bitrate: 320_000 }),
            tier: 'lossy-plus',
            spec: 'MP3 · 320kbps',
        },
        {
            name: 'MP3 256kbps → lossy+',
            source: lossySong({ ext: 'mp3', bitrate: 256_000 }),
            tier: 'lossy-plus',
            spec: 'MP3 · 256kbps',
        },
        {
            name: 'MP3 V0 ≈245kbps → lossy+',
            source: lossySong({ ext: 'mp3', bitrate: 245_000 }),
            tier: 'lossy-plus',
            spec: 'MP3 · 245kbps',
        },
        {
            name: 'MP3 224kbps boundary → lossy+',
            source: lossySong({ ext: 'mp3', bitrate: 224_000 }),
            tier: 'lossy-plus',
            spec: 'MP3 · 224kbps',
        },
        {
            name: 'MP3 192kbps → lossy',
            source: lossySong({ ext: 'mp3', bitrate: 192_000 }),
            tier: 'lossy',
            spec: 'MP3 · 192kbps',
        },
        {
            name: 'MP3 160kbps boundary → lossy',
            source: lossySong({ ext: 'mp3', bitrate: 160_000 }),
            tier: 'lossy',
            spec: 'MP3 · 160kbps',
        },
        {
            name: 'MP3 128kbps → lossy-',
            source: lossySong({ ext: 'mp3', bitrate: 128_000 }),
            tier: 'lossy-minus',
            spec: 'MP3 · 128kbps',
        },
        {
            name: 'MP3 159.9kbps → lossy-',
            source: lossySong({ ext: 'mp3', bitrate: 159_900 }),
            tier: 'lossy-minus',
            spec: 'MP3 · 160kbps',
        },
        {
            name: 'AAC 256kbps → lossy+',
            source: lossySong({ ext: 'm4a', bitrate: 256_000 }),
            tier: 'lossy-plus',
            spec: 'M4A · 256kbps',
        },
        {
            name: 'AAC 192kbps → lossy',
            source: lossySong({ ext: 'm4a', bitrate: 192_000 }),
            tier: 'lossy',
            spec: 'M4A · 192kbps',
        },
        {
            name: 'AAC 128kbps boundary → lossy',
            source: lossySong({ ext: 'aac', bitrate: 128_000 }),
            tier: 'lossy',
            spec: 'AAC · 128kbps',
        },
        {
            name: 'AAC 96kbps → lossy-',
            source: lossySong({ ext: 'aac', bitrate: 96_000 }),
            tier: 'lossy-minus',
            spec: 'AAC · 96kbps',
        },
        {
            name: 'Ogg Vorbis 192kbps boundary → lossy+',
            source: lossySong({ ext: 'ogg', bitrate: 192_000 }),
            tier: 'lossy-plus',
            spec: 'OGG · 192kbps',
        },
        {
            name: 'Ogg Vorbis 191kbps → lossy',
            source: lossySong({ ext: 'ogg', bitrate: 191_000 }),
            tier: 'lossy',
            spec: 'OGG · 191kbps',
        },
        {
            name: 'Ogg Vorbis 96kbps boundary → lossy',
            source: lossySong({ ext: 'ogg', bitrate: 96_000 }),
            tier: 'lossy',
            spec: 'OGG · 96kbps',
        },
        {
            name: 'Opus 192kbps → lossy+',
            source: lossySong({ ext: 'opus', bitrate: 192_000 }),
            tier: 'lossy-plus',
            spec: 'OPUS · 192kbps',
        },
        {
            name: 'Opus 64kbps → lossy-',
            source: lossySong({ ext: 'opus', bitrate: 64_000 }),
            tier: 'lossy-minus',
            spec: 'OPUS · 64kbps',
        },
        {
            name: 'other known lossy (WMA) 256kbps → lossy+',
            source: lossySong({ ext: 'wma', bitrate: 256_000 }),
            tier: 'lossy-plus',
            spec: 'WMA · 256kbps',
        },
        {
            name: 'other known lossy (WMA) 192kbps → lossy',
            source: lossySong({ ext: 'wma', bitrate: 192_000 }),
            tier: 'lossy',
            spec: 'WMA · 192kbps',
        },
        {
            name: 'other known lossy (WMA) 96kbps → lossy-',
            source: lossySong({ ext: 'wma', bitrate: 96_000 }),
            tier: 'lossy-minus',
            spec: 'WMA · 96kbps',
        },
        {
            name: 'computed bitrate from fileSize/duration',
            source: lossySong({ ext: 'mp3', duration: 120_000, fileSize: 4_800_000 }),
            tier: 'lossy-plus',
            spec: 'MP3 · 320kbps',
        },
        {
            name: 'lossy without bitrate and no duration → unknown',
            source: lossySong({ ext: 'mp3' }),
            tier: 'unknown',
            spec: '',
        },
        {
            name: 'lossy codec MPEG Layer III without extension → MP3 family',
            source: lossySong({ codec: 'MPEG 1 Layer 3', bitrate: 192_000, declaredLossless: false }),
            tier: 'lossy',
            spec: 'MP3 · 192kbps',
        },
        {
            name: 'lossy codec AAC in MP4 container → AAC family',
            source: lossySong({ codec: 'AAC', container: 'MP4', bitrate: 128_000, declaredLossless: false }),
            tier: 'lossy',
            spec: 'AAC · 128kbps',
        },
        {
            name: 'unrecognized extension/codec → unknown',
            source: song({ fileName: 'track.xyz', bitrate: 320_000 }),
            tier: 'unknown',
            spec: '',
        },
        {
            name: 'explicit lossless false with known lossy extension is still lossy',
            source: lossySong({ ext: 'mp3', bitrate: 320_000, declaredLossless: false }),
            tier: 'lossy-plus',
            spec: 'MP3 · 320kbps',
        },
    ])('$name', ({ source, tier, spec }) => {
        expect(audioQualityInfoOf(source)).toEqual({ tier, spec });
        expect(audioQualityTierOf(source)).toBe(tier);
    });
});
