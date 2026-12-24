import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
    CHROMIUM_CACHE_CLEAR_LIMIT_BYTES,
    CHROMIUM_CACHE_DIRECTORIES,
    clearDirectoryContents,
    directorySize,
    pruneChromiumCache,
    pruneChromiumCaches,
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

    it('lists only rebuildable Chromium caches and never user data', () => {
        expect(CHROMIUM_CACHE_DIRECTORIES).toEqual([
            'Cache',
            'Code Cache',
            'GPUCache',
            'DawnCache',
            'DawnWebGPUCache',
            'DawnGraphiteCache',
            'Shared Dictionary',
        ]);
        for (const protectedName of ['IndexedDB', 'Local Storage', 'Session Storage', 'blob_storage']) {
            expect(CHROMIUM_CACHE_DIRECTORIES).not.toContain(protectedName);
        }
    });

    it('prunes Cache, Code Cache and GPU caches together when their total exceeds the limit', async () => {
        makeFile('Cache/http/data_0', 600);
        makeFile('Code Cache/js/code', 500);
        makeFile('GPUCache/gpu/data_0', 200);
        makeFile('DawnWebGPUCache/dawn_0', 100);
        makeFile('IndexedDB/library/000001.ldb', 100);
        makeFile('Local Storage/settings', 100);

        const result = await pruneChromiumCaches(root, { limitBytes: 1000 });

        expect(result.cleared).toBe(true);
        expect(result.bytes).toBe(1400);
        expect(result.removed).toBe(4);
        expect(readdirSync(path.join(root, 'Cache'))).toEqual([]);
        expect(readdirSync(path.join(root, 'Code Cache'))).toEqual([]);
        expect(readdirSync(path.join(root, 'GPUCache'))).toEqual([]);
        expect(readdirSync(path.join(root, 'DawnWebGPUCache'))).toEqual([]);
        expect(readdirSync(path.join(root, 'IndexedDB'))).toEqual(['library']);
        expect(readdirSync(path.join(root, 'Local Storage'))).toEqual(['settings']);
    });

    it('leaves all Chromium caches alone while their total is under the limit', async () => {
        makeFile('Cache/http/data_0', 600);
        makeFile('Code Cache/js/code', 300);

        const result = await pruneChromiumCaches(root, { limitBytes: 1000 });

        expect(result.cleared).toBe(false);
        expect(result.bytes).toBe(900);
        expect(result.removed).toBe(0);
        expect(readdirSync(path.join(root, 'Cache'))).toEqual(['http']);
        expect(readdirSync(path.join(root, 'Code Cache'))).toEqual(['js']);
    });

    it('handles a missing session directory without clearing anything', async () => {
        const result = await pruneChromiumCaches(path.join(root, 'missing'), { limitBytes: 1000 });
        expect(result).toMatchObject({ cleared: false, bytes: 0, removed: 0 });
        expect(result.directories).toHaveLength(CHROMIUM_CACHE_DIRECTORIES.length);
    });
});
