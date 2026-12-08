import { describe, expect, it } from 'vitest';
import {
    LYRIC_SWEEP_STEPS_PER_SECOND,
    quantizeSweepTime,
} from '../../../src/components/visualizer/lyricSweepClock';

// src/components/visualizer/lyricSweepClock.ts
// 扫字遮罩的时钟：只在 1/N 秒的格点上走，遮罩字符串才不会每帧重建。

describe('quantizeSweepTime', () => {
    it('stays at thirty updates a second', () => {
        // 这个数字是设计值：遮罩每变一次就要重画整行文字，30 次/秒是肉眼仍连续、重画少 8 倍的位置。
        expect(LYRIC_SWEEP_STEPS_PER_SECOND).toBe(30);
    });

    it('sends everything inside one step to the start of that step', () => {
        expect(quantizeSweepTime(0)).toBe(0);
        expect(quantizeSweepTime(0.001)).toBe(0);
        expect(quantizeSweepTime(1 / 30 - 0.0001)).toBe(0);
        expect(quantizeSweepTime(1 / 30)).toBeCloseTo(1 / 30, 10);
        expect(quantizeSweepTime(1 / 30 + 0.0001)).toBeCloseTo(1 / 30, 10);
        expect(quantizeSweepTime(0.1)).toBeCloseTo(3 / 30, 10);
    });

    it('never runs ahead of the clock it was given', () => {
        for (const time of [0.004, 0.031, 1.234, 12.5, 199.99]) {
            expect(quantizeSweepTime(time)).toBeLessThanOrEqual(time + 1e-9);
        }
    });

    it('keeps moving forward with the clock', () => {
        let previous = -1;
        for (let index = 0; index < 400; index += 1) {
            const quantised = quantizeSweepTime(index * 0.004);
            expect(quantised).toBeGreaterThanOrEqual(previous);
            previous = quantised;
        }
    });

    it('has as many grid points as the caller asks for', () => {
        expect(quantizeSweepTime(0.02, 60)).toBeCloseTo(1 / 60, 10);
        expect(quantizeSweepTime(0.02, 10)).toBeCloseTo(0.0, 10);
        expect(quantizeSweepTime(0.2, 10)).toBeCloseTo(0.2, 10);
        expect(quantizeSweepTime(0.375, 8)).toBeCloseTo(0.375, 10);
        expect(quantizeSweepTime(0.99, 1)).toBeCloseTo(0.0, 10);
    });

    it('treats a nonsense step count as one update a second', () => {
        expect(quantizeSweepTime(1.5, 0)).toBeCloseTo(1.0, 10);
        expect(quantizeSweepTime(1.5, Number.NaN)).toBeCloseTo(1.0, 10);
    });

    it('treats a missing clock as the start of the line', () => {
        expect(quantizeSweepTime(Number.NaN)).toBe(0);
        expect(quantizeSweepTime(Number.POSITIVE_INFINITY)).toBe(0);
    });
});
