import { createRequire } from 'module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const requireCjs = createRequire(import.meta.url);
const { createMpvPidStore } = requireCjs('../../../electron/hifi/mpvOrphan.cjs') as {
    createMpvPidStore: (options: Record<string, unknown>) => {
        record: (pid: number) => void;
        clear: () => void;
        reap: () => number | null;
    };
};

// 上一次运行留下的 mpv 会继续独占声卡；启动时只能收掉「自己记下的、确认还是 mpv.exe 的」那个 pid。

describe('mpv orphan reaper', () => {
    let dir: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-mpv-orphan-'));
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const pidFile = () => path.join(dir, 'mpv.pid.json');

    it('records the pid it was given', () => {
        const store = createMpvPidStore({ getDir: () => dir, platform: 'win32' });
        store.record(4242);
        expect(JSON.parse(fs.readFileSync(pidFile(), 'utf8')).pid).toBe(4242);
    });

    it('stops the recorded process once tasklist confirms it is mpv', () => {
        const store = createMpvPidStore({ getDir: () => dir, platform: 'win32' });
        store.record(4242);
        const killPid = vi.fn();
        const confirmed = createMpvPidStore({
            getDir: () => dir,
            platform: 'win32',
            runTasklist: () => '"mpv.exe","4242","Console","1","120,000 K"\r\n',
            killPid,
        });
        expect(confirmed.reap()).toBe(4242);
        expect(killPid).toHaveBeenCalledWith(4242);
        expect(fs.existsSync(pidFile())).toBe(false);
    });

    it('leaves a live process alone when the pid now belongs to something else', () => {
        const store = createMpvPidStore({ getDir: () => dir, platform: 'win32' });
        store.record(4242);
        const killPid = vi.fn();
        const other = createMpvPidStore({
            getDir: () => dir,
            platform: 'win32',
            runTasklist: () => '"chrome.exe","4242","Console","1","900,000 K"\r\n',
            killPid,
        });
        expect(other.reap()).toBeNull();
        expect(killPid).not.toHaveBeenCalled();
    });

    it('forgets a pid that is already gone, and does nothing without a record or off Windows', () => {
        const killPid = vi.fn();
        const store = createMpvPidStore({ getDir: () => dir, platform: 'win32', runTasklist: () => '', killPid });
        expect(store.reap()).toBeNull();
        expect(killPid).not.toHaveBeenCalled();

        fs.writeFileSync(pidFile(), JSON.stringify({ pid: 777, at: 1 }), 'utf8');
        expect(store.reap()).toBeNull();
        expect(killPid).not.toHaveBeenCalled();
        expect(fs.existsSync(pidFile())).toBe(false);

        const mac = createMpvPidStore({ getDir: () => dir, platform: 'darwin' });
        expect(mac.reap()).toBeNull();
    });
});
