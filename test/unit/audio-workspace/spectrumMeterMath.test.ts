import { describe, expect, it } from 'vitest';
import {
    AVERAGE_TAU_SEC,
    PEAK_DECAY_UNITS_PER_SEC,
    PEAK_HOLD_SEC,
    advanceSpectrumMeter,
    createSpectrumMeter,
    resetSpectrumMeter,
} from '@/components/audio-workspace/inspect/spectrumMeterMath';

// test/unit/audio-workspace/spectrumMeterMath.test.ts
// Peak Hold 与长期平均线的纯算术（C2）。

describe('spectrum meter math', () => {
    it('attributes the byte scale: 30 dB/s over a 100 dB range is 76.5 units/s', () => {
        expect(PEAK_HOLD_SEC).toBe(0.5);
        expect(AVERAGE_TAU_SEC).toBe(3);
        expect(PEAK_DECAY_UNITS_PER_SEC).toBeCloseTo(76.5, 6);
    });

    it('attack follows a rising band immediately and starts a 0.5 s hold', () => {
        const meter = createSpectrumMeter(2);
        advanceSpectrumMeter(meter, [100, 40], 0);
        expect(meter.peak[0]).toBe(100);
        expect(meter.peak[1]).toBe(40);
        advanceSpectrumMeter(meter, [120, 10], 0.1);
        expect(meter.peak[0]).toBe(120);
        expect(meter.peak[0]).toBeGreaterThan(100);
        // Float32Array holds the deadline; compare with float32 precision.
        expect(meter.holdUntil[0]).toBeCloseTo(0.6, 6);
        expect(meter.peak[1]).toBe(40);
        expect(meter.holdUntil[1]).toBeCloseTo(0.5, 6);
    });

    it('holds the peak while the band drops, then decays linearly after the hold expires', () => {
        const meter = createSpectrumMeter(1);
        advanceSpectrumMeter(meter, [200], 0);
        advanceSpectrumMeter(meter, [20], 0.3);
        expect(meter.peak[0]).toBe(200);
        // Peak was reached at t=0, so the hold runs to t=0.5; at 0.5 itself nothing has decayed yet.
        advanceSpectrumMeter(meter, [20], 0.5);
        expect(meter.peak[0]).toBe(200);
        advanceSpectrumMeter(meter, [20], 0.6);
        // peak is a Float32Array, so assert at float32 precision.
        expect(meter.peak[0]).toBeCloseTo(200 - PEAK_DECAY_UNITS_PER_SEC * 0.1, 3);
        advanceSpectrumMeter(meter, [20], 0.7);
        expect(meter.peak[0]).toBeCloseTo(200 - PEAK_DECAY_UNITS_PER_SEC * 0.2, 3);
    });

    it('never decays below the current band value', () => {
        const meter = createSpectrumMeter(1);
        advanceSpectrumMeter(meter, [30], 0);
        advanceSpectrumMeter(meter, [30], 5);
        expect(meter.peak[0]).toBe(30);
    });

    it('exponential average with a 3 s time constant reaches 63.2% after one tau', () => {
        const meter = createSpectrumMeter(1);
        advanceSpectrumMeter(meter, [0], 0);
        expect(meter.average[0]).toBe(0);
        // 0.1 s steps keep dt under the 0.25 s clamp.
        for (let step = 1; step <= 30; step += 1) {
            advanceSpectrumMeter(meter, [200], step * 0.1);
        }
        expect(meter.average[0]).toBeCloseTo(200 * (1 - Math.exp(-1)), 3);
        for (let step = 31; step <= 60; step += 1) {
            advanceSpectrumMeter(meter, [200], step * 0.1);
        }
        expect(meter.average[0]).toBeCloseTo(200 * (1 - Math.exp(-2)), 3);
    });

    it('a frame gap is clamped to 0.25 s for the average, so tab switches do not snap it', () => {
        const meter = createSpectrumMeter(1);
        advanceSpectrumMeter(meter, [0], 0);
        advanceSpectrumMeter(meter, [200], 10);
        expect(meter.average[0]).toBeCloseTo(200 * (1 - Math.exp(-0.25 / AVERAGE_TAU_SEC)), 4);
    });

    it('reset (song change) zeroes peaks, holds and averages and forgets the clock', () => {
        const meter = createSpectrumMeter(3);
        advanceSpectrumMeter(meter, [100, 80, 60], 0);
        advanceSpectrumMeter(meter, [10, 10, 10], 0.1);
        resetSpectrumMeter(meter);
        expect(Array.from(meter.peak)).toEqual([0, 0, 0]);
        expect(Array.from(meter.average)).toEqual([0, 0, 0]);
        expect(Array.from(meter.holdUntil)).toEqual([0, 0, 0]);
        expect(meter.lastTime).toBeNull();
        // The next frame after a reset is treated as a fresh start.
        advanceSpectrumMeter(meter, [50, 0, 0], 20);
        expect(meter.peak[0]).toBe(50);
        expect(meter.average[0]).toBe(50);
    });

    it('treats missing trailing bands as silent', () => {
        const meter = createSpectrumMeter(3);
        advanceSpectrumMeter(meter, [10], 0);
        expect(Array.from(meter.peak)).toEqual([10, 0, 0]);
    });
});
