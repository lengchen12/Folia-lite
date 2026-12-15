// test/unit/perf/locks.test.ts
// 性能工装的护栏（dev/perf/app/locks.cjs）与安全删除（launch.mjs 的 removeFolder）：
// 工装跑的是真应用，护栏一旦失效就可能写坏开发者的 profile、起子进程或出网，所以这几条必须钉死。
// 护栏会就地改写 node 模块，放进子进程跑；removeFolder 只测拒绝分支，不删任何东西。
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { APP_BUILD_DIR, removeFolder } from '../../../dev/perf/app/launch.mjs';

const probe = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'locksProbe.cjs');

interface LocksProbeResult {
    insideWritten: boolean;
    isInsideProfile: { self: boolean; child: boolean };
    isInsideOutside: boolean;
    outsideWrite: { code: string; message: string };
    outsideExists: boolean;
    outsideOpen: string;
    spawnSync: { status: number; error?: string; errorPath?: string };
    execSync: string;
    spawnEvents: string[];
    isLoopback: { localhost: boolean; v6: boolean; v4: boolean; name: boolean; any: boolean };
    dns: string;
    socket: string;
    serverAddress: string;
    notes: string[];
}

const runProbe = (): LocksProbeResult => {
    const child = spawnSync(process.execPath, [probe], { encoding: 'utf8', timeout: 30_000 });
    expect(child.status, child.stderr).toBe(0);
    const line = child.stdout.split('\n').find(text => text.startsWith('LOCKSPROBE '));
    expect(line, child.stdout).toBeDefined();
    return JSON.parse(line!.slice('LOCKSPROBE '.length)) as LocksProbeResult;
};

describe('perf app guard locks', () => {
    it('lets writes inside the run folder through and refuses writes outside it before touching disk', () => {
        const result = runProbe();
        expect(result.insideWritten).toBe(true);
        expect(result.isInsideProfile).toEqual({ self: true, child: true });
        expect(result.isInsideOutside).toBe(false);
        expect(result.outsideWrite.code).toBe('EPERM');
        expect(result.outsideWrite.message).toContain('perf guard refused');
        expect(result.outsideExists).toBe(false);
        expect(result.outsideOpen).toBe('EPERM');
        expect(result.notes).toContain('write-refused');
    });

    it('refuses every child process path and lets in no socket or name beyond loopback', () => {
        const result = runProbe();
        expect(result.spawnSync.status).toBe(1);
        expect(result.spawnSync.error).toBe('EPERM');
        expect(result.spawnSync.errorPath).toBeDefined();
        expect(result.execSync).toBe('EPERM');
        expect(result.spawnEvents).toContain('error:EPERM');
        expect(result.spawnEvents).toContain('exit:1');
        expect(result.notes).toContain('spawn-refused');

        expect(result.isLoopback).toEqual({ localhost: true, v6: true, v4: true, name: false, any: false });
        expect(result.dns).toBe('ENOTFOUND');
        expect(result.socket).toBe('ECONNREFUSED');
        expect(result.notes).toContain('refused');
    });

    it('binds servers to loopback even when every address was asked for', () => {
        const result = runProbe();
        expect(result.serverAddress).toBe('127.0.0.1');
        expect(result.notes).toContain('listen');
    });
});

describe('removeFolder safety', () => {
    it('refuses anything that is not under dev/perf/.build/app', () => {
        expect(() => removeFolder(path.resolve(APP_BUILD_DIR, '..'))).toThrow(/not removing/);
        expect(() => removeFolder(APP_BUILD_DIR)).toThrow(/not removing/);
        expect(() => removeFolder(path.parse(APP_BUILD_DIR).root)).toThrow(/not removing/);
        // 前缀相同但不是子目录（`app-other`）也必须拒绝。
        expect(() => removeFolder(APP_BUILD_DIR + '-other')).toThrow(/not removing/);
    });
});
