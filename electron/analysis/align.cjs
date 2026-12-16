const { resolveAlignModel } = require('./modelPaths.cjs');
const { loadSherpa } = require('./sherpaNode.cjs');

// electron/analysis/align.cjs
// Forced alignment of one song's lyric lines against its vocal track: the models and the call.
//
// sherpa-onnx's `compute()` is a synchronous native call, like the onnxruntime `run()` this worker was
// built for (see worker.cjs): it blocks the event loop it runs on for as long as the model thinks. That
// is why this file exists in the analysis worker rather than anywhere in the main process or the
// renderer - a blocked main process is a window Windows paints as "not responding".
//
// The aligner is a Kaldi acoustic model DIRECTORY, not a shipped file (modelPaths.cjs,
// shared/modelManifest.json): the user brings the weights, so a missing directory is answered as
// `declined` with a reason, never as a crash and never as a download. First version promises English and
// Chinese only - those are the two converted models that exist; Japanese would need its own model and a
// tokeniser.
//
// Per line, not per song: the probe (docs/plans/m3-04-align-probe.md) measured the model collapsing
// timestamps in long silences (coverage 74.1%, median error 1917ms at the default beam), and the fix is
// a window around the line - the line's own times plus PAD_SECONDS either side - so each alignment sees
// speech rather than a track's worth of quiet. { beam: 40, retryBeam: 100 } are the probe's numbers;
// retryBeam must stay above beam or the C API refuses the config.

/** The aligner's native sample rate. Everything handed to `acceptWaveform` is this rate. */
const SAMPLE_RATE = 16000;

/**
 * Room either side of a line's times. The line-level lyrics this runs on come from LRC files, whose
 * times are off by a few hundred ms on a good day; padding buys the alignment the chance to hear the
 * first and last phoneme of the line instead of starting mid-word.
 */
const PAD_SECONDS = 0.3;

/** The word tier's noise floor: a window shorter than this is a broken line, not a very fast one. */
const MIN_WINDOW_SECONDS = 0.05;

const BEAM = 40;
const RETRY_BEAM = 100;

/** A guard for the reply's size and the slice's memory: 20 minutes of 16kHz mono. */
const MAX_SAMPLES = SAMPLE_RATE * 60 * 20;

/** Lines per request. A lyric document is a few dozen; this only stops a malformed request. */
const MAX_LINES = 5000;

const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);

/** The live aligner: `{ language, modelDir, aligner }`, or null. One language at a time - a song is one. */
let loaded = null;
/** sherpa-onnx-node, required once. Kept even when the aligner is released: the addon is the expensive part. */
let sherpa = null;

/**
 * The aligner for `language`, loaded on first use and kept until released.
 *
 * Loading reads the Kaldi model (50MB for English, 33MB for Chinese) and builds the network - measured
 * at 1.5s for Chinese on this machine - so it is not something to do per line. Keeping it costs a few
 * hundred MB while the worker lives; the host stops an idle worker after two minutes anyway
 * (host.cjs IDLE_MS), which is where that memory goes back.
 */
const alignerFor = (language, dirs) => {
    const target = resolveAlignModel(dirs, language);
    if (!target) {
        const name = language === 'en' ? 'English' : 'Chinese';
        throw new Error(`no ${name} aligner in ${dirs.join(', ') || '(no model directories)'} - `
            + `put the ${language === 'en' ? 'align-en' : 'align-zh'} model directory there, or install the lyrics-align models`);
    }
    if (loaded?.modelDir === target.modelDir) return loaded.aligner;
    if (!sherpa) {
        try {
            sherpa = loadSherpa();
        } catch (error) {
            throw new Error(`sherpa-onnx-node could not be loaded: ${error?.message || error}`, { cause: error });
        }
    }
    loaded = null;
    const started = Date.now();
    const aligner = new sherpa.ForcedAligner({
        modelDir: target.modelDir,
        lexicon: target.lexicon,
        options: { beam: BEAM, retryBeam: RETRY_BEAM },
    });
    loaded = { language, modelDir: target.modelDir, aligner };
    console.log(`[align] loaded ${language} (${target.modelDir}) in ${Date.now() - started}ms, rss ${rssMb()}MB`);
    return aligner;
};

/**
 * Linear-interpolation resampling to SAMPLE_RATE. The probe's wav.mjs does the same thing; it is here
 * rather than in the renderer so the worker can be handed a decoded track at whatever rate the decode
 * chain produced and still align it correctly. Good enough for alignment: the acoustic model is trained
 * on 16kHz speech, and nothing downstream needs the anti-aliasing a sinc filter would buy.
 */
const resampleLinear = (samples, fromRate, toRate) => {
    if (fromRate === toRate) return samples;
    const ratio = fromRate / toRate;
    const length = Math.round(samples.length / ratio);
    const out = new Float32Array(length);
    for (let i = 0; i < length; i += 1) {
        const position = i * ratio;
        const before = Math.floor(position);
        const after = Math.min(before + 1, samples.length - 1);
        const fraction = position - before;
        out[i] = samples[before] * (1 - fraction) + samples[after] * fraction;
    }
    return out;
};

/** The part of the track this line is aligned against: `{ start, end }` in seconds, padded and clamped. */
const windowFor = (line, duration) => {
    const start = Math.max(0, line.start - PAD_SECONDS);
    const end = Math.min(duration, line.end + PAD_SECONDS);
    return { start, end };
};

/**
 * The words tier's intervals, mapped back to track time and checked for the shape a broken alignment
 * takes. `windowStart` is where the slice begins; the C API reports times inside the slice.
 */
const wordsFrom = (result, windowStart, windowSeconds) => {
    const tier = result?.tiers?.find(entry => entry.name === 'words');
    const intervals = (tier?.intervals || []).filter(interval => interval && interval.text);
    if (intervals.length === 0) return { words: [], coverage: 0, reason: 'nothing in the line could be aligned' };
    const words = [];
    let lastEnd = -Infinity;
    for (const interval of intervals) {
        const start = Number(interval.start);
        const end = Number(interval.end);
        // The C API reports a monotonic sequence; one that is not means the alignment failed rather than
        // produced very fast singing, and handing it to the player would draw words going backwards.
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < lastEnd - 0.001 || end <= start) {
            return { words: [], coverage: 0, reason: 'the aligned times are not monotonic' };
        }
        lastEnd = end;
        words.push({
            text: String(interval.text),
            start: Math.round((windowStart + start) * 1000) / 1000,
            end: Math.round((windowStart + end) * 1000) / 1000,
        });
    }
    return { words, coverage: Math.min(1, lastEnd / windowSeconds) };
};

/** One line's alignment: its padded window cut from `pcm`, the text handed to the model. */
const alignLine = (aligner, pcm, duration, line) => {
    const text = String(line?.text ?? '').trim();
    if (!text) return { words: [], coverage: 0, reason: 'the line has no text' };
    const { start, end } = windowFor(line, duration);
    const windowSeconds = end - start;
    if (!(windowSeconds >= MIN_WINDOW_SECONDS)) return { words: [], coverage: 0, reason: 'the line window is too short' };
    const from = Math.round(start * SAMPLE_RATE);
    const to = Math.min(pcm.length, Math.round(end * SAMPLE_RATE));
    const slice = pcm.subarray(from, to);
    if (slice.length === 0) return { words: [], coverage: 0, reason: 'the line window is outside the audio' };
    try {
        const stream = aligner.createStream();
        stream.acceptWaveform({ samples: slice, sampleRate: SAMPLE_RATE });
        return wordsFrom(aligner.compute(stream, text), start, slice.length / SAMPLE_RATE);
    } catch (error) {
        return { words: [], coverage: 0, reason: `the aligner failed: ${error?.message || error}` };
    }
};

/**
 * Aligns every line of one song.
 *
 * `request` = `{ language: 'en' | 'zh', samples: Float32Array, sampleRate, lines: [{ text, start, end }] }`,
 * where `samples` is mono audio at `sampleRate` (resampled here to 16kHz) and the lines carry their
 * line-level times in seconds. Answers `{ language, sampleRate, lines: [{ words, coverage, reason? }] }`.
 *
 * A line that cannot be aligned gets its reason and no words; the caller decides whether the song's
 * coverage is good enough to write. A missing model throws, which the worker turns into `declined` -
 * `null` with a reason would be indistinguishable from an empty result.
 */
const runAlign = (request, dirs) => {
    const language = request?.language;
    if (language !== 'en' && language !== 'zh') throw new Error(`no aligner for language "${language}"`);
    const samples = request?.samples;
    if (!samples || typeof samples.length !== 'number' || samples.length === 0) throw new Error('the request carries no audio');
    if (samples.length > MAX_SAMPLES) throw new Error(`${samples.length} samples is longer than ${MAX_SAMPLES / SAMPLE_RATE}s of audio`);
    const sampleRate = Number(request?.sampleRate);
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new Error(`the audio's sample rate is ${request?.sampleRate}`);
    const lines = request?.lines;
    if (!Array.isArray(lines) || lines.length === 0) throw new Error('the request carries no lyric lines');
    if (lines.length > MAX_LINES) throw new Error(`${lines.length} lyric lines is more than ${MAX_LINES}`);

    const aligner = alignerFor(language, dirs);
    const pcm = resampleLinear(Float32Array.from(samples), sampleRate, SAMPLE_RATE);
    const duration = pcm.length / SAMPLE_RATE;
    const started = Date.now();
    const aligned = lines.map(line => alignLine(aligner, pcm, duration, line));
    console.log(`[align] ${lines.length} lines in ${((Date.now() - started) / 1000).toFixed(1)}s, rss ${rssMb()}MB`);
    return { language, sampleRate: SAMPLE_RATE, lines: aligned };
};

/** Frees the aligner in this process: the worker's 'release' request and its death are the two ways. */
const release = () => {
    if (!loaded) return true;
    loaded = null;
    if (typeof global.gc === 'function') global.gc();
    console.log(`[align] released, rss ${rssMb()}MB`);
    return true;
};

module.exports = {
    SAMPLE_RATE, PAD_SECONDS, BEAM, RETRY_BEAM,
    resampleLinear, windowFor, wordsFrom, alignLine, runAlign, release,
};
