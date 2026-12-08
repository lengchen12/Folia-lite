// dev/align/asr-cli.mjs
// The smallest thing that proves the transcription models work on this machine: give it a wav (a
// vocal stem, a song, anything mono at any rate) and it prints what the model heard, per 25s window.
//
// It runs the APP's own code - electron/analysis/transcribe.cjs, the same file the analysis worker
// dispatches - rather than a copy of the settings, so what this prints is what a lyric draft would be
// cut from. The wav reader and resampler are the aligner CLI's (dev/align/wav.mjs), for the same reason.
//
//   node dev/align/asr-cli.mjs --wav vocals.wav
//   node dev/align/asr-cli.mjs --wav song.wav --kind qwen3-asr --models models
//
// `--kind` defaults to 'auto' (whichever model directory exists, preferring SenseVoice). `--models` is
// a comma-separated list of model roots, default `models` in the repo: a root that holds
// `asr-sensevoice/` and/or `asr-qwen3-0.6b/`.
//
// Prints one JSON object. Exits non-zero when the audio produced no usable speech characters - the
// shape that would make a lyric draft of "嗯" everywhere.

import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWav } from './wav.mjs';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const transcribe = require(join(REPO, 'electron', 'analysis', 'transcribe.cjs'));

const argOf = (argv, name) => {
    const at = argv.indexOf(`--${name}`);
    return at >= 0 ? argv[at + 1] : undefined;
};

const fail = (message, code = 1) => {
    console.error(`[asr] ${message}`);
    process.exit(code);
};

const wavPath = argOf(process.argv, 'wav');
if (!wavPath) fail('usage: --wav <file> [--kind auto|sensevoice|qwen3-asr] [--models <dir>[,<dir>]]');
const kind = argOf(process.argv, 'kind') || 'auto';
const outPath = argOf(process.argv, 'out');
const models = (argOf(process.argv, 'models') || join(REPO, 'models'))
    .split(',')
    .map(entry => resolve(entry.trim()))
    .filter(Boolean);

const wav = readWav(resolve(wavPath));
const started = Date.now();
let result;
try {
    result = transcribe.runTranscribe({ kind, samples: wav.samples, sampleRate: wav.sampleRate }, models);
} catch (error) {
    fail(error?.message || String(error));
}
const elapsedMs = Date.now() - started;

const report = {
    wav: wavPath,
    kind: result.kind,
    modelDirs: models,
    audioSec: Number(wav.durationSec.toFixed(2)),
    sampleRate: wav.sampleRate,
    resampledTo: result.sampleRate,
    loadMs: result.loadMs,
    elapsedMs,
    rtf: Number((elapsedMs / 1000 / Math.max(wav.durationSec, 1e-3)).toFixed(2)),
    windows: result.chunks.length,
    chars: result.chars,
    chunks: result.chunks.map(chunk => ({
        startSec: chunk.startSec,
        endSec: chunk.endSec,
        chars: transcribe.speechChars(chunk.text),
        text: chunk.text,
    })),
};
// Written when asked, because PowerShell's `>` re-encodes stdout as UTF-16 and these reports get read
// by scripts afterwards.
if (outPath) writeFileSync(resolve(outPath), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));

if (result.chars === 0) fail('the model heard no speech characters in this audio', 2);
