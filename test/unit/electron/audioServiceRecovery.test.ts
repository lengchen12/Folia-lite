import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { createRequire } from 'module';
import { describe, expect, it, vi } from 'vitest';

// 钉住「重启 Windows 音频服务」这一层：只在 win32 上动作、命令是对的、失败/取消/超时都如实分类。
// 假的 spawn 不真跑 PowerShell。

const require = createRequire(import.meta.url);
type RecoveryResult = { ok: boolean; reason: 'ok' | 'unsupported' | 'cancelled' | 'failed' | 'timeout'; detail: string };
const { AUDIO_SERVICES, restartAudioServices } = require('../../../electron/hifi/audioServiceRecovery.cjs') as {
    AUDIO_SERVICES: readonly string[];
    restartAudioServices: (options?: {
        platform?: string;
        spawnFn?: (command: string, args: string[], options: { windowsHide: boolean }) => unknown;
        timeoutMs?: number;
    }) => Promise<RecoveryResult>;
};

type FakeChild = EventEmitter & { stdout: PassThrough; stderr: PassThrough; kill: () => void };

const fakeChild = ({ code = 0, stderr = '' }: { code?: number | null; stderr?: string } = {}): FakeChild => {
    const child = new EventEmitter() as FakeChild;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = vi.fn();
    queueMicrotask(() => {
        if (stderr) child.stderr.write(stderr);
        child.emit('close', code);
    });
    return child;
};

describe('restarting the Windows audio service', () => {
    it('does nothing off Windows', async () => {
        const spawnFn = vi.fn();
        await expect(restartAudioServices({ platform: 'darwin', spawnFn })).resolves.toEqual({
            ok: false,
            reason: 'unsupported',
            detail: '',
        });
        expect(spawnFn).not.toHaveBeenCalled();
    });

    it('stops and starts both services through an elevated command', async () => {
        const child = fakeChild();
        const spawnFn = vi.fn(() => child);
        const result = await restartAudioServices({ platform: 'win32', spawnFn });
        expect(result).toEqual({ ok: true, reason: 'ok', detail: '' });
        expect(spawnFn).toHaveBeenCalledTimes(1);
        const [command, args, options] = spawnFn.mock.calls[0] as unknown as [string, string[], { windowsHide: boolean }];
        expect(command).toBe('powershell.exe');
        expect(options).toEqual({ windowsHide: true });
        const script = args[args.length - 1];
        expect(script).toContain('net stop Audiosrv /y');
        expect(script).toContain('net start Audiosrv');
        expect(script).toContain('net start AudioEndpointBuilder');
        expect(script).toContain('-Verb RunAs');
        expect(AUDIO_SERVICES).toEqual(['Audiosrv', 'AudioEndpointBuilder']);
    });

    it('reports a refusal on the UAC prompt as cancelled', async () => {
        const child = fakeChild({ code: 1, stderr: 'The operation was canceled by the user.' });
        const result = await restartAudioServices({ platform: 'win32', spawnFn: () => child });
        expect(result.ok).toBe(false);
        expect(result.reason).toBe('cancelled');
    });

    it('reports any other non-zero exit as failed, with the message', async () => {
        const child = fakeChild({ code: 2, stderr: 'Access is denied.' });
        const result = await restartAudioServices({ platform: 'win32', spawnFn: () => child });
        expect(result).toMatchObject({ ok: false, reason: 'failed' });
        expect(result.detail).toContain('Access is denied');
    });

    it('gives up after the timeout and kills the child', async () => {
        const child = new EventEmitter() as FakeChild;
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.kill = vi.fn();
        const result = await restartAudioServices({ platform: 'win32', spawnFn: () => child, timeoutMs: 20 });
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
        expect(child.kill).toHaveBeenCalledTimes(1);
    });

    it('reports a spawn that throws as failed', async () => {
        const result = await restartAudioServices({
            platform: 'win32',
            spawnFn: () => { throw new Error('spawn powershell.exe ENOENT'); },
        });
        expect(result).toMatchObject({ ok: false, reason: 'failed' });
        expect(result.detail).toContain('ENOENT');
    });
});
