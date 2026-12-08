import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
    CHROMIUM_CACHE_CLEAR_LIMIT_BYTES,
    clearDirectoryContents,
    directorySize,
    pruneChromiumCache,
} from '../../../electron/cacheHousekeeping.cjs';

let root: string;

const makeFile = (relativePath: string, bytes: number): void => {
    const target = path.join(root, relativePath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, Buffer.alloc(bytes, 1));
};

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'folia-cache-'));
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

describe('chromium cache housekeeping', () => {
    it('sums the whole tree, nested folders included', async () => {
        makeFile('data_0', 1000);
        makeFile('index-dir/the-real-index', 500);
        expect(await directorySize(root)).toBe(1500);
    });

    it('reports zero for a directory that does not exist', async () => {
        expect(await directorySize(path.join(root, 'nope'))).toBe(0);
    });

    it('leaves a cache under the limit alone', async () => {
        makeFile('data_0', 900);
        const result = await pruneChromiumCache(root, { limitBytes: 1000 });
        expect(result).toEqual({ cleared: false, bytes: 900, removed: 0 });
        expect(readdirSync(root)).toEqual(['data_0']);
    });

    it('empties a cache over the limit', async () => {
        makeFile('data_0', 600);
        makeFile('index-dir/the-real-index', 600);
        const result = await pruneChromiumCache(root, { limitBytes: 1000 });
        expect(result.cleared).toBe(true);
        expect(result.bytes).toBe(1200);
        expect(result.removed).toBe(2);
        expect(readdirSync(root)).toEqual([]);
    });

    it('clears the contents, not the directory itself', async () => {
        makeFile('data_0', 10);
        await clearDirectoryContents(root);
        expect(readdirSync(root)).toEqual([]);
    });

    it('defaults to 512 MB', () => {
        expect(CHROMIUM_CACHE_CLEAR_LIMIT_BYTES).toBe(512 * 1024 * 1024);
    });
});
