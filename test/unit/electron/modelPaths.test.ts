import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// test/unit/electron/modelPaths.test.ts
// Both models ship in the installer and are read from its models directory: htdemucs (automix's CPU
// stems) and htdemucs_gpu (the beat FX' drum stem) are one file. What earlier versions downloaded into
// userData/models is deleted - only by exact name, and only there.

const require = createRequire(import.meta.url);
const {
    resolveModelFile, modelsPresent, legacyLeftovers, measureLeftovers, removeDownloadedLeftovers, MODEL_FILES, LEGACY_RUNTIME_BIN,
    DIRECTORY_MODELS, DIRECTORY_FILES, resolveModelDir, directoryModelsPresent, resolveAlignModel,
    TRANSCRIBE_MODEL_DIRS, resolveTranscribeModel, transcribeModelsPresent,
} = require('../../../electron/analysis/modelPaths.cjs');

let root: string;
let bundledDir: string;

const put = (dir: string, name: string, body = 'weights') => {
    writeFileSync(path.join(dir, MODEL_FILES[name]), body);
};

beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'folia-models-'));
    bundledDir = path.join(root, 'bundled');
    mkdirSync(bundledDir);
});

const rmdirs: string[] = [];

afterAll(() => {
    rmSync(root, { recursive: true, force: true });
    for (const dir of rmdirs) rmSync(dir, { recursive: true, force: true });
});

describe('finding model weights', () => {
    it('is null for a model that is nowhere', () => {
        expect(resolveModelFile([bundledDir], 'beat_this')).toBeNull();
        expect(modelsPresent([bundledDir])).toEqual({ beat_this: false, htdemucs: false, htdemucs_gpu: false });
    });

    it('reads both models from the installer\'s directory, htdemucs for both engines from one file', () => {
        put(bundledDir, 'beat_this');
        put(bundledDir, 'htdemucs');
        expect(resolveModelFile([bundledDir], 'beat_this')).toBe(path.join(bundledDir, 'beat_this-wgsl.bin'));
        expect(resolveModelFile([bundledDir], 'htdemucs')).toBe(path.join(bundledDir, 'htdemucs-wgsl.bin'));
        expect(resolveModelFile([bundledDir], 'htdemucs_gpu')).toBe(path.join(bundledDir, 'htdemucs-wgsl.bin'));
        expect(modelsPresent([bundledDir])).toEqual({ beat_this: true, htdemucs: true, htdemucs_gpu: true });
    });

    it('skips empty entries rather than resolving against the process working directory', () => {
        expect(resolveModelFile([null, undefined, '', bundledDir], 'htdemucs'))
            .toBe(path.join(bundledDir, 'htdemucs-wgsl.bin'));
        expect(resolveModelFile([], 'htdemucs')).toBeNull();
    });

    it('knows no small0 any more', () => {
        expect(resolveModelFile([bundledDir], 'beat_this_small')).toBeNull();
    });

    it('does not mistake a directory of that name for the weights file', () => {
        const oddDir = path.join(root, 'odd');
        mkdirSync(path.join(oddDir, 'htdemucs-wgsl.bin'), { recursive: true });
        // existsSync says yes for a directory, so this is the one shape of wrong answer that would
        // reach the runtime as a native load failure rather than as "no weights".
        expect(modelsPresent([oddDir]).htdemucs).toBe(false);
    });
});

describe('finding the forced-alignment model directories', () => {
    // A Kaldi aligner directory: six files, the same set the manifest pins. The user brings these -
    // they are not in the installer - so "is it there?" is the whole gate on the feature, and a
    // half-copy must read as "not there" rather than reach the native loader.
    const putAlign = (base: string, name: 'align-en' | 'align-zh', missing?: string) => {
        const dir = path.join(base, name);
        mkdirSync(dir, { recursive: true });
        for (const file of DIRECTORY_FILES as string[]) {
            if (file !== missing) writeFileSync(path.join(dir, file), 'model');
        }
        return dir;
    };

    it('is null for a language nobody supplied weights for', () => {
        expect(resolveModelDir([bundledDir], 'align_en')).toBeNull();
        expect(directoryModelsPresent([bundledDir])).toEqual({ align_en: false, align_zh: false });
        expect(resolveAlignModel([bundledDir], 'en')).toBeNull();
    });

    it('finds a complete directory and hands back its lexicon too', () => {
        const base = path.join(root, 'align-ok');
        const en = putAlign(base, 'align-en');
        expect(resolveModelDir([null, base], 'align_en')).toBe(en);
        expect(directoryModelsPresent([base])).toEqual({ align_en: true, align_zh: false });
        expect(resolveAlignModel([base], 'en')).toEqual({ modelDir: en, lexicon: path.join(en, 'lexicon.txt') });
        // No Japanese model exists yet: the answer is null rather than a path to something else.
        expect(resolveAlignModel([base], 'ja')).toBeNull();
    });

    it('does not take a directory with one file missing for the model', () => {
        const base = path.join(root, 'align-incomplete');
        putAlign(base, 'align-en', 'tree');
        expect(resolveModelDir([base], 'align_en')).toBeNull();
        expect(resolveAlignModel([base], 'en')).toBeNull();
    });

    it('does not take a file of the directory name for the model directory', () => {
        const base = path.join(root, 'align-file');
        mkdirSync(base);
        writeFileSync(path.join(base, DIRECTORY_MODELS.align_en), 'not a directory');
        expect(resolveModelDir([base], 'align_en')).toBeNull();
    });

    it('knows only the two languages the first version promises', () => {
        expect(Object.keys(DIRECTORY_MODELS).sort()).toEqual(['align_en', 'align_zh']);
    });
});

describe('what earlier versions downloaded', () => {
    const OLD = [
        'beat_this.onnx', 'htdemucs-v2.onnx', 'htdemucs.onnx',
        'htdemucs-v3.mnn', 'beat_this-wgsl.bin', 'htdemucs-wgsl.bin', 'beat_this-small-wgsl.bin',
    ];

    it('finds the old files and the old Python runtime by exact name, and deletes them', async () => {
        const downloads = path.join(root, 'userData-models');
        const exe = path.join(downloads, 'runtime', ...LEGACY_RUNTIME_BIN);
        mkdirSync(path.dirname(exe), { recursive: true });
        writeFileSync(exe, 'not really python');
        for (const name of OLD) writeFileSync(path.join(downloads, name), 'weights');
        writeFileSync(path.join(downloads, 'notes.txt'), 'mine');
        expect(legacyLeftovers([downloads]).sort()).toEqual([...OLD, 'runtime'].map(name => path.join(downloads, name)).sort());

        const { removed, bytes } = await removeDownloadedLeftovers(downloads);
        expect(removed).toHaveLength(OLD.length + 1);
        expect(bytes).toBe(OLD.length * 'weights'.length);
        expect(legacyLeftovers([downloads])).toEqual([]);
        expect(existsSync(path.join(downloads, 'notes.txt'))).toBe(true);
    });

    // A folder called `runtime` that is nothing of ours: only the old build's runtime - its interpreter
    // where that build put it - is ever deleted.
    it('does not take a folder called runtime for the old Python runtime', () => {
        const mine = path.join(root, 'someone-elses-runtime');
        mkdirSync(path.join(mine, 'runtime', 'bin'), { recursive: true });
        writeFileSync(path.join(mine, 'runtime', 'notes.txt'), 'mine');
        expect(legacyLeftovers([mine])).toEqual([]);
    });

    it('answers nothing for a directory that is not there', async () => {
        expect(await removeDownloadedLeftovers(path.join(root, 'never-made'))).toEqual({ removed: [], bytes: 0 });
    });

    // The folder an earlier version let the listener choose: measured for the prompt, the runtime whole,
    // and only the old files go when they say delete - their own things in it stay.
    it('measures what is left in a chosen folder, runtime included, and deletes only that', async () => {
        const chosen = path.join(root, 'chosen-models');
        const exe = path.join(chosen, 'runtime', ...LEGACY_RUNTIME_BIN);
        mkdirSync(path.dirname(exe), { recursive: true });
        writeFileSync(exe, 'python');
        writeFileSync(path.join(chosen, 'beat_this.onnx'), 'weights');
        mkdirSync(path.join(chosen, 'mine'));
        writeFileSync(path.join(chosen, 'mine', 'song.flac'), 'music');
        const { paths, bytes } = await measureLeftovers(chosen);
        expect(paths.sort()).toEqual([path.join(chosen, 'beat_this.onnx'), path.join(chosen, 'runtime')].sort());
        expect(bytes).toBe('python'.length + 'weights'.length);

        await removeDownloadedLeftovers(chosen);
        expect(await measureLeftovers(chosen)).toEqual({ paths: [], bytes: 0 });
        expect(existsSync(path.join(chosen, 'mine', 'song.flac'))).toBe(true);
    });

    it('measures nothing in a folder that is not there', async () => {
        expect(await measureLeftovers(path.join(root, 'unplugged-drive'))).toEqual({ paths: [], bytes: 0 });
    });
});


describe('finding the transcription model directories', () => {
    // M3-23: the same directory-shaped, user-supplied arrangement as the aligners, but the file names
    // differ per model (SenseVoice is a single ONNX export plus tokens; Qwen3-ASR is four files, one
    // of them under tokenizer/). Neither is shipped.

    const base = () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'folia-asr-'));
        rmdirs.push(dir);
        return dir;
    };

    const put = (root: string, name: string, files: string[]) => {
        const dir = path.join(root, name);
        for (const file of files) {
            const target = path.join(dir, file);
            mkdirSync(file.includes('/') ? path.dirname(target) : dir, { recursive: true });
            writeFileSync(target, 'weights');
        }
        return dir;
    };

    const SENSEVOICE_FILES = ['model.int8.onnx', 'tokens.txt'];
    const QWEN_FILES = [
        'conv_frontend.onnx', 'encoder.int8.onnx', 'decoder.int8.onnx',
        'tokenizer/vocab.json', 'tokenizer/merges.txt',
    ];

    it('is null for both models when neither directory is there', () => {
        const root = base();
        expect(resolveTranscribeModel([root], 'sensevoice')).toBeNull();
        expect(resolveTranscribeModel([root], 'qwen3-asr')).toBeNull();
        expect(transcribeModelsPresent([root])).toEqual({ sensevoice: false, qwen3_asr: false });
    });

    it('finds the SenseVoice export and hands back the model and the token table', () => {
        const root = base();
        const dir = put(root, 'asr-sensevoice', SENSEVOICE_FILES);
        expect(resolveTranscribeModel([null, root], 'sensevoice')).toEqual({
            kind: 'sensevoice',
            modelDir: dir,
            model: path.join(dir, 'model.int8.onnx'),
            tokens: path.join(dir, 'tokens.txt'),
        });
        expect(transcribeModelsPresent([root])).toEqual({ sensevoice: true, qwen3_asr: false });
    });

    it('finds Qwen3-ASR and hands back the tokenizer DIRECTORY, not a file inside it', () => {
        // sherpa's Qwen3 tokenizer takes the directory and reads vocab.json from inside; passing the
        // file was a native crash in the probe.
        const root = base();
        const dir = put(root, 'asr-qwen3-0.6b', QWEN_FILES);
        expect(resolveTranscribeModel([root], 'qwen3-asr')).toEqual({
            kind: 'qwen3-asr',
            modelDir: dir,
            convFrontend: path.join(dir, 'conv_frontend.onnx'),
            encoder: path.join(dir, 'encoder.int8.onnx'),
            decoder: path.join(dir, 'decoder.int8.onnx'),
            tokenizer: path.join(dir, 'tokenizer'),
        });
        expect(transcribeModelsPresent([root])).toEqual({ sensevoice: false, qwen3_asr: true });
    });

    it('does not take a directory with one file missing for the model', () => {
        const root = base();
        put(root, 'asr-sensevoice', ['model.int8.onnx']);
        put(root, 'asr-qwen3-0.6b', QWEN_FILES.filter((file) => file !== 'tokenizer/merges.txt'));
        expect(resolveTranscribeModel([root], 'sensevoice')).toBeNull();
        expect(resolveTranscribeModel([root], 'qwen3-asr')).toBeNull();
    });

    it('does not take a file of the directory name for the model directory', () => {
        const root = base();
        writeFileSync(path.join(root, TRANSCRIBE_MODEL_DIRS.asr_sensevoice), 'not a directory');
        expect(resolveTranscribeModel([root], 'sensevoice')).toBeNull();
    });

    it('keeps the aligner answer to aligner keys when transcription models are present', () => {
        // directoryModelsPresent is the payload of 'lyrics-align-models'; adding ASR directories must
        // not add keys to it, or the settings row asking for en/zh would see two models.
        const root = base();
        put(root, 'asr-sensevoice', SENSEVOICE_FILES);
        put(root, 'asr-qwen3-0.6b', QWEN_FILES);
        expect(directoryModelsPresent([root])).toEqual({ align_en: false, align_zh: false });
        expect(Object.keys(DIRECTORY_MODELS).sort()).toEqual(['align_en', 'align_zh']);
    });
});
