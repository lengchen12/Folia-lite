import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    bufferVerified, bundledModels, modelDirectoryVerified, modelFiles, modelKey, modelPresent, selectModels, sha256,
} from '../../../build/modelFiles.mjs';

// test/unit/electron/modelManifest.test.ts
// shared/modelManifest.json describes two shapes of model now: the two single files the installer
// carries, and the two forced-alignment directories the user brings. build/modelFiles.mjs is the one
// reading of those shapes - the fetcher and this test both go through it, so a manifest entry that
// would verify as "present" on a half-copy is caught here rather than by a native loader later.

type ModelSpec = { name: string; bytes: number; sha256: string };
type Model = {
    name: string;
    kind?: 'directory';
    file?: string;
    dir?: string;
    archive?: string;
    urls?: string[];
    bytes?: number;
    sha256?: string;
    files?: ModelSpec[];
    enables?: string;
    license?: string;
};

let root: string;
let manifest: { models: Model[] };

beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'folia-manifest-'));
    manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'shared', 'modelManifest.json'), 'utf8')) as { models: Model[] };
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('the manifest itself', () => {
    it('keeps the two shipped models as single files, each pinned by bytes and sha256', () => {
        const shipped = manifest.models.filter(model => model.kind !== 'directory');
        expect(shipped.map(model => model.name)).toEqual(['beat_this', 'htdemucs']);
        for (const model of shipped) {
            expect(model.file).toMatch(/-wgsl\.bin$/);
            expect(model.bytes).toBeGreaterThan(0);
            expect(model.sha256).toMatch(/^[0-9a-f]{64}$/);
        }
    });

    it('describes each aligner as a directory of six files, each pinned the same way', () => {
        const aligners = manifest.models.filter(model => model.kind === 'directory' && /^align_/.test(model.name));
        expect(aligners.map(model => model.name)).toEqual(['align_en', 'align_zh']);
        for (const model of aligners) {
            expect(model.dir).toMatch(/^align-(en|zh)$/);
            expect(model.archive).toMatch(/\.tar\.bz2$/);
            expect(model.urls?.length).toBeGreaterThan(0);
            expect(model.files?.map(file => file.name).sort()).toEqual(
                ['final.alimdl', 'lda.mat', 'lexicon.txt', 'meta.json', 'phones.txt', 'tree'],
            );
            for (const file of model.files ?? []) {
                expect(file.bytes).toBeGreaterThan(0);
                expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
            }
        }
    });
    it('describes the two transcription models as user-supplied directories, Qwen first-class', () => {
        // M3-23. Same shape as the aligners, and the file lists are per model: SenseVoice is an ONNX
        // export plus a token table, Qwen3-ASR is four files with two of them under tokenizer/.
        const asr = manifest.models.filter(model => /^asr_/.test(model.name));
        expect(asr.map(model => model.name)).toEqual(['asr_sensevoice', 'asr_qwen3']);
        const [sense, qwen] = asr;
        expect(modelFiles(sense).map((file: ModelSpec) => file.name).sort()).toEqual(['model.int8.onnx', 'tokens.txt']);
        expect(modelFiles(qwen).map((file: ModelSpec) => file.name).sort()).toEqual([
            'conv_frontend.onnx', 'decoder.int8.onnx', 'encoder.int8.onnx',
            'tokenizer/merges.txt', 'tokenizer/tokenizer_config.json', 'tokenizer/vocab.json',
        ]);
        for (const model of asr) {
            expect(model.kind).toBe('directory');
            expect(model.dir).toMatch(/^asr-/);
            expect(model.archive).toMatch(/^sherpa-onnx-.*\.tar\.bz2$/);
            expect(model.urls?.[0]).toMatch(/\/asr-models\//);
            // Neither is shipped: bundledModels below asserts the default fetch stays the two weights.
            expect(model.enables).toBe('lyricsDraft');
            for (const file of model.files ?? []) {
                expect(file.bytes).toBeGreaterThan(0);
                expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
            }
        }
        // Apache-2.0 is the reason Qwen3-ASR is the one the component page may offer as a download;
        // SenseVoice's licence is its own, not Apache.
        expect(qwen.license).toBe('Apache-2.0');
        expect(sense.license).toContain('SenseVoice');
    });
});

describe('reading a model of either shape', () => {
    const contents: Array<[string, string]> = [
        ['meta.json', '{}'],
        ['final.alimdl', 'aligner model bytes'],
        ['tree', 'tree bytes'],
        ['lda.mat', 'lda bytes'],
        ['phones.txt', 'phones bytes'],
        ['lexicon.txt', 'lexicon bytes'],
    ];
    const specOfContent = ([name, content]: [string, string]): ModelSpec => ({
        name, bytes: Buffer.byteLength(content), sha256: sha256(Buffer.from(content)),
    });
    // A directory model with the manifest's shape but small files: the real aligner pins a 50 MiB
    // final.alimdl and this test would spend seconds copying it just to prove the hash check.
    const fake: Model = {
        name: 'fake_align', kind: 'directory', dir: 'align-fake', files: contents.map(specOfContent),
    };
    const writeFake = (dir: string) => {
        mkdirSync(dir, { recursive: true });
        for (const [name, content] of contents) writeFileSync(path.join(dir, name), content);
    };

    it('lists one file for a single-file model and every file for a directory', () => {
        const [single, directory] = [manifest.models[0], manifest.models[2]];
        expect(modelFiles(single)).toEqual([{ name: single.file, bytes: single.bytes, sha256: single.sha256 }]);
        expect(modelFiles(directory)).toHaveLength(6);
        expect(modelFiles(fake).map((file: ModelSpec) => file.name)).toEqual(contents.map(([name]) => name));
    });

    it('calls a directory copy intact only when every file matches its bytes and hash', () => {
        const good = path.join(root, 'good');
        writeFake(good);
        expect(modelDirectoryVerified(good, fake)).toBe(true);

        const wrong = path.join(root, 'wrong');
        writeFake(wrong);
        writeFileSync(path.join(wrong, 'tree'), Buffer.alloc(Buffer.byteLength('tree bytes'), 1));
        expect(modelDirectoryVerified(wrong, fake)).toBe(false);
        // A file of the right size and the wrong bytes is the shape a truncated or substituted
        // download takes; length alone must not pass.
        expect(bufferVerified(Buffer.alloc(Buffer.byteLength('tree bytes'), 1), specOfContent(['tree', 'tree bytes']))).toBe(false);

        const short = path.join(root, 'short');
        writeFake(short);
        writeFileSync(path.join(short, 'tree'), Buffer.from('tree'));
        expect(modelDirectoryVerified(short, fake)).toBe(false);

        const missing = path.join(root, 'missing');
        writeFake(missing);
        rmSync(path.join(missing, 'lexicon.txt'));
        expect(modelDirectoryVerified(missing, fake)).toBe(false);
    });

    it('does not take a directory of the model file name for the single file', () => {
        const model = manifest.models[0];
        const dir = path.join(root, 'file-is-a-dir');
        mkdirSync(path.join(dir, model.file as string), { recursive: true });
        expect(modelPresent(dir, model)).toBe(false);
    });
});

describe('what `npm run models` and `--only` fetch', () => {
    it('fetches only the shipped files by default; the aligners are the user\'s', () => {
        expect(bundledModels(manifest.models).map((model: Model) => model.name)).toEqual(['beat_this', 'htdemucs']);
    });

    it('lets --only name a directory model by name or by folder', () => {
        const aligner = manifest.models[2];
        for (const name of [aligner.name, aligner.dir as string]) {
            expect(selectModels(manifest.models, [name])).toEqual([aligner]);
        }
        expect(modelKey(aligner)).toBe('align_en');
        expect(modelKey(manifest.models[0])).toBe('beat_this');
    });

    it('refuses an unknown name and a name that repeats the same model', () => {
        expect(() => selectModels(manifest.models, ['beat_this', 'nope'])).toThrow(/unknown model "nope"/);
        expect(() => selectModels(manifest.models, ['align_en', 'align-en'])).toThrow(/twice/);
        expect(selectModels(manifest.models, null)).toBe(manifest.models);
    });

    it('a SHA-256 of a buffer is the manifest\'s kind of answer', () => {
        expect(sha256(Buffer.from('folia'))).toMatch(/^[0-9a-f]{64}$/);
    });
});
