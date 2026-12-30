import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { createRequire } from 'module';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// 钉住人工听感探针的写入约定：stop() 必须先落 stop 记录再停写，且不改变会话方法本身。

const require = createRequire(import.meta.url);
const { installEqualizerListenProbe } = require('../../../electron/hifi/equalizerListenProbe.cjs') as {
    installEqualizerListenProbe: (
        session: Record<string, unknown>,
        options: Record<string, unknown>,
    ) => { filePath: string; stop: () => void } | null;
};

const dirs: string[] = [];
afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('equalizerListenProbe', () => {
    it('writes the stop record before marking itself stopped', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'eq-listen-probe-'));
        dirs.push(dir);
        const filePath = path.join(dir, 'probe.jsonl');
        const pendingTimers: Array<() => void> = [];
        const clearTimeoutFn = vi.fn();
        const session = {
            getSnapshot: () => ({ status: 'playing', positionSec: 1.25, outputMode: 'exclusive' }),
            configure: vi.fn(async () => {}),
            play: vi.fn(async () => {}),
        };
        const probe = installEqualizerListenProbe(session, {
            envValue: filePath,
            defaultDir: dir,
            now: () => 1234,
            timeoutFn: (fn: () => void) => {
                pendingTimers.push(fn);
                return 1;
            },
            clearTimeoutFn,
        });
        expect(probe).not.toBeNull();
        pendingTimers[0]?.();
        probe!.stop();
        probe!.stop();

        const records = readFileSync(filePath, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { type: string; failed?: boolean });
        expect(clearTimeoutFn).toHaveBeenCalledTimes(1);
        expect(records.map(record => record.type)).toEqual(['start', 'ready', 'sample', 'stop']);
        expect(records.filter(record => record.type === 'stop')).toHaveLength(1);
        expect(records.at(-1)?.failed).toBe(false);
    });

    it('stays absent when the environment value is empty', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'eq-listen-probe-'));
        dirs.push(dir);
        expect(installEqualizerListenProbe({ getSnapshot: () => ({}), configure: () => {} }, { envValue: '', defaultDir: dir })).toBeNull();
    });
});
