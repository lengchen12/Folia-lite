import { describe, expect, it } from 'vitest';
import {
    MIN_LINE_TRIM_SECONDS,
    VOCAL_ACTIVITY_LEVEL,
    VOCAL_FRAME_SECONDS,
    VOCAL_HOP_SECONDS,
    buildVocalEnvelope,
    estimateSheetOffset,
    lastVocalEnd,
    singingSpan,
    trimLineEnd,
} from '../../../src/utils/lyrics/vocalActivity';

// 用小采样率把测试样本压到几千个点：帧长/帧移是按秒算的，和 44.1 kHz 等价。
const RATE = 1000;

/** 静音 + 指定区间的正弦波，模拟「唱了两秒然后停」。 */
const buildSamples = (
    duration: number,
    tones: ReadonlyArray<{ from: number; to: number; amplitude?: number }>,
): Float32Array => {
    const samples = new Float32Array(Math.round(duration * RATE));
    for (const tone of tones) {
        const from = Math.round(tone.from * RATE);
        const to = Math.round(tone.to * RATE);
        const amplitude = tone.amplitude ?? 0.6;
        for (let index = from; index < to && index < samples.length; index += 1) {
            samples[index] = amplitude * Math.sin((2 * Math.PI * 220 * index) / RATE);
        }
    }
    return samples;
};

describe('buildVocalEnvelope', () => {
    it('returns null for a sample too short to judge', () => {
        expect(buildVocalEnvelope(new Float32Array(40), RATE)).toBeNull();
        expect(buildVocalEnvelope(new Float32Array(0), RATE)).toBeNull();
    });

    it('normalises loud frames to one and silence to zero', () => {
        const envelope = buildVocalEnvelope(buildSamples(6, [{ from: 2, to: 4 }]), RATE);
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        const at = (seconds: number): number => envelope.levels[Math.round(seconds / VOCAL_HOP_SECONDS)];
        expect(at(3)).toBeGreaterThan(0.8);
        expect(at(0.5)).toBeLessThan(VOCAL_ACTIVITY_LEVEL);
        expect(at(5.5)).toBeLessThan(VOCAL_ACTIVITY_LEVEL);
        expect(envelope.frame).toBeCloseTo(VOCAL_FRAME_SECONDS, 5);
        expect(envelope.hop).toBeCloseTo(VOCAL_HOP_SECONDS, 5);
    });
});

describe('singingSpan', () => {
    it('starts at the first sung stretch, not at the last one after a long break', () => {
        // 两段人声之间空了 7 秒：起点必须还在 2 秒，不能被挪到 12 秒（主歌会被整段判成 unsung）。
        const envelope = buildVocalEnvelope(
            buildSamples(20, [{ from: 2, to: 5 }, { from: 12, to: 15 }]),
            RATE,
        );
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        const span = singingSpan(envelope);
        expect(span).not.toBeNull();
        if (!span) return;
        expect(span.start).toBeGreaterThan(1.8);
        expect(span.start).toBeLessThan(2.4);
        expect(span.end).toBeGreaterThan(14.8);
        expect(span.end).toBeLessThan(15.4);
    });

    it('is null when nothing in the window is sung', () => {
        const envelope = buildVocalEnvelope(buildSamples(6, []), RATE);
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        expect(singingSpan(envelope)).toBeNull();
    });
});

describe('lastVocalEnd', () => {
    it('finds the end of the last sung stretch inside the window', () => {
        const envelope = buildVocalEnvelope(
            buildSamples(8, [{ from: 1, to: 2 }, { from: 3, to: 4.5 }]),
            RATE,
        );
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        const end = lastVocalEnd(envelope, 2.5, 7);
        expect(end).not.toBeNull();
        expect(end).toBeGreaterThan(4.4);
        expect(end).toBeLessThan(4.7);
    });

    it('ignores singing before the window starts', () => {
        const envelope = buildVocalEnvelope(buildSamples(6, [{ from: 1, to: 2 }]), RATE);
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        expect(lastVocalEnd(envelope, 2.5, 5)).toBeNull();
    });
});

describe('trimLineEnd', () => {
    it('trims the empty tail the LRC window was hiding', () => {
        const envelope = buildVocalEnvelope(buildSamples(8, [{ from: 2, to: 4 }]), RATE);
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        const end = trimLineEnd(envelope, 1.5, 6);
        expect(end).not.toBeNull();
        // 收尾点是「最后一个有声帧」的结束：大约就是正弦波停下的那一刻（4.0 s）加一帧。
        expect(end).toBeGreaterThan(3.95);
        expect(end).toBeLessThan(4.2);
    });

    it('keeps the window when the singing runs into its end', () => {
        const envelope = buildVocalEnvelope(buildSamples(8, [{ from: 2, to: 5.98 }]), RATE);
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        expect(trimLineEnd(envelope, 1.5, 6)).toBeNull();
    });

    it('does not bother with a trim smaller than the minimum', () => {
        const envelope = buildVocalEnvelope(
            buildSamples(8, [{ from: 2, to: 6 - MIN_LINE_TRIM_SECONDS / 2 }]),
            RATE,
        );
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        expect(trimLineEnd(envelope, 1.5, 6)).toBeNull();
    });

    it('keeps the window when nothing is sung inside it', () => {
        const envelope = buildVocalEnvelope(buildSamples(8, [{ from: 0.2, to: 1 }]), RATE);
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        expect(trimLineEnd(envelope, 2, 6)).toBeNull();
    });

    it('keeps the window for a flat signal that has no louder part to compare with', () => {
        const flat = new Float32Array(RATE * 6).fill(0.3);
        const envelope = buildVocalEnvelope(flat, RATE);
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        expect(trimLineEnd(envelope, 1, 5)).toBeNull();
    });

    it('rejects an inverted window', () => {
        const envelope = buildVocalEnvelope(buildSamples(8, [{ from: 2, to: 4 }]), RATE);
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        expect(trimLineEnd(envelope, 5, 4)).toBeNull();
    });

    it('stops where the line stops being loud, not where the bleed happens to end', () => {
        // 唱到 4 s，之后 4–6 s 是明显更轻的串音：整首的绝对阈值觉得「还有声音」，行内相对峰值不会。
        const envelope = buildVocalEnvelope(
            buildSamples(8, [
                { from: 2, to: 4, amplitude: 0.6 },
                { from: 4, to: 6, amplitude: 0.15 },
            ]),
            RATE,
        );
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        const trimmed = trimLineEnd(envelope, 1.5, 8);
        expect(trimmed).not.toBeNull();
        expect(trimmed!).toBeGreaterThan(3.95);
        expect(trimmed!).toBeLessThan(4.25);
    });

    it('ignores a single loud spike after the singing stopped', () => {
        // 一个 40 ms 的尖峰不算「还在唱」：句间的混响与鼓点就是这种形状。
        const envelope = buildVocalEnvelope(
            buildSamples(8, [
                { from: 2, to: 4, amplitude: 0.6 },
                { from: 5.2, to: 5.24, amplitude: 0.6 },
            ]),
            RATE,
        );
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        const trimmed = trimLineEnd(envelope, 1.5, 8);
        expect(trimmed).not.toBeNull();
        expect(trimmed!).toBeLessThan(4.25);
    });
});

describe('estimateSheetOffset', () => {
    /** 每行唱 1 秒、间隔 3 秒的八句。 */
    const sungAt = [2, 5, 8, 11, 14, 17, 20, 23];
    const samples = buildSamples(28, sungAt.map(from => ({ from, to: from + 1 })));
    const envelope = buildVocalEnvelope(samples, RATE);

    const linesAt = (shift: number) => sungAt.map(start => ({
        startTime: start + shift,
        endTime: start + shift + 2.5,
    }));

    it('reads a sheet that is late or early as one offset', () => {
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        const offset = estimateSheetOffset(linesAt(-1.2), envelope);
        expect(offset).not.toBeNull();
        expect(offset!.seconds).toBeGreaterThan(1.1);
        expect(offset!.seconds).toBeLessThan(1.3);
        expect(offset!.lines).toBe(8);
    });

    it('stays out of the way when the sheet is close enough', () => {
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        expect(estimateSheetOffset(linesAt(-0.15), envelope)).toBeNull();
    });

    it('refuses when the disagreement is scattered, not a shift', () => {
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        const scattered = sungAt.map((start, index) => ({
            startTime: start + (index % 2 === 0 ? -1.1 : 1.1),
            endTime: start + (index % 2 === 0 ? -1.1 : 1.1) + 2.5,
        }));
        expect(estimateSheetOffset(scattered, envelope)).toBeNull();
    });

    it('needs enough lines to speak for the whole song', () => {
        expect(envelope).not.toBeNull();
        if (!envelope) return;
        expect(estimateSheetOffset(linesAt(-1.2).slice(0, 3), envelope)).toBeNull();
    });
});
