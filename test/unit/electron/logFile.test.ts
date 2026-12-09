import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

// test/unit/electron/logFile.test.ts

const require = createRequire(import.meta.url);
const { installFileLog, createRotatingAppender, listRotated } = require('../../../electron/logFile.cjs') as {
    installFileLog: (filePath: string, options?: Record<string, unknown>) => {
        filePath: string;
        errorFilePath: string | null;
    };
    createRotatingAppender: (filePath: string, options: { maxBytes: number; keepRotated: number }) => (text: string) => void;
    listRotated: (filePath: string) => string[];
};

const roots: string[] = [];
const spies: Array<{ mockRestore: () => void }> = [];

const tempRoot = () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-log-'));
    roots.push(root);
    return root;
};

/** Keep every console call in the test output quiet while its implementation is replaced. */
const silenceConsole = () => {
    for (const level of ['log', 'warn', 'error', 'info'] as const) {
        spies.push(vi.spyOn(console, level).mockImplementation(() => {}));
    }
};

const line = (length: number) => 'x'.repeat(length);

afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('installFileLog retention', () => {
    it('keeps only the newest rotated files instead of growing forever', () => {
        silenceConsole();
        const root = tempRoot();
        const file = path.join(root, 'folia.log');
        installFileLog(file, { maxBytes: 256, keepRotated: 2 });

        for (let index = 0; index < 40; index += 1) console.log(line(64));

        expect(listRotated(file)).toHaveLength(2);
        expect(fs.statSync(file).size).toBeLessThanOrEqual(256 + 128);
    });

    it('prunes files left over by an earlier run as soon as it opens', () => {
        const root = tempRoot();
        const file = path.join(root, 'folia.log');
        for (const stamp of ['2026-01-01T00-00-00-000Z', '2026-01-02T00-00-00-000Z', '2026-01-03T00-00-00-000Z']) {
            fs.writeFileSync(path.join(root, `folia-${stamp}.log`), 'old');
        }

        silenceConsole();
        installFileLog(file, { maxBytes: 1024, keepRotated: 1 });

        expect(listRotated(file)).toHaveLength(1);
        expect(listRotated(file)[0]).toContain('2026-01-03');
    });

    it('keeps errors in their own file with their own longer retention', () => {
        silenceConsole();
        const root = tempRoot();
        const file = path.join(root, 'folia.log');
        const errors = path.join(root, 'app-errors.log');
        const log = installFileLog(file, { maxBytes: 4096, errorFilePath: errors, errorMaxBytes: 4096, errorKeepRotated: 2 });

        expect(log.errorFilePath).toBe(errors);
        console.info('ordinary line');
        console.error(new Error('a renderer died'));

        const errorText = fs.readFileSync(errors, 'utf8');
        expect(errorText).toContain('a renderer died');
        expect(errorText).not.toContain('ordinary line');
        expect(fs.readFileSync(file, 'utf8')).toContain('ordinary line');
        // Both files see the error; only the error file is reserved for it.
        expect(fs.readFileSync(file, 'utf8')).toContain('a renderer died');
    });
});

describe('createRotatingAppender', () => {
    it('rotates any extension and keeps the newest copies only', () => {
        const root = tempRoot();
        const file = path.join(root, 'lyrics-rebuild-log.jsonl');
        const append = createRotatingAppender(file, { maxBytes: 128, keepRotated: 3 });

        for (let index = 0; index < 40; index += 1) append(`${JSON.stringify({ index })}\n`);

        const rotated = listRotated(file);
        expect(rotated).toHaveLength(3);
        expect(rotated.every(name => name.endsWith('.jsonl'))).toBe(true);
        // The current file is small again: rotation happened instead of one growing file.
        expect(fs.statSync(file).size).toBeLessThanOrEqual(128 + 32);
    });

    it('prunes leftovers from a previous run when the appender is created', () => {
        const root = tempRoot();
        const file = path.join(root, 'lyrics-rebuild-log.jsonl');
        for (const stamp of ['2026-01-01T00-00-00-000Z', '2026-01-02T00-00-00-000Z']) {
            fs.writeFileSync(path.join(root, `lyrics-rebuild-log-${stamp}.jsonl`), '{}\n');
        }

        createRotatingAppender(file, { maxBytes: 128, keepRotated: 1 });

        expect(listRotated(file)).toHaveLength(1);
    });
});
