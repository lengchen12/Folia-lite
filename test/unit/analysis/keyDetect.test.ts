import { describe, expect, it } from 'vitest';
import { detectKey } from '@/utils/analysis/keyDetect';

// test/unit/analysis/keyDetect.test.ts
// 合成音频验证调性检测：C–F–G 的大三和弦进行应判 C major / 8B；样本太短与静音不猜。
// 和弦用纯正弦叠加、每段 20 ms 淡入淡出，避免拼接处的宽带咔哒声污染 chroma。

const SAMPLE_RATE = 16000;
const CHORD_SECONDS = 2;
const FADE_SECONDS = 0.02;

const note = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

// C4 E4 G4 / F4 A4 C5 / G4 B4 D5
const PROGRESSION: readonly (readonly number[])[] = [
    [60, 64, 67],
    [65, 69, 72],
    [67, 71, 74],
];

const renderProgression = (durationSeconds: number): Float32Array => {
    const samples = new Float32Array(Math.round(SAMPLE_RATE * durationSeconds));
    const chordLength = Math.round(CHORD_SECONDS * SAMPLE_RATE);
    const fadeLength = Math.round(FADE_SECONDS * SAMPLE_RATE);
    for (let index = 0; index < samples.length; index += 1) {
        const chordIndex = Math.floor(index / chordLength) % PROGRESSION.length;
        const within = index % chordLength;
        const fadeIn = Math.min(1, within / fadeLength);
        const fadeOut = Math.min(1, (chordLength - within) / fadeLength);
        const envelope = Math.min(fadeIn, fadeOut);
        let value = 0;
        for (const midi of PROGRESSION[chordIndex]) {
            value += Math.sin((2 * Math.PI * note(midi) * index) / SAMPLE_RATE);
        }
        samples[index] = 0.12 * envelope * value;
    }
    return samples;
};

describe('detectKey', () => {
    it('hears a C major progression as C major / 8B', () => {
        const estimate = detectKey(renderProgression(30));
        expect(estimate).not.toBeNull();
        expect(estimate!.key).toBe('C major');
        expect(estimate!.camelot).toBe('8B');
        expect(estimate!.confidence).toBeGreaterThan(0);
    });

    it('returns null when the sample is shorter than the minimum', () => {
        expect(detectKey(renderProgression(10))).toBeNull();
    });

    it('returns null on silence', () => {
        expect(detectKey(new Float32Array(SAMPLE_RATE * 30))).toBeNull();
    });
});
