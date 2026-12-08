import { describe, expect, it } from 'vitest';
import { detectTempo } from '@/utils/analysis/tempoDetect';

// test/unit/analysis/tempoDetect.test.ts
// 合成音频验证 BPM 检测：120 BPM 的底鼓 + 噪声应落在 118–122；样本太短与静音不猜。
// 不依赖真实音频文件，噪声用固定种子的伪随机数，结果可复现。

const SAMPLE_RATE = 16000;

const sampleCount = (durationSeconds: number): number => Math.round(SAMPLE_RATE * durationSeconds);

/** 每拍一个衰减正弦（底鼓），再叠一层确定性噪声。 */
const kickTrack = (durationSeconds: number, bpm: number): Float32Array => {
    const samples = new Float32Array(sampleCount(durationSeconds));
    const period = 60 / bpm;
    const kickLength = Math.round(0.18 * SAMPLE_RATE);
    for (let beat = 0; beat * period < durationSeconds; beat += 1) {
        const start = Math.round(beat * period * SAMPLE_RATE);
        for (let index = 0; index < kickLength && start + index < samples.length; index += 1) {
            const time = index / SAMPLE_RATE;
            samples[start + index] += 0.8 * Math.exp(-time / 0.045) * Math.sin(2 * Math.PI * 60 * time);
        }
    }
    let seed = 0x2f6e2b1;
    for (let index = 0; index < samples.length; index += 1) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        samples[index] += ((seed / 0xffffffff) - 0.5) * 0.02;
    }
    return samples;
};

describe('detectTempo', () => {
    it('finds 120 BPM on a synthetic kick track', () => {
        const estimate = detectTempo(kickTrack(32, 120));
        expect(estimate).not.toBeNull();
        expect(estimate!.bpm).toBeGreaterThanOrEqual(118);
        expect(estimate!.bpm).toBeLessThanOrEqual(122);
        expect(estimate!.confidence).toBeGreaterThan(0.3);
    });

    it('estimates a slower tempo without folding it in half or double', () => {
        const estimate = detectTempo(kickTrack(32, 90));
        expect(estimate).not.toBeNull();
        expect(estimate!.bpm).toBeGreaterThanOrEqual(88);
        expect(estimate!.bpm).toBeLessThanOrEqual(92);
    });

    it('returns null when the sample is shorter than 30 seconds', () => {
        expect(detectTempo(kickTrack(10, 120))).toBeNull();
    });

    it('returns null on silence', () => {
        expect(detectTempo(new Float32Array(sampleCount(32)))).toBeNull();
    });

    it('returns null on a steady tone with no energy pattern', () => {
        const samples = new Float32Array(sampleCount(32));
        for (let index = 0; index < samples.length; index += 1) {
            samples[index] = 0.2 * Math.sin((2 * Math.PI * 440 * index) / SAMPLE_RATE);
        }
        expect(detectTempo(samples)).toBeNull();
    });
});
