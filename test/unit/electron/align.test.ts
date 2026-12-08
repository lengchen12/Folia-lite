import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

// test/unit/electron/align.test.ts
// electron/analysis/align.cjs is the part of the forced aligner that can be reasoned about without a
// model: resampling to the 16kHz the aligner wants, the padded window around each line, and turning the
// C API's per-window intervals into track times - including the shape a broken alignment takes. The
// model call itself cannot run here (the aligner weights are the user's, not packaged), so that part is
// gated on the directory and reported as unavailable.

const {
    SAMPLE_RATE, PAD_SECONDS, resampleLinear, windowFor, wordsFrom, runAlign,
} = require('../../../electron/analysis/align.cjs');

afterAll(() => undefined);

describe('resampling to the aligner rate', () => {
    it('is a no-op at 16kHz', () => {
        const samples = Float32Array.from([0, 1, 2, 3]);
        expect(resampleLinear(samples, SAMPLE_RATE, SAMPLE_RATE)).toBe(samples);
    });

    it('doubles the sample count from 8kHz and interpolates between neighbours', () => {
        const out: Float32Array = resampleLinear(Float32Array.from([0, 1, 0, -1]), 8000, SAMPLE_RATE);
        expect(out.length).toBe(8);
        // Between 0 and 1, the first inserted sample is a linear mix rather than a repeat or a zero.
        expect(out[0]).toBe(0);
        expect(out[1]).toBeCloseTo(0.5, 5);
        expect(out[2]).toBeCloseTo(1, 5);
    });

    it('halves the sample count from 32kHz', () => {
        const out: Float32Array = resampleLinear(new Float32Array(32), 32000, SAMPLE_RATE);
        expect(out.length).toBe(16);
    });
});

describe('the window around a line', () => {
    it('pads both ends so the alignment can hear the first and last phoneme', () => {
        expect(windowFor({ start: 10, end: 12 }, 100)).toEqual({ start: 10 - PAD_SECONDS, end: 12 + PAD_SECONDS });
    });

    it('clamps to the track, never before 0 and never past its end', () => {
        expect(windowFor({ start: 0.1, end: 0.2 }, 0.25)).toEqual({ start: 0, end: 0.25 });
        expect(windowFor({ start: 0.1, end: 1 }, 100).start).toBe(0);
    });
});

describe('turning the words tier into track times', () => {
    const result = (intervals: Array<{ text: string; start: number; end: number }>) => ({
        tiers: [{ name: 'phones', intervals: [] }, { name: 'words', intervals }],
    });

    it('adds the window offset and drops the silence gaps the tier carries as empty text', () => {
        const words = wordsFrom(result([
            { text: 'hello', start: 0.2, end: 0.5 },
            { text: '', start: 0.5, end: 0.7 },
            { text: 'world', start: 0.7, end: 0.9 },
        ]), 10, 3);
        expect(words.words).toEqual([
            { text: 'hello', start: 10.2, end: 10.5 },
            { text: 'world', start: 10.7, end: 10.9 },
        ]);
    });

    it('reports coverage as how much of the window the last word reached', () => {
        expect(wordsFrom(result([{ text: 'hi', start: 0.5, end: 1.5 }]), 0, 2).coverage).toBe(0.75);
        // Never over 1, however the model rounds its last frame.
        expect(wordsFrom(result([{ text: 'hi', start: 0.5, end: 2.2 }]), 0, 2).coverage).toBe(1);
    });

    it('refuses times that go backwards: a player would draw the line wrong', () => {
        const words = wordsFrom(result([
            { text: 'a', start: 0.9, end: 1.2 },
            { text: 'b', start: 0.1, end: 0.3 },
        ]), 0, 2);
        expect(words.words).toEqual([]);
        expect(words.reason).toMatch(/not monotonic/);
    });

    it('says so when nothing was aligned, rather than handing back an empty success', () => {
        expect(wordsFrom(result([]), 0, 2)).toEqual({ words: [], coverage: 0, reason: expect.stringMatching(/nothing/) });
        expect(wordsFrom({ tiers: [] }, 0, 2).reason).toMatch(/nothing/);
    });
});

describe('running against the user\'s models', () => {
    it('answers a missing aligner with the reason that the feature is unavailable', () => {
        const empty = mkdtempSync(path.join(tmpdir(), 'folia-align-'));
        try {
            expect(() => runAlign({ language: 'en', samples: new Float32Array(1600), sampleRate: 16000, lines: [{ text: 'hi', start: 0, end: 0.1 }] }, [empty]))
                .toThrow(/no English aligner/);
            expect(() => runAlign({ language: 'ja', samples: new Float32Array(1600), sampleRate: 16000, lines: [] }, [empty]))
                .toThrow(/no aligner for language "ja"/);
            expect(() => runAlign({ language: 'en', samples: new Float32Array(0), sampleRate: 16000, lines: [] }, [empty]))
                .toThrow(/no audio/);
            expect(() => runAlign({ language: 'en', samples: new Float32Array(1600), sampleRate: 0, lines: [] }, [empty]))
                .toThrow(/sample rate/);
            expect(() => runAlign({ language: 'en', samples: new Float32Array(1600), sampleRate: 16000, lines: [] }, [empty]))
                .toThrow(/no lyric lines/);
        } finally {
            rmSync(empty, { recursive: true, force: true });
        }
    });
});
