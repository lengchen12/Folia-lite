import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

// test/unit/electron/transcribe.test.ts
// electron/analysis/transcribe.cjs is the part of the transcription task that can be reasoned about
// without a model: the overlap merge between 25s windows, what counts as speech characters, and the
// request checks that must answer before the native recogniser is touched. The model call itself
// cannot run here (the ASR weights are the user's, not packaged), so it is gated on a directory and
// reported as unavailable - which is also what the tests of the gating assert.

const {
    SAMPLE_RATE, CHUNK_SECONDS, OVERLAP_SECONDS, MIN_SPEECH_CHARS,
    speechChars, speechLike, mergeOverlap, runTranscribe,
} = require('../../../electron/analysis/transcribe.cjs');

let root: string;
let emptyDir: string;

beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'folia-transcribe-'));
    emptyDir = path.join(root, 'models');
    mkdirSync(emptyDir);
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('merging neighbouring windows', () => {
    it('drops the text the overlap already said', () => {
        // The 1s overlap catches the tail of a line and the head of the next one; five characters of
        // "走过这条街" are shared, so only "的路" is new.
        expect(mergeOverlap('牵着你的手走过这条街', '走过这条街的路')).toBe('的路');
    });

    it('keeps everything when the windows share nothing long enough to be a coincidence', () => {
        expect(mergeOverlap('一二三四五', '六七八九十')).toBe('六七八九十');
    });

    it('answers nothing when the overlap covered the whole window', () => {
        expect(mergeOverlap('我们走在回家的路上', '回家的路上')).toBe('');
    });

    it('does not merge on a three-character coincidence', () => {
        // Four is the floor: a two- or three-character overlap on Chinese text is usually a real
        // repetition of a word, not the same syllable heard twice.
        expect(mergeOverlap('我们看见的', '看见的天空')).toBe('看见的天空');
    });

    it('leaves a first window alone', () => {
        expect(mergeOverlap('', '第一句歌词')).toBe('第一句歌词');
    });
});

describe('what counts as speech', () => {
    it('counts hanzi and latin words, not punctuation', () => {
        expect(speechChars('温柔的星空，')).toBe(5);
        expect(speechChars('The quick brown fox')).toBe(4);
        expect(speechChars('嗯。')).toBe(1);
        expect(speechChars('——！？')).toBe(0);
    });

    it('drops a window below two speech characters, keeps one at the mark', () => {
        expect(speechLike('嗯嗯')).toBe(false);
        expect(speechLike('好')).toBe(false);
        expect(speechLike('好的')).toBe(true);
        expect(speechLike('ok')).toBe(true);
        expect(MIN_SPEECH_CHARS).toBe(2);
    });
});

describe('the request checks', () => {
    it('refuses a request without audio', () => {
        expect(() => runTranscribe({ kind: 'sensevoice', samples: new Float32Array(0), sampleRate: SAMPLE_RATE }, [emptyDir]))
            .toThrow(/carries no audio/);
        expect(() => runTranscribe({ kind: 'sensevoice', sampleRate: SAMPLE_RATE }, [emptyDir]))
            .toThrow(/carries no audio/);
    });

    it('refuses audio longer than the 20 minutes the slice budgets for', () => {
        const tooLong = { length: SAMPLE_RATE * 60 * 20 + 1 };
        expect(() => runTranscribe({ kind: 'sensevoice', samples: tooLong, sampleRate: SAMPLE_RATE }, [emptyDir]))
            .toThrow(/longer than 1200s/);
    });

    it('refuses a sample rate that is not a number', () => {
        expect(() => runTranscribe({ kind: 'sensevoice', samples: new Float32Array(16), sampleRate: 0 }, [emptyDir]))
            .toThrow(/sample rate/);
    });

    it('refuses a model kind it does not have', () => {
        expect(() => runTranscribe({ kind: 'whisper', samples: new Float32Array(16), sampleRate: SAMPLE_RATE }, [emptyDir]))
            .toThrow(/no such ASR model/);
    });

    it('says which models a directory would need, rather than loading anything', () => {
        // The path from "no weights" to the native loader must not exist: this answer comes from the
        // directory stats, and sherpa is never required.
        expect(() => runTranscribe({ kind: 'sensevoice', samples: new Float32Array(SAMPLE_RATE), sampleRate: SAMPLE_RATE }, [emptyDir]))
            .toThrow(/asr-sensevoice/);
        expect(() => runTranscribe({ kind: 'qwen3-asr', samples: new Float32Array(SAMPLE_RATE), sampleRate: SAMPLE_RATE }, [emptyDir]))
            .toThrow(/asr-qwen3-0\.6b/);
        expect(() => runTranscribe({ kind: 'auto', samples: new Float32Array(SAMPLE_RATE), sampleRate: SAMPLE_RATE }, [emptyDir]))
            .toThrow(/asr-sensevoice or asr-qwen3-0\.6b/);
    });

    it('names its windows in the module: 25s of audio, 1s shared', () => {
        expect(CHUNK_SECONDS).toBe(25);
        expect(OVERLAP_SECONDS).toBe(1);
        expect(SAMPLE_RATE).toBe(16000);
    });
});
