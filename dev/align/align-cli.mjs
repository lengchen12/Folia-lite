// dev/align/align-cli.mjs
// The smallest thing that proves the aligner works on this machine: give it a wav and the words
// that were sung, and it prints where each word landed.
//
// This is the reference implementation the app's align task will be checked against, so it does
// nothing the app will not do: 16 kHz mono (sherpa's models are trained there), the same beam
// settings, and the same "words" tier. No resampling library, no framework.
//
//   node dev/align/align-cli.mjs --wav song.wav --text "the words that are sung" --lang en
//   node dev/align/align-cli.mjs --wav song.wav --text-file lyrics.txt --lang zh
//
// Prints one JSON object. Exits non-zero when the result is not usable (no words, time going
// backwards, or a timeline that covers less than half the audio - the last one is the failure mode
// the probe found when beam was left at its default).

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWav, resampleLinear } from './wav.mjs';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');

const MODEL_DIRS = {
    en: join(REPO, 'models', 'align-en'),
    zh: join(REPO, 'models', 'align-zh'),
};

/**
 * The probe's finding, kept here as the default rather than a knob: the aligner's own default
 * (beam 10) compresses the timeline on long silences - it covered 74% of a 4-minute track with a
 * median word error of 1.9s. beam 40 / retryBeam 100 covered 96.7%.
 */
const BEAM = 40;
const RETRY_BEAM = 100;
const SAMPLE_RATE = 16000;

const argOf = (argv, name) => {
    const at = argv.indexOf(`--${name}`);
    return at >= 0 ? argv[at + 1] : undefined;
};

const fail = (message) => {
    console.error(`[align] ${message}`);
    process.exit(1);
};

const wavPath = argOf(process.argv, 'wav');
if (!wavPath) fail('usage: --wav <file> --text <words> | --text-file <file> [--lang en|zh]');
const lang = argOf(process.argv, 'lang') || 'en';
const modelDir = argOf(process.argv, 'model-dir') || MODEL_DIRS[lang];
if (!modelDir) fail(`no model for --lang "${lang}" (en, zh)`);

let text = argOf(process.argv, 'text');
const textFile = argOf(process.argv, 'text-file');
if (textFile) text = readFileSync(resolve(textFile), 'utf8');
if (!text || !text.trim()) fail('nothing to align: pass --text or --text-file');

const now = () => Number(process.hrtime.bigint() / 1000000n);

const loadStart = now();
const sherpa = require('sherpa-onnx-node');
const aligner = new sherpa.ForcedAligner({
    modelDir,
    lexicon: join(modelDir, 'lexicon.txt'),
    options: { beam: BEAM, retryBeam: RETRY_BEAM },
});
const loadMs = now() - loadStart;

const wav = readWav(resolve(wavPath));
const pcm = wav.sampleRate === SAMPLE_RATE
    ? wav.samples
    : resampleLinear(wav.samples, wav.sampleRate, SAMPLE_RATE);

const alignStart = now();
const stream = aligner.createStream();
stream.acceptWaveform({ samples: pcm, sampleRate: SAMPLE_RATE });
const result = aligner.compute(stream, text);
const alignMs = now() - alignStart;

const tier = result.tiers.find(entry => entry.name === 'words');
const intervals = (tier ? tier.intervals : []).filter(interval => interval.text);
const monotonic = intervals.every((word, index) => index === 0 || word.start >= intervals[index - 1].start);
const lastEnd = intervals.length > 0 ? intervals[intervals.length - 1].end : 0;
const coverage = wav.durationSec > 0 ? lastEnd / wav.durationSec : 0;

console.log(JSON.stringify({
    wav: wavPath,
    lang,
    modelDir,
    audioSec: Number(wav.durationSec.toFixed(2)),
    words: intervals.length,
    lastEnd: Number(lastEnd.toFixed(2)),
    coverage: Number(coverage.toFixed(3)),
    monotonic,
    loadMs,
    alignMs,
    first: intervals.slice(0, 3).map(word => ({ text: word.text, start: word.start, end: word.end })),
    last: intervals.slice(-3).map(word => ({ text: word.text, start: word.start, end: word.end })),
}, null, 2));

if (intervals.length === 0) fail('the aligner returned no words');
if (!monotonic) fail('word start times are not monotonic');
if (coverage < 0.5) fail(`the timeline only covers ${(coverage * 100).toFixed(1)}% of the audio`);
