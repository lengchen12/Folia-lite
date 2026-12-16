const { resolveTranscribeModel, transcribeModelsPresent } = require('./modelPaths.cjs');
const { resampleLinear } = require('./align.cjs');
const { loadSherpa } = require('./sherpaNode.cjs');

// electron/analysis/transcribe.cjs
// Speech-to-text for one song's vocal stem: the models and the call, in the process that owns no window.
//
// This is the first half of M3-23 ("a song without lyrics gets a draft"): the renderer separates the
// vocals (htdemucs, via vocalTrackStem.ts), hands the whole stem here, and gets back text per 25s chunk.
// The chunk times are rough on purpose - the caller cuts lines from them and lets align.cjs place the
// characters (M3-04's aligner), because neither ASR model here reports word times (measured: both
// expose an empty `timestamps` array).
//
// Why chunks: measured in docs/plans/m3-23-asr-probe.md. SenseVoice on a 250s track whole is 25.4% WER,
// chunked at 25s it is 8.3%; Qwen3-ASR goes from 39%/34% line recovery to 91%/97%; Paraformer crashes on
// long input with an empty result. 25s + 1s overlap, merged by longest common suffix/prefix.
//
// Two models, one code path (the probe's second round):
//   - sensevoice: 226MB, CPU, ~370MB RSS, 4min song 6-10s. The default.
//   - qwen3-asr:  937MB, CPU, ~3GB RSS, 4min song 27-29s. Noticeably better on real songs, optional.
// Both are `OfflineRecognizer` configs of the same sherpa-onnx-node addon; the only difference is which
// model block is filled. Neither model file here is packaged: the user brings them (modelPaths.cjs).
//
// Synchronous native calls, like align.cjs: `decode()` blocks the thread it runs on, which is why this
// file lives in the analysis worker rather than the main process (see worker.cjs' header).

/** Both models' native sample rate. Everything handed to `acceptWaveform` is this rate. */
const SAMPLE_RATE = 16000;

/** One decode window. See the header for the measurements behind 25s. */
const CHUNK_SECONDS = 25;

/**
 * What neighbouring windows share: the last second of one is the first second of the next, so a word
 * cut by a boundary is heard twice. `mergeOverlap` drops the duplicate text.
 */
const OVERLAP_SECONDS = 1;

/** A guard for the reply's size and the slice's memory: 20 minutes of 16kHz mono. */
const MAX_SAMPLES = SAMPLE_RATE * 60 * 20;

/** Guards a malformed request rather than a real one: 20 minutes at 25s is 48 windows. */
const MAX_CHUNKS = 200;

/**
 * A chunk with fewer "speech characters" than this is dropped: below two, the model heard a breath,
 * a cymbal or an "嗯", not a line. Instrumentals came back as 0-5 characters in the probe, and this is
 * the rule that keeps them out of the lyric draft.
 */
const MIN_SPEECH_CHARS = 2;

/** Threads per model. SenseVoice saturates around four; Qwen3-ASR's decoder keeps scaling to eight. */
const SENSEVOICE_THREADS = 4;
const QWEN3_THREADS = 8;

const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);

/** The live recogniser: `{ kind, modelDir, recognizer }`, or null. One at a time - a song is one model. */
let loaded = null;
/** sherpa-onnx-node, required once. Kept even when the recogniser is released: the addon is the expensive part. */
let sherpa = null;

/** `china` for the Chinese model, `english` for the other; only used in log lines. */
const nameOf = kind => (kind === 'qwen3-asr' ? 'Qwen3-ASR' : 'SenseVoice');

/**
 * The recogniser for `kind`, loaded on first use and kept until released (host.cjs stops an idle worker
 * after two minutes, which is where the memory goes back). Loading is 1-4s and the model is 226MB-937MB,
 * so not something to do per chunk.
 */
const recognizerFor = (kind, dirs) => {
    const target = resolveTranscribeModel(dirs, kind);
    if (!target) {
        throw new Error(`no ${nameOf(kind)} ASR model in ${dirs.join(', ') || '(no model directories)'} - `
            + `put the ${kind === 'qwen3-asr' ? 'asr-qwen3-0.6b' : 'asr-sensevoice'} model directory there`);
    }
    if (loaded?.modelDir === target.modelDir) return loaded.recognizer;
    if (!sherpa) {
        try {
            sherpa = loadSherpa();
        } catch (error) {
            throw new Error(`sherpa-onnx-node could not be loaded: ${error?.message || error}`, { cause: error });
        }
    }
    loaded = null;
    const started = Date.now();
    const featConfig = { sampleRate: SAMPLE_RATE, featureDim: 80 };
    const numThreads = kind === 'qwen3-asr' ? QWEN3_THREADS : SENSEVOICE_THREADS;
    // The shapes below are sherpa-onnx-node's own: only one model block is filled, and for Qwen3 the
    // tokenizer is a FILE (tokenizer/vocab.json), not the single tokens.txt SenseVoice reads.
    const modelConfig = kind === 'qwen3-asr'
        ? {
            qwen3Asr: {
                convFrontend: target.convFrontend,
                encoder: target.encoder,
                decoder: target.decoder,
                tokenizer: target.tokenizer,
                // The probe's defaults: greedy decoding, no sampling, the model's own 512/256 caps.
                maxTotalLen: 512,
                maxNewTokens: 256,
                temperature: 0,
                topP: 0,
                seed: 1,
            },
            tokens: '',
            numThreads,
            provider: 'cpu',
            debug: 0,
        }
        : {
            senseVoice: { model: target.model, useInverseTextNormalization: false },
            tokens: target.tokens,
            numThreads,
            provider: 'cpu',
            debug: 0,
        };
    const recognizer = new sherpa.OfflineRecognizer({
        featConfig,
        modelConfig,
        ...(kind === 'qwen3-asr' ? { decodingMethod: 'greedy_search', maxActivePaths: 4 } : {}),
    });
    loaded = { kind, modelDir: target.modelDir, recognizer };
    console.log(`[transcribe] loaded ${nameOf(kind)} (${target.modelDir}) in ${Date.now() - started}ms, rss ${rssMb()}MB`);
    return recognizer;
};

/** Characters that count as speech: Han script, plus latin words as one each (a word is one syllable or more). */
const speechChars = (text) => {
    const han = (text.match(/\p{Script=Han}/gu) || []).length;
    const words = (text.match(/[A-Za-z']+/g) || []).length;
    return han + words;
};

/** Drops what a chunk of audio had that is not a line: empty text and one-syllable noises. */
/**
 * What a chunk needs to be worth keeping. Latin words stand on their own - an English line can be one
 * word ("hello") - and anything without one needs two DIFFERENT hanzi: the probe's instrumentals came
 * back as one repeated noise character ("嗯嗯嗯嗯...", 11-17 of them), which a plain length check
 * would keep. Deliberately crude: a guard against instrumentals and breaths, not a language model.
 */
const speechLike = (text) => {
    if ((text.match(/[A-Za-z']{2,}/g) || []).length > 0) return true;
    const han = text.match(/\p{Script=Han}/gu) || [];
    return new Set(han).size >= MIN_SPEECH_CHARS;
};

/**
 * The part of `next` that a window overlap did not already say.
 *
 * The last `size` characters of `previous` are compared with the first `size` of `next`, longest first.
 * Four characters is the floor: a two-character overlap on Chinese text would merge unrelated lines
 * that happen to share a word. Fully-contained text means the overlap covered the whole window - the
 * window heard only the tail of what the previous one said - and comes back as the empty string.
 */
const mergeOverlap = (previous, next) => {
    for (let size = Math.min(previous.length, next.length); size >= 4; size -= 1) {
        if (previous.endsWith(next.slice(0, size))) return next.slice(size);
    }
    return next;
};

/** One window: decode, and answer its text ('' when the model heard nothing). */
const decodeWindow = (recognizer, pcm, fromSample, toSample) => {
    const stream = recognizer.createStream();
    stream.acceptWaveform({ samples: pcm.subarray(fromSample, toSample), sampleRate: SAMPLE_RATE });
    recognizer.decode(stream);
    return String(recognizer.getResult(stream)?.text ?? '').trim();
};

/**
 * Transcribes one vocal stem.
 *
 * `request` = `{ kind?: 'sensevoice' | 'qwen3-asr' | 'auto', samples: Float32Array, sampleRate }`, where
 * `samples` is the whole vocal track, mono, at `sampleRate` (resampled here to 16kHz; the caller already
 * decodes at 44.1kHz). Answers
 * `{ kind, sampleRate, loadMs, chunks: [{ startSec, endSec, text }], chars }` - `chunks` without the
 * dropped windows, `chars` the speech characters in the kept text.
 *
 * A missing model throws, which the worker turns into `declined` - `null` with a reason would be
 * indistinguishable from "the vocal stem was silent".
 */
const runTranscribe = (request, dirs) => {
    const samples = request?.samples;
    if (!samples || typeof samples.length !== 'number' || samples.length === 0) throw new Error('the request carries no audio');
    if (samples.length > MAX_SAMPLES) throw new Error(`${samples.length} samples is longer than ${MAX_SAMPLES / SAMPLE_RATE}s of audio`);
    const sampleRate = Number(request?.sampleRate);
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new Error(`the audio's sample rate is ${request?.sampleRate}`);

    // 'auto' means "whichever model is on disk", preferring the cheap one: a listener who installed
    // both has not asked for the 3GB one by choosing nothing.
    const asked = request?.kind ?? 'auto';
    if (asked !== 'auto' && asked !== 'sensevoice' && asked !== 'qwen3-asr') throw new Error(`no such ASR model "${asked}"`);
    const present = transcribeModelsPresent(dirs);
    const kind = asked !== 'auto'
        ? asked
        : present.sensevoice
            ? 'sensevoice'
            : present.qwen3_asr
                ? 'qwen3-asr'
                : null;
    if (!kind) {
        throw new Error(`no ASR model in ${dirs.join(', ') || '(no model directories)'} - `
            + 'put the asr-sensevoice or asr-qwen3-0.6b model directory there');
    }

    const started = Date.now();
    const recognizer = recognizerFor(kind, dirs);
    const loadMs = Date.now() - started;
    const pcm = resampleLinear(Float32Array.from(samples), sampleRate, SAMPLE_RATE);
    const totalSamples = pcm.length;
    // The anchoring pass wants finer clocks than a lyric draft does: 25 s windows are the accuracy
    // sweet spot for text, but a line placed inside one is only good to a few seconds. The caller may
    // ask for shorter windows (2..25 s) and pay the WER for a finer timeline.
    const askedWindow = Number(request?.chunkSeconds);
    const chunkSeconds = Number.isFinite(askedWindow) && askedWindow > 0
        ? Math.min(CHUNK_SECONDS, Math.max(2, askedWindow))
        : CHUNK_SECONDS;
    const overlapSeconds = Math.min(OVERLAP_SECONDS, chunkSeconds * 0.2);
    const windowSamples = Math.round(chunkSeconds * SAMPLE_RATE);
    const stepSamples = Math.round((chunkSeconds - overlapSeconds) * SAMPLE_RATE);

    const chunks = [];
    let previousText = '';
    for (let from = 0; from < totalSamples; from += stepSamples) {
        if (chunks.length >= MAX_CHUNKS) throw new Error(`the audio is ${MAX_CHUNKS} windows long, more than ${MAX_CHUNKS * CHUNK_SECONDS}s`);
        const to = Math.min(totalSamples, from + windowSamples);
        const raw = decodeWindow(recognizer, pcm, from, to);
        // Overlap only makes sense between windows that both carried speech; after a silent chunk
        // there is nothing to compare with, so the text stands as the model gave it.
        const text = previousText ? mergeOverlap(previousText, raw) : raw;
        if (previousText && !text && raw === '') {
            // Fully covered by the overlap: nothing new in this window.
        } else if (!speechLike(text)) {
            // A noise, not a line. It also breaks the overlap chain: the next window must not be
            // merged against text we did not keep.
            previousText = '';
            continue;
        }
        previousText = text;
        chunks.push({
            startSec: Math.round((from / SAMPLE_RATE) * 1000) / 1000,
            endSec: Math.round((to / SAMPLE_RATE) * 1000) / 1000,
            text,
        });
    }

    const chars = chunks.reduce((sum, chunk) => sum + speechChars(chunk.text), 0);
    console.log(`[transcribe] ${kind}: ${chunks.length} windows, ${chars} chars in ${((Date.now() - started) / 1000).toFixed(1)}s, `
        + `load ${loadMs}ms, rss ${rssMb()}MB`);
    return { kind, sampleRate: SAMPLE_RATE, loadMs, chunks, chars };
};

/** Frees the recogniser in this process: the worker's 'release' request and its death are the two ways. */
const release = () => {
    if (!loaded) return true;
    loaded = null;
    if (typeof global.gc === 'function') global.gc();
    console.log(`[transcribe] released, rss ${rssMb()}MB`);
    return true;
};

module.exports = {
    SAMPLE_RATE, CHUNK_SECONDS, OVERLAP_SECONDS, MIN_SPEECH_CHARS,
    speechChars, speechLike, mergeOverlap, runTranscribe, release,
};
