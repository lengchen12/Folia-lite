import { describe, expect, it } from 'vitest';

import { detectOnsets, refineWordStarts } from '@/utils/lyrics/wordOnsets';
import type { LyricWord, OnsetPoint } from '@/utils/lyrics/wordOnsets';

const SAMPLE_RATE = 44_100;
const CLICK_MILLISECONDS = 2;
const CLICK_FREQUENCY = 1_000;

/**
 * Deterministic PCM: a short 1 kHz burst (a "click") at each of `times`, all zero elsewhere.
 * Clicks are what a syllable onset looks like on an isolated vocal stem: broadband energy jump,
 * no sustain.
 */
const makeClicks = (times: readonly number[], duration: number): Float32Array => {
    const samples = new Float32Array(Math.ceil(duration * SAMPLE_RATE));
    const burstLength = Math.round((CLICK_MILLISECONDS / 1_000) * SAMPLE_RATE);
    for (const time of times) {
        const start = Math.round(time * SAMPLE_RATE);
        for (let index = 0; index < burstLength && start + index < samples.length; index += 1) {
            const envelope = 1 - index / burstLength;
            samples[start + index] += 0.8 * envelope
                * Math.sin((2 * Math.PI * CLICK_FREQUENCY * index) / SAMPLE_RATE);
        }
    }
    return samples;
};

/** Deterministic white noise: a linear congruential generator, no Math.random. */
const makeNoise = (duration: number, amplitude: number): Float32Array => {
    const samples = new Float32Array(Math.ceil(duration * SAMPLE_RATE));
    let state = 0x2f6e2b1;
    for (let index = 0; index < samples.length; index += 1) {
        state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
        samples[index] = ((state / 0x1_0000_0000) * 2 - 1) * amplitude;
    }
    return samples;
};

const word = (text: string, startTime: number, endTime: number): LyricWord => ({
    text,
    startTime,
    endTime,
});

const onset = (time: number, strength: number): OnsetPoint => ({ time, strength });

describe('detectOnsets', () => {
    it('finds clicks a quarter second apart, each within 15 ms', () => {
        const clickTimes = Array.from({ length: 10 }, (_, index) => 0.15 + index * 0.25);
        const onsets = detectOnsets(makeClicks(clickTimes, 2.6), SAMPLE_RATE);

        expect(onsets.length).toBe(clickTimes.length);
        for (const [index, time] of clickTimes.entries()) {
            expect(Math.abs(onsets[index].time - time)).toBeLessThan(0.015);
        }
        // Times are ascending: refineWordStarts binary-searches this array.
        for (let index = 1; index < onsets.length; index += 1) {
            expect(onsets[index].time).toBeGreaterThan(onsets[index - 1].time);
        }
    });

    it('keeps two onsets 100 ms apart as two candidates', () => {
        const onsets = detectOnsets(makeClicks([0.5, 0.6], 1.2), SAMPLE_RATE);
        expect(onsets.length).toBe(2);
        expect(Math.abs(onsets[0].time - 0.5)).toBeLessThan(0.015);
        expect(Math.abs(onsets[1].time - 0.6)).toBeLessThan(0.015);
    });

    it('does not report onsets for steady noise', () => {
        expect(detectOnsets(makeNoise(2, 0.1), SAMPLE_RATE)).toEqual([]);
    });

    it('returns nothing for empty or degenerate input', () => {
        expect(detectOnsets(new Float32Array(0), SAMPLE_RATE)).toEqual([]);
        expect(detectOnsets(makeClicks([0.5], 1), 0)).toEqual([]);
    });
});

describe('refineWordStarts', () => {
    it('pulls a start onto the strongest nearby onset', () => {
        const words = [word('a', 1.96, 2.2), word('b', 2.25, 2.5)];
        const onsets = [onset(1.0, 2), onset(2.05, 3), onset(2.4, 4)];

        const refined = refineWordStarts(words, onsets, 1.9, 2.6);

        expect(refined.moved).toBe(1);
        expect(refined.words[0].startTime).toBeCloseTo(2.05, 6);
        // Only the start moves; the end, the text and the order are the product's contract.
        expect(refined.words[0].endTime).toBe(2.2);
        expect(refined.words[0].text).toBe('a');
        expect(refined.words[1]).toEqual(words[1]);
        // The input must not be mutated in place.
        expect(words[0].startTime).toBe(1.96);
    });

    it('prefers a stronger onset over a nearer weak one', () => {
        const words = [word('a', 1.0, 1.3)];
        const refined = refineWordStarts(words, [onset(1.01, 2), onset(1.11, 8)], 0.9, 1.4);
        expect(refined.words[0].startTime).toBeCloseTo(1.11, 6);
    });

    it('leaves a shift below minShiftMs alone', () => {
        const words = [word('a', 1.0, 1.3)];
        expect(refineWordStarts(words, [onset(1.01, 5)], 0.9, 1.4).moved).toBe(0);
        expect(refineWordStarts(words, [onset(1.01, 5)], 0.9, 1.4).words[0].startTime).toBe(1.0);
        // The same 10 ms shift does move when the caller lowers the threshold.
        const loose = refineWordStarts(words, [onset(1.01, 5)], 0.9, 1.4, { minShiftMs: 5 });
        expect(loose.moved).toBe(1);
        expect(loose.words[0].startTime).toBeCloseTo(1.01, 6);
    });

    it("never pushes a word before the previous word's corrected start", () => {
        const words = [word('a', 1.5, 1.8), word('b', 1.78, 2.05)];
        const onsets = [onset(1.56, 9), onset(1.6, 5)];
        const refined = refineWordStarts(words, onsets, 1.4, 2.1);

        expect(refined.words[0].startTime).toBeCloseTo(1.56, 6);
        // b's strongest candidate (1.56) would cross a's corrected start, so b keeps its own.
        expect(refined.words[1].startTime).toBe(1.78);
        expect(refined.moved).toBe(1);
        expect(refined.words[1].startTime)
            .toBeGreaterThanOrEqual(refined.words[0].startTime + 0.03 - 1e-9);
    });

    it('keeps a new start out of the line edges and off its own end', () => {
        // Candidate before lineStart and candidate too close to endTime must both be rejected.
        const words = [word('a', 1.0, 1.12)];
        expect(refineWordStarts(words, [onset(0.95, 9)], 1.0, 1.2, { minShiftMs: 5 }).moved).toBe(0);
        expect(refineWordStarts(words, [onset(1.1, 9)], 0.9, 1.2, { minShiftMs: 5 }).moved).toBe(0);
        // But an in-range one does move.
        const moved = refineWordStarts(words, [onset(1.05, 9)], 0.9, 1.2, { minShiftMs: 5 });
        expect(moved.moved).toBe(1);
        expect(moved.words[0].startTime).toBeCloseTo(1.05, 6);
    });

    it('changes nothing without onsets', () => {
        const words = [word('a', 1.0, 1.3), word('b', 1.35, 1.6)];
        const refined = refineWordStarts(words, [], 0.9, 1.7);
        expect(refined.moved).toBe(0);
        expect(refined.words).toEqual(words);
        expect(refined.words).not.toBe(words);
    });
});
