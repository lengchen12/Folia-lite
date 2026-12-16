import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

// test/unit/electron/sherpaNode.test.ts
// The analysis worker loads sherpa from the component copy when the platform package is installed:
// the shipped shell is refreshed from the app's own copy, and a shell/platform version pair that
// does not match is refused before the addon is ever required.

const require_ = createRequire(import.meta.url);
const { loadSherpa } = require_('../../../electron/analysis/sherpaNode.cjs');
const { RUNTIME_DIR_ENV, SHELL_DIR_ENV } = require_('../../../electron/components/sherpaShell.cjs');

const writePackage = (dir: string, name: string, version: string) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version }));
};

describe('sherpaNode.cjs', () => {
    let root: string;
    let savedRuntime: string | undefined;
    let savedShell: string | undefined;

    beforeAll(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-sherpa-node-'));
        savedRuntime = process.env[RUNTIME_DIR_ENV];
        savedShell = process.env[SHELL_DIR_ENV];
    });

    afterAll(() => {
        process.env[RUNTIME_DIR_ENV] = savedRuntime;
        process.env[SHELL_DIR_ENV] = savedShell;
        fs.rmSync(root, { recursive: true, force: true });
    });

    it('refuses a platform package whose version does not match the shipped shell', () => {
        const runtimeDir = path.join(root, 'runtime-mismatch');
        writePackage(path.join(runtimeDir, 'sherpa-onnx-node'), 'sherpa-onnx-node', '2.0.3');
        writePackage(path.join(runtimeDir, 'sherpa-onnx-win-x64'), 'sherpa-onnx-win-x64', '2.0.4');
        process.env[RUNTIME_DIR_ENV] = runtimeDir;
        delete process.env[SHELL_DIR_ENV];
        expect(() => loadSherpa()).toThrow(/sherpa runtime version mismatch: shell 2\.0\.3, platform 2\.0\.4/);
    });

    it('copies the shipped shell next to the platform package when only the platform one is installed', () => {
        const runtimeDir = path.join(root, 'runtime-no-shell');
        const shellSource = path.join(root, 'shell-source');
        writePackage(shellSource, 'sherpa-onnx-node', '2.0.3');
        writePackage(path.join(runtimeDir, 'sherpa-onnx-win-x64'), 'sherpa-onnx-win-x64', '2.0.3');
        process.env[RUNTIME_DIR_ENV] = runtimeDir;
        process.env[SHELL_DIR_ENV] = shellSource;
        // The version pair matches, so the loader reaches `require` and the bare shell (no addon.js)
        // is rejected by Node rather than by our version guard.
        expect(() => loadSherpa()).toThrow();
        expect(fs.existsSync(path.join(runtimeDir, 'sherpa-onnx-node', 'package.json'))).toBe(true);
    });
});
