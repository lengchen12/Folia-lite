import { createRequire } from 'node:module';
import { Buffer } from 'node:buffer';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// test/unit/electron/diskUsage.test.ts
// 写盘计量只管两件事：几个文件夹各长了多少字节，以及按小时/按会话那两行日志长什么样。
// 目录在临时目录里造，不碰用户的 data 目录。

const require = createRequire(import.meta.url);
const { FOLDERS, directoryBytes, measureFolders, startDiskUsageSampler } = require('../../../electron/diskUsage.cjs');

const MB = 1048576;

let root: string;

const bytes = (count: number) => Buffer.alloc(count, 7);

const writeAt = async (rootDir: string, relative: string, size: number): Promise<void> => {
    const target = path.join(rootDir, ...relative.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, bytes(size));
};

beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'folia-disk-usage-'));
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

describe('measureFolders', () => {
    it('splits the tracked folders and counts nested files', async () => {
        await writeAt(root, 'local-cover-assets/1000-a.bin', 1000);
        await writeAt(root, 'local-cover-assets/nested/2000-b.bin', 2000);
        await writeAt(root, 'logs/500-x.log', 500);
        await mkdir(path.join(root, 'IndexedDB'), { recursive: true });

        const sizes = await measureFolders(root);

        expect(sizes.covers).toBe(3000);
        expect(sizes.logs).toBe(500);
        expect(sizes.indexeddb).toBe(0);
        expect(sizes.cache).toBe(0);
        expect(sizes.artifacts).toBe(0);
    });

    it('reads the Chromium cache from wherever sessionData put it', async () => {
        await writeAt(root, 'Cache/100-cache.bin', 100);
        const sessionData = await mkdtemp(path.join(os.tmpdir(), 'folia-session-data-'));
        try {
            await mkdir(path.join(sessionData, 'Cache'), { recursive: true });
            await writeFile(path.join(sessionData, 'Cache', 'c.bin'), bytes(700));

            expect((await measureFolders(root)).cache).toBe(100);
            expect((await measureFolders(root, { cacheDir: path.join(sessionData, 'Cache') })).cache).toBe(700);
        } finally {
            await rm(sessionData, { recursive: true, force: true });
        }
    });

    it('does not follow a symbolic link out of the folder', async () => {
        await writeAt(root, 'local-cover-assets/1200-real.bin', 1200);
        const outside = await mkdtemp(path.join(os.tmpdir(), 'folia-outside-'));
        try {
            await writeFile(path.join(outside, 'big.bin'), bytes(50_000));
            try {
                await symlink(path.join(outside, 'big.bin'), path.join(root, 'local-cover-assets', 'link.bin'));
            } catch {
                // 没有建链接的权限时这条只验证「不报错」；跳过链接那一半。
                return;
            }

            expect((await measureFolders(root)).covers).toBe(1200);
        } finally {
            await rm(outside, { recursive: true, force: true });
        }
    });

    it('counts a folder that does not exist as zero', async () => {
        expect(await directoryBytes(path.join(root, 'never-written'))).toBe(0);
    });

    it('names the five folders the budget asks for', () => {
        expect(FOLDERS.map((folder: { short: string }) => folder.short)).toEqual([
            'cache',
            'covers',
            'artifacts',
            'indexeddb',
            'logs',
        ]);
    });
});

describe('startDiskUsageSampler', () => {
    const collect = () => {
        const lines: string[] = [];
        const warnings: string[] = [];
        return { lines, warnings, log: (line: string) => lines.push(line), warn: (line: string) => warnings.push(line) };
    };

    const start = (sink: ReturnType<typeof collect>) =>
        startDiskUsageSampler({ rootDir: root, log: sink.log, warn: sink.warn, tickMs: 3_600_000, hourMs: 0 });

    it('writes the hour line and the session line in MB', async () => {
        const sink = collect();
        const sampler = start(sink);
        try {
            await sampler.ready;
            await writeAt(root, 'local-cover-assets/2m-cover.bin', 2 * MB);

            await sampler.tick();
            sampler.stop();

            expect(sink.lines).toEqual([
                '[Disk] +2.0 MB this hour (covers 2.0)',
                '[Disk] +2.0 MB this session (covers 2.0)',
            ]);
        } finally {
            sampler.stop();
        }
    });

    it('keeps sub-megabyte deltas in KB instead of rounding them to zero', async () => {
        const sink = collect();
        const sampler = start(sink);
        try {
            await sampler.ready;
            await writeAt(root, 'logs/2048-x.log', 2048);

            await sampler.tick();

            expect(sink.lines).toEqual(['[Disk] +2 KB this hour (logs 2)']);
        } finally {
            sampler.stop();
        }
    });

    it('says nothing when nothing grew', async () => {
        const sink = collect();
        const sampler = start(sink);
        try {
            await sampler.ready;
            await sampler.tick();
            sampler.stop();

            expect(sink.lines).toEqual([]);
            expect(sink.warnings).toEqual([]);
        } finally {
            sampler.stop();
        }
    });

    it('lists the folders that grew, biggest first', async () => {
        const sink = collect();
        const sampler = start(sink);
        try {
            await sampler.ready;
            await writeAt(root, 'local-cover-assets/1m-cover.bin', MB);
            await writeAt(root, 'logs/3m-log.log', 3 * MB);

            await sampler.tick();

            expect(sink.lines).toEqual(['[Disk] +4.0 MB this hour (logs 3.0, covers 1.0)']);
        } finally {
            sampler.stop();
        }
    });

    it('refuses to start without a folder to measure', () => {
        expect(() => startDiskUsageSampler({})).toThrow(/rootDir/);
    });
});
