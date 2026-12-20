import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const analysis = require('../../../electron/spectrum/analysis.cjs');
const cacheModule = require('../../../electron/spectrum/cache.cjs');
const { createSpectrumHost, validateMeta, validateRequest } = require('../../../electron/spectrum/host.cjs');

const created: string[] = [];

function tempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-spectrum-host-'));
    created.push(dir);
    return dir;
}

afterEach(() => {
    while (created.length > 0) {
        const dir = created.pop();
        if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
});

/** A minimal ipcMain: records handlers by channel so the test can call them like Electron would. */
function fakeIpcMain() {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    return {
        handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
            handlers.set(channel, handler);
        },
         
        call: (channel: string, event: unknown, ...args: unknown[]): any => {
            const handler = handlers.get(channel);
            if (!handler) throw new Error(`no handler for ${channel}`);
            return handler(event, ...args);
        },
    };
}

function fakeSender() {
    const sent: Array<{ channel: string; payload: unknown }> = [];
    const sender = {
        isDestroyed: () => false,
        send: (channel: string, payload: unknown) => {
            sent.push({ channel, payload });
        },
    };
    return { sender, sent };
}

const request = {
    songId: 'song-1',
    filePath: path.join(os.tmpdir(), 'some-song.flac'),
    fileSignature: 'sig-1',
    durationMs: 240000,
};

function makeHost({ dir, ipcMain, trusted = true, resolveMpvPath = async () => '/definitely/missing/mpv' }: {
    dir: string;
    ipcMain: ReturnType<typeof fakeIpcMain>;
    trusted?: boolean;
    resolveMpvPath?: () => Promise<string | null>;
}) {
    return createSpectrumHost({
        app: { getPath: () => dir },
        ipcMain,
        isTrustedSender: () => trusted,
        resolveMpvPath,
        cacheDirectory: () => path.join(dir, 'cache'),
        tempRoot: () => dir,
        maxCacheBytes: 32 * 1024 * 1024,
    });
}

function framesBuffer() {
    const samples = new Float32Array(analysis.SAMPLE_RATE * 0.5);
    for (let i = 0; i < samples.length; i += 1) samples[i] = 0.4 * Math.sin((2 * Math.PI * 440 * i) / analysis.SAMPLE_RATE);
    return analysis.encodeFrames(analysis.analyzeSamples(samples));
}

describe('spectrum request validation', () => {
    it('accepts a well-formed request and copies only the four fields', () => {
        expect(validateRequest({ ...request, extra: 'ignored' })).toEqual(request);
    });

    it('rejects what cannot be a song', () => {
        expect(validateRequest(null)).toBeNull();
        expect(validateRequest({ ...request, songId: '' })).toBeNull();
        expect(validateRequest({ ...request, songId: 'x'.repeat(201) })).toBeNull();
        // A relative path would resolve against the app's cwd, not the library.
        expect(validateRequest({ ...request, filePath: 'music/a.flac' })).toBeNull();
        expect(validateRequest({ ...request, fileSignature: '' })).toBeNull();
        expect(validateRequest({ ...request, durationMs: 0 })).toBeNull();
        expect(validateRequest({ ...request, durationMs: 4 * 60 * 60 * 1000 })).toBeNull();
    });
});

describe('spectrum host', () => {
    it('answers a cached song without decoding anything', async () => {
        const dir = tempDir();
        const cache = cacheModule.createSpectrumCache({ dir: path.join(dir, 'cache') });
        const key = cache.keyFor({ fileSignature: request.fileSignature });
        const buffer = framesBuffer();
        cache.write(key, buffer);

        const ipcMain = fakeIpcMain();
        makeHost({ dir, ipcMain });
        const { sender } = fakeSender();
        const result = await ipcMain.call('spectrum-ensure', { sender }, request);

        expect(result).toMatchObject({ status: 'ready', cached: true, key, bytes: buffer.length });
        expect(result.header.frameCount).toBe(analysis.parseFramesFile(buffer).header.frameCount);
    });

    it('reports a failed decode instead of throwing when mpv is missing', async () => {
        const dir = tempDir();
        const ipcMain = fakeIpcMain();
        makeHost({ dir, ipcMain });
        const { sender, sent } = fakeSender();
        const result = await ipcMain.call('spectrum-ensure', { sender }, request);

        expect(result).toMatchObject({ status: 'failed' });
        expect(['decode-failed', 'no-mpv']).toContain(result.reason);
        // It says it started decoding, so the UI can show a phase rather than freeze.
        expect(sent[0]).toMatchObject({ channel: 'spectrum-progress', payload: { songId: request.songId, phase: 'decoding' } });
    });

    it('rejects an untrusted sender on every write channel', () => {
        const dir = tempDir();
        const ipcMain = fakeIpcMain();
        makeHost({ dir, ipcMain, trusted: false });
        const { sender } = fakeSender();

        // Guarded handlers throw before the handler body runs; callers see a rejected invoke.
        expect(() => ipcMain.call('spectrum-ensure', { sender }, request)).toThrow(/Untrusted renderer/);
        expect(() => ipcMain.call('spectrum-cancel', { sender }, request.songId)).toThrow(/Untrusted renderer/);
    });

    it('returns bad-request for a payload that is not a song', async () => {
        const dir = tempDir();
        const ipcMain = fakeIpcMain();
        makeHost({ dir, ipcMain });
        const { sender } = fakeSender();
        await expect(ipcMain.call('spectrum-ensure', { sender }, { songId: 'x' })).resolves.toMatchObject({
            status: 'failed',
            reason: 'bad-request',
        });
    });

    it('loads a cached strip by key and refuses a bad key', async () => {
        const dir = tempDir();
        const cache = cacheModule.createSpectrumCache({ dir: path.join(dir, 'cache') });
        const key = cache.keyFor({ fileSignature: request.fileSignature });
        const buffer = framesBuffer();
        cache.write(key, buffer);

        const ipcMain = fakeIpcMain();
        makeHost({ dir, ipcMain });
        const { sender } = fakeSender();

        const loaded = await ipcMain.call('spectrum-load', { sender }, { key });
        expect(loaded.status).toBe('ready');
        expect(loaded.header.barCount).toBe(72);
        expect(loaded.frames.length).toBe(analysis.parseFramesFile(buffer).frames.length);

        expect(ipcMain.call('spectrum-load', { sender }, { key: '../../x' })).toMatchObject({
            status: 'failed',
            reason: 'bad-request',
        });
        expect(ipcMain.call('spectrum-load', { sender }, { key: 'a'.repeat(40) })).toMatchObject({
            status: 'failed',
            reason: 'missing',
        });
    });

    it('reports cache stats and an idle status', async () => {
        const dir = tempDir();
        const ipcMain = fakeIpcMain();
        makeHost({ dir, ipcMain });
        const { sender } = fakeSender();

        const status = await ipcMain.call('spectrum-status', { sender });
        expect(status).toEqual({ running: false });
        const stats = await ipcMain.call('spectrum-cache-stats', { sender });
        expect(stats.files).toBe(0);
        expect(stats.dir).toContain('cache');
    });
});

describe('spectrum staging (the library has a File handle, not a path)', () => {
    it('accepts meta without a path and still refuses bad meta', () => {
        expect(validateMeta({ songId: request.songId, fileSignature: request.fileSignature, durationMs: request.durationMs }))
            .toEqual({ songId: request.songId, fileSignature: request.fileSignature, durationMs: request.durationMs });
        expect(validateMeta({ songId: '', fileSignature: 'x', durationMs: 1000 })).toBeNull();
        expect(validateMeta({ songId: 's', fileSignature: 'x', durationMs: 10 })).toBeNull();
        expect(validateMeta({ songId: 's', fileSignature: 'x', durationMs: analysis.SAMPLE_RATE })).toEqual({
            songId: 's',
            fileSignature: 'x',
            durationMs: analysis.SAMPLE_RATE,
        });
    });

    it('streams bytes into a temp file and hands it to the decoder', async () => {
        const dir = tempDir();
        const ipcMain = fakeIpcMain();
        makeHost({ dir, ipcMain });
        const { sender } = fakeSender();

        const begin = await ipcMain.call('spectrum-stage-begin', { sender }, {
            songId: 'song-1',
            fileSignature: 'sig-1',
            durationMs: 240000,
        });
        expect(begin).toMatchObject({ status: 'staged' });
        expect(begin.chunkBytes).toBe(16 * 1024 * 1024);

        const chunk = new Uint8Array(8192).fill(7);
        const sent = await ipcMain.call('spectrum-stage-chunk', { sender }, { stageId: begin.stageId, chunk });
        expect(sent).toEqual({ status: 'staged', received: 8192 });

        // The decoder is missing (the fake resolver answers null), but the temp file must be gone.
        const ended = await ipcMain.call('spectrum-stage-end', { sender }, { stageId: begin.stageId });
        expect(ended.status).toBe('failed');
        expect(fs.readdirSync(dir).filter(name => name.startsWith('folia-spectrum-'))).toEqual([]);
    });

    it('drops a stage when a chunk is too large, and forgets it afterwards', async () => {
        const dir = tempDir();
        const ipcMain = fakeIpcMain();
        makeHost({ dir, ipcMain });
        const { sender } = fakeSender();

        const begin = await ipcMain.call('spectrum-stage-begin', { sender }, {
            songId: 'song-1',
            fileSignature: 'sig-1',
            durationMs: 240000,
        });
        const tooBig = new Uint8Array(17 * 1024 * 1024);
        expect(await ipcMain.call('spectrum-stage-chunk', { sender }, { stageId: begin.stageId, chunk: tooBig }))
            .toMatchObject({ status: 'failed', reason: 'bad-request' });
        expect(await ipcMain.call('spectrum-stage-end', { sender }, { stageId: begin.stageId }))
            .toMatchObject({ status: 'failed', reason: 'no-stage' });
        expect(fs.readdirSync(dir).filter(name => name.startsWith('folia-spectrum-'))).toEqual([]);
    });

    it('refuses a stage whose bytes are too few to be a song', async () => {
        const dir = tempDir();
        const ipcMain = fakeIpcMain();
        makeHost({ dir, ipcMain });
        const { sender } = fakeSender();

        const begin = await ipcMain.call('spectrum-stage-begin', { sender }, {
            songId: 'song-1',
            fileSignature: 'sig-1',
            durationMs: 240000,
        });
        await ipcMain.call('spectrum-stage-chunk', { sender }, { stageId: begin.stageId, chunk: new Uint8Array(16) });
        expect(await ipcMain.call('spectrum-stage-end', { sender }, { stageId: begin.stageId }))
            .toMatchObject({ status: 'failed', reason: 'too-small' });
        expect(fs.readdirSync(dir).filter(name => name.startsWith('folia-spectrum-'))).toEqual([]);
    });

    it('abandons a stage on request without touching the decoder', async () => {
        const dir = tempDir();
        const ipcMain = fakeIpcMain();
        makeHost({ dir, ipcMain });
        const { sender } = fakeSender();

        const begin = await ipcMain.call('spectrum-stage-begin', { sender }, {
            songId: 'song-1',
            fileSignature: 'sig-1',
            durationMs: 240000,
        });
        expect(await ipcMain.call('spectrum-stage-abort', { sender }, { stageId: begin.stageId }))
            .toEqual({ abandoned: true });
        expect(await ipcMain.call('spectrum-stage-abort', { sender }, { stageId: begin.stageId }))
            .toEqual({ abandoned: false });
    });

    it('stops the decoder and removes staged files on will-quit', async () => {
        const dir = tempDir();
        const ipcMain = fakeIpcMain();
        const listeners = new Map<string, () => void>();
        createSpectrumHost({
            app: {
                getPath: () => dir,
                on: (event: string, handler: () => void) => { listeners.set(event, handler); },
            },
            ipcMain,
            isTrustedSender: () => true,
            resolveMpvPath: async () => null,
            cacheDirectory: () => path.join(dir, 'cache'),
            tempRoot: () => dir,
            maxCacheBytes: 32 * 1024 * 1024,
        });
        const { sender } = fakeSender();
        const begin = await ipcMain.call('spectrum-stage-begin', { sender }, {
            songId: 'song-1',
            fileSignature: 'sig-1',
            durationMs: 240000,
        });
        await ipcMain.call('spectrum-stage-chunk', { sender }, { stageId: begin.stageId, chunk: new Uint8Array(8192) });
        expect(fs.readdirSync(dir).filter(name => name.startsWith('folia-spectrum-'))).toHaveLength(1);

        const onWillQuit = listeners.get('will-quit');
        expect(onWillQuit).toBeTypeOf('function');
        onWillQuit!();

        expect(fs.readdirSync(dir).filter(name => name.startsWith('folia-spectrum-'))).toEqual([]);
        expect(await ipcMain.call('spectrum-stage-end', { sender }, { stageId: begin.stageId }))
            .toMatchObject({ status: 'failed', reason: 'no-stage' });
    });

    it('keeps the stage channels first-party', async () => {
        const dir = tempDir();
        const ipcMain = fakeIpcMain();
        makeHost({ dir, ipcMain, trusted: false });
        const { sender } = fakeSender();
        expect(() => ipcMain.call('spectrum-stage-begin', { sender }, {
            songId: 'song-1',
            fileSignature: 'sig-1',
            durationMs: 240000,
        })).toThrow(/Untrusted renderer/);
    });
});
