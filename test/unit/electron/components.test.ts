import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

// test/unit/electron/components.test.ts
// The external components page reads three questions off the disk: is each entry of the manifest
// there, is it the right bytes, and where does a person put it. These test the main-process half
// (electron/components/*.cjs) against a temporary app root, so the real manifest and the real
// userData never enter the picture.

const require_ = createRequire(import.meta.url);
const verify = require_('../../../electron/components/verify.cjs');
const catalog = require_('../../../electron/components/catalog.cjs');
const paths = require_('../../../electron/components/paths.cjs');
const install = require_('../../../electron/components/install.cjs');
const download = require_('../../../electron/components/download.cjs');
const sherpaShell = require_('../../../electron/components/sherpaShell.cjs');

const sha256 = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex');

const FILE_BYTES = Buffer.from('a shipped weight');
const DIR_A = Buffer.from('first file of a directory model');
const DIR_B = Buffer.from('second file, in a nested folder');

let root: string;
let appRoot: string;
let componentsDir: string;
let bundledDir: string;

beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-components-'));
    appRoot = path.join(root, 'app');
    componentsDir = path.join(root, 'components');
    bundledDir = path.join(root, 'resources-models');
    fs.mkdirSync(path.join(appRoot, 'shared'), { recursive: true });
    fs.mkdirSync(componentsDir, { recursive: true });
    fs.mkdirSync(bundledDir, { recursive: true });

    fs.writeFileSync(path.join(bundledDir, 'bundled.bin'), FILE_BYTES);
    fs.mkdirSync(path.join(componentsDir, 'dir-model', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(componentsDir, 'dir-model', 'first.bin'), DIR_A);
    fs.writeFileSync(path.join(componentsDir, 'dir-model', 'sub', 'second.bin'), DIR_B);

    fs.writeFileSync(path.join(appRoot, 'shared', 'modelManifest.json'), JSON.stringify({
        models: [
            {
                name: 'beat_this',
                file: 'bundled.bin',
                bytes: FILE_BYTES.length,
                sha256: sha256(FILE_BYTES),
                license: 'MIT',
                upstream: 'https://example.invalid/beat',
                enables: 'automix',
            },
            {
                name: 'align_en',
                kind: 'directory',
                dir: 'dir-model',
                archive: 'dir-model.tar.bz2',
                files: [
                    { name: 'first.bin', bytes: DIR_A.length, sha256: sha256(DIR_A) },
                    { name: 'sub/second.bin', bytes: DIR_B.length, sha256: sha256(DIR_B) },
                ],
                license: 'CC-BY-4.0',
                upstream: 'https://example.invalid/align',
                enables: 'lyricsAlign',
            },
        ],
    }), 'utf8');
});

afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
});

const dirs = () => ({ components: componentsDir, bundled: bundledDir });

describe('verify.cjs', () => {
    it('hashes a file the way the manifest means it', async () => {
        const file = path.join(bundledDir, 'bundled.bin');
        expect(await verify.sha256File(file)).toBe(sha256(FILE_BYTES));
    });

    it('calls a missing file missing, and only hashes when asked', async () => {
        expect(await verify.checkFile(path.join(bundledDir, 'nope.bin'), { bytes: 3 }))
            .toMatchObject({ ok: false, reason: 'missing' });
        const wrongSize = await verify.checkFile(path.join(bundledDir, 'bundled.bin'), { bytes: 3 });
        expect(wrongSize).toMatchObject({ ok: false, reason: 'size', actualBytes: FILE_BYTES.length });
        const wrongHash = await verify.checkFile(
            path.join(bundledDir, 'bundled.bin'),
            { bytes: FILE_BYTES.length, sha256: 'deadbeef' },
            { verify: true },
        );
        expect(wrongHash).toMatchObject({ ok: false, reason: 'sha256' });
    });

    it('lists the files a directory model is missing, nested names included', async () => {
        const ok = await verify.checkDirectory(path.join(componentsDir, 'dir-model'), [
            { name: 'first.bin', bytes: DIR_A.length },
            { name: 'sub/second.bin', bytes: DIR_B.length },
        ]);
        expect(ok.ok).toBe(true);
        const missing = await verify.checkDirectory(path.join(componentsDir, 'dir-model'), [
            { name: 'first.bin', bytes: DIR_A.length },
            { name: 'sub/third.bin', bytes: 1 },
        ]);
        expect(missing).toMatchObject({ ok: false, missing: ['sub/third.bin'] });
    });
});

describe('catalog.cjs', () => {
    it('finds the manifest next to the app and describes each entry', async () => {
        const listed = await catalog.listComponents({ appRoot, resourcesPath: '', dirs: dirs() });
        expect(listed.missingManifest).toBeUndefined();
        const byId = new Map<string, any>(listed.entries.map((entry: any) => [entry.id, entry]));
        expect([...byId.keys()]).toEqual(['beat_this', 'align_en']);
        expect(byId.get('beat_this')).toMatchObject({ kind: 'file', license: 'MIT', status: 'ready', source: 'bundled' });
        expect(byId.get('align_en')).toMatchObject({ kind: 'directory', status: 'ready', source: 'components' });
        expect(byId.get('align_en')!.bytes).toBe(DIR_A.length + DIR_B.length);
    });

    it('says invalid, not missing, when the files are there at the wrong size', async () => {
        const broken = path.join(root, 'components-broken');
        fs.mkdirSync(path.join(broken, 'dir-model'), { recursive: true });
        fs.writeFileSync(path.join(broken, 'dir-model', 'first.bin'), 'short');
        const listed = await catalog.listComponents({
            appRoot,
            resourcesPath: '',
            dirs: { components: broken, bundled: bundledDir },
        });
        const entry = listed.entries.find((item: any) => item.id === 'align_en') as any;
        expect(entry.status).toBe('invalid');
        expect(entry.detail).toMatchObject({ ok: false });
    });

    it('verifies one component by id, and refuses an unknown one', async () => {
        const ok = await catalog.verifyComponent({ appRoot, resourcesPath: '', dirs: dirs(), id: 'align_en' });
        expect(ok).toMatchObject({ status: 'ready' });
        expect(await catalog.verifyComponent({ appRoot, resourcesPath: '', dirs: dirs(), id: 'nope' }))
            .toMatchObject({ ok: false, reason: 'unknown-component' });
    });

    it('says the manifest is missing instead of throwing', async () => {
        const listed = await catalog.listComponents({ appRoot: path.join(root, 'empty'), resourcesPath: '', dirs: dirs() });
        expect(listed.missingManifest).toBe(true);
        expect(listed.entries).toEqual([]);
    });

    it('reads a runtime component from the runtime root and refuses a shell version it was not built for', async () => {
        const runtimeDir = path.join(root, 'runtime-components');
        fs.mkdirSync(path.join(runtimeDir, 'sherpa-onnx-win-x64'), { recursive: true });
        fs.writeFileSync(path.join(runtimeDir, 'sherpa-onnx-win-x64', 'index.js'), DIR_A);
        const spec = {
            name: 'sherpa_runtime', kind: 'directory', dir: 'sherpa-onnx-win-x64', place: 'node_modules',
            requires: { 'sherpa-onnx-node': '2.0.3' },
            files: [{ name: 'index.js', bytes: DIR_A.length, sha256: sha256(DIR_A) }],
        };
        const ready = await catalog.inspectModel(spec, { components: componentsDir, runtime: runtimeDir }, { shellVersion: '2.0.3' });
        expect(ready).toMatchObject({ status: 'ready', source: 'runtime' });
        const mismatch = await catalog.inspectModel(spec, { components: componentsDir, runtime: runtimeDir }, { shellVersion: '9.9.9' });
        expect(mismatch).toMatchObject({
            status: 'mismatch',
            detail: { ok: false, reason: 'requires', expected: '2.0.3', actual: '9.9.9' },
        });
    });
});

describe('paths.cjs', () => {
    it('puts the user components before the bundled ones', () => {
        const userData = path.join(root, 'userData');
        expect(paths.componentsRoot(userData)).toBe(path.join(userData, 'components'));
        expect(paths.componentsModelsDir(userData)).toBe(path.join(userData, 'components', 'models'));
        expect(paths.componentsRuntimeDir(userData)).toBe(path.join(userData, 'components', 'sherpa', 'node_modules'));
        expect(paths.installRootFor({ place: 'node_modules' }, userData))
            .toBe(path.join(userData, 'components', 'sherpa', 'node_modules'));
        expect(paths.installRootFor({ file: 'x.bin' }, userData)).toBe(path.join(userData, 'components', 'models'));
        expect(paths.modelsDirs({ userData, bundledModelsDir: bundledDir }))
            .toEqual([path.join(userData, 'components', 'models'), bundledDir]);
        expect(paths.modelsDirs({ userData })).toEqual([path.join(userData, 'components', 'models')]);
    });
});

describe('sherpaShell.cjs', () => {
    let shellRoot: string;
    let runtimeRoot: string;
    let shellSource: string;

    beforeAll(() => {
        shellRoot = path.join(root, 'sherpa-shell');
        runtimeRoot = path.join(root, 'sherpa-runtime');
        shellSource = path.join(shellRoot, 'source');
        fs.mkdirSync(shellSource, { recursive: true });
        fs.writeFileSync(path.join(shellSource, 'package.json'), JSON.stringify({ name: 'sherpa-onnx-node', version: '2.0.3' }));
        fs.writeFileSync(path.join(shellSource, 'addon.js'), 'module.exports = {};');
    });

    it('copies the shipped shell beside the platform package, and refreshes it on a version change', () => {
        const target = sherpaShell.ensureSherpaShell({ runtimeDir: runtimeRoot, shellSourceDir: shellSource });
        expect(target).toBe(path.join(runtimeRoot, 'sherpa-onnx-node'));
        expect(sherpaShell.readPackageVersion(target)).toBe('2.0.3');
        expect(fs.readFileSync(path.join(target, 'addon.js'), 'utf8')).toBe('module.exports = {};');

        fs.writeFileSync(path.join(shellSource, 'package.json'), JSON.stringify({ name: 'sherpa-onnx-node', version: '2.0.4' }));
        fs.writeFileSync(path.join(shellSource, 'addon.js'), 'module.exports = { fresh: true };');
        sherpaShell.ensureSherpaShell({ runtimeDir: runtimeRoot, shellSourceDir: shellSource });
        expect(sherpaShell.readPackageVersion(target)).toBe('2.0.4');
        expect(fs.readFileSync(path.join(target, 'addon.js'), 'utf8')).toBe('module.exports = { fresh: true };');
        expect(sherpaShell.readPackageVersion(path.join(root, 'no-such-dir'))).toBeNull();
    });
});

describe('install.cjs', () => {
    let modelsRoot: string;
    let source: string;

    beforeAll(() => {
        modelsRoot = path.join(root, 'install-models');
        source = path.join(root, 'install-source');
        fs.mkdirSync(source, { recursive: true });
    });

    it('copies a file in, verifies it, and replaces an older copy', async () => {
        const spec = { name: 'beat_this', file: 'beat_this-wgsl.bin', bytes: FILE_BYTES.length, sha256: sha256(FILE_BYTES) };
        const picked = path.join(source, 'picked.bin');
        fs.writeFileSync(picked, FILE_BYTES);

        const first = await install.installComponent({ spec, source: picked, modelsRoot });
        expect(first).toMatchObject({ ok: true, status: 'ready' });
        expect(fs.readFileSync(path.join(modelsRoot, 'beat_this-wgsl.bin'))).toEqual(FILE_BYTES);

        fs.writeFileSync(path.join(modelsRoot, 'beat_this-wgsl.bin'), 'stale');
        const second = await install.installComponent({ spec, source: picked, modelsRoot });
        expect(second.ok).toBe(true);
        expect(fs.readFileSync(path.join(modelsRoot, 'beat_this-wgsl.bin'))).toEqual(FILE_BYTES);
    });

    it('refuses bytes that do not match, and leaves nothing behind', async () => {
        const spec = { name: 'htdemucs', file: 'htdemucs-wgsl.bin', bytes: 4, sha256: sha256(Buffer.from('nope')) };
        const wrong = path.join(source, 'wrong.bin');
        fs.writeFileSync(wrong, 'this is not the model');

        const result = await install.installComponent({ spec, source: wrong, modelsRoot });
        expect(result).toMatchObject({ ok: false, status: 'invalid', reason: 'size' });
        expect(fs.existsSync(path.join(modelsRoot, 'htdemucs-wgsl.bin'))).toBe(false);
        const leftovers = fs.readdirSync(modelsRoot).filter(name => name.includes('.incoming-'));
        expect(leftovers).toEqual([]);
    });

    it('copies a directory model with nested files, then replaces it whole', async () => {
        const spec = {
            name: 'align_en',
            kind: 'directory',
            dir: 'align-en',
            files: [
                { name: 'first.bin', bytes: DIR_A.length, sha256: sha256(DIR_A) },
                { name: 'sub/second.bin', bytes: DIR_B.length, sha256: sha256(DIR_B) },
            ],
        };
        const picked = path.join(source, 'align-en');
        fs.mkdirSync(path.join(picked, 'sub'), { recursive: true });
        fs.writeFileSync(path.join(picked, 'first.bin'), DIR_A);
        fs.writeFileSync(path.join(picked, 'sub', 'second.bin'), DIR_B);

        const first = await install.installComponent({ spec, source: picked, modelsRoot });
        expect(first.ok).toBe(true);
        expect(fs.existsSync(path.join(modelsRoot, 'align-en', 'sub', 'second.bin'))).toBe(true);

        fs.writeFileSync(path.join(modelsRoot, 'align-en', 'stale.txt'), 'old');
        const second = await install.installComponent({ spec, source: picked, modelsRoot });
        expect(second.ok).toBe(true);
        expect(fs.existsSync(path.join(modelsRoot, 'align-en', 'stale.txt'))).toBe(false);
    });
});

const fakeResponse = (chunks: Buffer[], options: { ok?: boolean; status?: number } = {}) => ({
    ok: options.ok ?? true,
    status: options.status ?? 200,
    statusText: '',
    headers: {
        get: (name: string) => (name.toLowerCase() === 'content-length'
            ? String(chunks.reduce((total, chunk) => total + chunk.length, 0))
            : null),
    },
    body: {
        getReader: () => {
            let index = 0;
            return {
                read: async () => (index < chunks.length
                    ? { done: false, value: new Uint8Array(chunks[index++]) }
                    : { done: true, value: undefined }),
            };
        },
    },
});

describe('download.cjs', () => {
    let modelsRoot: string;
    const DOWNLOAD_BYTES = Buffer.from('weight bytes arriving over the wire');
    const spec = {
        name: 'beat_this',
        file: 'beat_this-wgsl.bin',
        archive: 'beat_this-wgsl.bin',
        bytes: DOWNLOAD_BYTES.length,
        sha256: sha256(DOWNLOAD_BYTES),
    };
    const mirrors = ['https://mirror.one/{file}', 'https://mirror.two/{file}'];

    beforeAll(() => {
        modelsRoot = path.join(root, 'download-models');
        fs.mkdirSync(modelsRoot, { recursive: true });
    });

    it('prefers the urls the manifest lists, and otherwise fills the mirrors', () => {
        expect(download.urlsFor({ ...spec, urls: ['https://only.one/x'] }, mirrors)).toEqual(['https://only.one/x']);
        expect(download.urlsFor(spec, mirrors))
            .toEqual(['https://mirror.one/beat_this-wgsl.bin', 'https://mirror.two/beat_this-wgsl.bin']);
        expect(download.urlsFor(spec, [])).toEqual([]);
    });

    it('picks the tar flag from the archive suffix', () => {
        expect(download.tarFlagFor('model.tar.bz2')).toBe('-xjf');
        expect(download.tarFlagFor('sherpa-onnx-win-x64-2.0.3.tgz')).toBe('-xzf');
        expect(download.tarFlagFor('model.tar.gz')).toBe('-xzf');
        expect(download.tarFlagFor('model.tar')).toBe('-xf');
    });

    it('falls through to the next mirror and installs what checks out', async () => {
        const seen: string[] = [];
        const fetchImpl = async (url: string) => {
            seen.push(url);
            if (url.startsWith('https://mirror.one/')) return fakeResponse([], { ok: false, status: 503 });
            return fakeResponse([DOWNLOAD_BYTES.subarray(0, 10), DOWNLOAD_BYTES.subarray(10)]);
        };
        const progress: string[] = [];

        const result = await download.downloadComponent({
            spec,
            mirrors,
            modelsRoot,
            fetchImpl,
            onProgress: (event: { phase: string }) => progress.push(event.phase),
        });

        expect(result).toMatchObject({ ok: true, status: 'ready', url: 'https://mirror.two/beat_this-wgsl.bin' });
        expect(seen).toEqual(['https://mirror.one/beat_this-wgsl.bin', 'https://mirror.two/beat_this-wgsl.bin']);
        expect(progress).toContain('downloading');
        expect(fs.readFileSync(path.join(modelsRoot, 'beat_this-wgsl.bin'))).toEqual(DOWNLOAD_BYTES);
    });

    it('reports a failure when every mirror is down, and installs nothing', async () => {
        const target = path.join(root, 'download-fail-models');
        fs.mkdirSync(target, { recursive: true });
        const result = await download.downloadComponent({
            spec: { ...spec, name: 'htdemucs', file: 'htdemucs-wgsl.bin', archive: 'htdemucs-wgsl.bin' },
            mirrors,
            modelsRoot: target,
            fetchImpl: async () => fakeResponse([], { ok: false, status: 500 }),
        });
        expect(result).toMatchObject({ ok: false, status: 'failed', reason: 'download-failed' });
        expect(fs.readdirSync(target)).toEqual([]);
    });

    it('says so when the manifest has no address at all', async () => {
        const result = await download.downloadComponent({
            spec, mirrors: [], modelsRoot, fetchImpl: async () => fakeResponse([DOWNLOAD_BYTES]),
        });
        expect(result).toMatchObject({ ok: false, status: 'failed', reason: 'no-url' });
    });

    it('stops at the first mirror after an abort and cleans its temp directory', async () => {
        const target = path.join(root, 'download-abort-models');
        fs.mkdirSync(target, { recursive: true });
        const before = new Set(fs.readdirSync(os.tmpdir()).filter(name => name.startsWith('folia-component-')));
        const controller = new AbortController();
        const seen: string[] = [];
        const fetchImpl = async (url: string) => {
            seen.push(url);
            controller.abort();
            return fakeResponse([], { ok: false, status: 503 });
        };
        await expect(download.downloadComponent({
            spec, mirrors, modelsRoot: target, fetchImpl, signal: controller.signal,
        })).rejects.toThrow();
        expect(seen).toEqual(['https://mirror.one/beat_this-wgsl.bin']);
        expect(fs.readdirSync(target)).toEqual([]);
        const left = fs.readdirSync(os.tmpdir())
            .filter(name => name.startsWith('folia-component-') && !before.has(name));
        expect(left).toEqual([]);
    });
});
