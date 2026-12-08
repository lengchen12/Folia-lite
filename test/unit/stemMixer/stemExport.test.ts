import { describe, expect, it } from 'vitest';

import {
    buildWav,
    instrumentalFromChunk,
    STEM_EXPORT_SAMPLE_RATE,
    stemExportFileName,
} from '../../../src/services/stemMixer/stemExport';

// 「导出伴奏」的音频部分：int16 八声道块 → 伴奏（原曲 − 人声）立体声 PCM → WAV 字节。
// 块的声道顺序见 stemMixerTask.ts 的 onChunk：原曲 L/R、鼓 L/R、贝斯 L/R、人声 L/R，按 ±2 满幅存。

const channels = (
    originalLeft: number[],
    originalRight: number[],
    vocalsLeft: number[],
    vocalsRight: number[],
): Int16Array[] => {
    const zeros = (length: number) => new Int16Array(length);
    const toInt16 = (values: number[]) => Int16Array.from(values);
    return [
        toInt16(originalLeft),
        toInt16(originalRight),
        zeros(originalLeft.length),
        zeros(originalLeft.length),
        zeros(originalLeft.length),
        zeros(originalLeft.length),
        toInt16(vocalsLeft),
        toInt16(vocalsRight),
    ];
};

describe('instrumentalFromChunk', () => {
    it('subtracts the vocal channels from the original, interleaved left/right', () => {
        // ±2 满幅：16384 的原始值与 8192 的人声差 = 0.5 满幅 → 0.5 * 32767 * ... 见下方期望值。
        const data = channels([16384], [0], [8192], [0]);
        const out = instrumentalFromChunk(data, 0, 1);
        // (16384 - 8192) * (2 / 32767) = 0.5 → 0.5 * 32767 ≈ 16384。
        expect(Array.from(out)).toEqual([16384, 0]);
    });

    it('keeps a silent pair silent and leaves the frame count alone', () => {
        const data = channels([0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
        const out = instrumentalFromChunk(data, 0, 3);
        expect(out.length).toBe(6);
        expect(Array.from(out)).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it('clips a difference that runs past full scale', () => {
        // 原曲 +2 满幅、人声 −2 满幅：差 4 倍满幅，必须削到 ±1 而不是绕回。
        const data = channels([32767], [-32767], [-32767], [32767]);
        const out = instrumentalFromChunk(data, 0, 1);
        expect(out[0]).toBe(32767);
        expect(out[1]).toBe(-32767);
    });

    it('returns nothing for an empty span', () => {
        const data = channels([1], [1], [0], [0]);
        expect(instrumentalFromChunk(data, 5, 5).length).toBe(0);
    });
});

describe('buildWav', () => {
    it('writes the canonical 44-byte header for 16-bit stereo', () => {
        const pcm = Int16Array.from([1, -1, 100, -100]);
        const buffer = buildWav(pcm, STEM_EXPORT_SAMPLE_RATE);
        const view = new DataView(buffer);
        const ascii = (offset: number, length: number) => String.fromCharCode(...new Uint8Array(buffer, offset, length));

        expect(buffer.byteLength).toBe(44 + pcm.length * 2);
        expect(ascii(0, 4)).toBe('RIFF');
        expect(view.getUint32(4, true)).toBe(36 + pcm.length * 2);
        expect(ascii(8, 4)).toBe('WAVE');
        expect(ascii(12, 4)).toBe('fmt ');
        expect(view.getUint16(20, true)).toBe(1); // PCM
        expect(view.getUint16(22, true)).toBe(2); // channels
        expect(view.getUint32(24, true)).toBe(STEM_EXPORT_SAMPLE_RATE);
        expect(view.getUint32(28, true)).toBe(STEM_EXPORT_SAMPLE_RATE * 4);
        expect(view.getUint16(32, true)).toBe(4);
        expect(view.getUint16(34, true)).toBe(16);
        expect(ascii(36, 4)).toBe('data');
        expect(view.getUint32(40, true)).toBe(pcm.length * 2);
        expect(Array.from(new Int16Array(buffer, 44))).toEqual(Array.from(pcm));
    });
});

describe('stemExportFileName', () => {
    it('keeps a readable title and strips characters a file name cannot hold', () => {
        expect(stemExportFileName('A/B: C?', 'instrumental')).toBe('A_B_ C_ - instrumental.wav');
    });

    it('falls back to a generic name when the title is empty', () => {
        expect(stemExportFileName('   ', 'instrumental')).toBe('instrumental - instrumental.wav');
    });
});
