'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const analysis = require('./analysis.cjs');
const { createSpectrumCache } = require('./cache.cjs');
const sidecar = require('./sidecar.cjs');
const { createSenderGuardedHandler } = require('../ipcAccessGuard.cjs');

// electron/spectrum/host.cjs
// 影子频谱的主进程半边：把「这首歌需要一份频谱」变成文件。
//
// 一次只跑一首（分析是 CPU 密集的，并发只会让两首都变慢），新的请求顶掉旧的那首；
// 解码交给辅助 mpv（不打开音频设备），分析在主进程里按 8 ms 一片让出事件循环——播放
// 控制不能被它卡住，但也不值得为它开一个 worker。
//
// 缓存是事实来源：命中就立刻回答，没命中才解码。渲染层拿到的永远是「文件 + 头」，
// 播放时的取帧与插值由 S3 的桥接层做。

const MIN_DURATION_MS = 1000;
const MAX_DURATION_MS = 3 * 60 * 60 * 1000;
const ANALYSIS_SLICE_MS = 8;
const PROGRESS_CHANNEL = 'spectrum-progress';
// A staged song is streamed in from the renderer because the library keeps file handles, not absolute
// paths: the renderer reads its handle, we write a temp file here and hand that to mpv.
const MAX_STAGE_BYTES = 512 * 1024 * 1024;
const MAX_STAGE_CHUNK_BYTES = 16 * 1024 * 1024;

const failure = reason => ({ status: 'failed', reason });

const isText = value => typeof value === 'string' && value.trim().length > 0;

/** The part of a request that does not depend on how the bytes reach us. */
function validateMeta(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const { songId, fileSignature, durationMs } = payload;
    if (!isText(songId) || songId.length > 200) return null;
    if (!isText(fileSignature) || fileSignature.length > 1024) return null;
    if (!Number.isFinite(durationMs) || durationMs < MIN_DURATION_MS || durationMs > MAX_DURATION_MS) return null;
    return { songId, fileSignature, durationMs: Math.round(durationMs) };
}

/** The dev CLI's shape: a real file on disk (the app itself has no path, see the staging channels). */
function validateRequest(payload) {
    const meta = validateMeta(payload);
    if (!meta) return null;
    const { filePath } = payload;
    if (!isText(filePath) || filePath.length > 4096 || !path.isAbsolute(filePath)) return null;
    return { ...meta, filePath };
}

const createSpectrumHost = ({
    app,
    ipcMain,
    isTrustedSender,
    resolveMpvPath,
    cacheDirectory,
    tempRoot,
    maxCacheBytes,
    senderFor,
}) => {
    const isTrusted = event => typeof isTrustedSender === 'function' && isTrustedSender(event);

    let cache = null;
    const getCache = () => {
        if (!cache) {
            const dir = typeof cacheDirectory === 'function' ? cacheDirectory() : cacheDirectory;
            cache = createSpectrumCache({ dir, maxBytes: maxCacheBytes });
        }
        return cache;
    };

    const userData = () => (app?.getPath ? app.getPath('userData') : null);

    const sendProgress = (event, payload) => {
        const target = senderFor?.(event) ?? event?.sender;
        if (!target || target.isDestroyed?.()) return;
        try {
            target.send(PROGRESS_CHANNEL, payload);
        } catch {
            // The window went away mid-analysis; nothing else to do.
        }
    };

    /** The one task that may be running. `cancelled` is checked between analysis slices. */
    let current = null;

    const cancelCurrent = () => {
        if (!current) return false;
        current.cancelled = true;
        current.controller.abort();
        return true;
    };

    const waitForIdle = async () => {
        while (current) {
            const running = current;
            try {
                await running.done;
            } catch {
                // The task reports its own failure; the queue only needs it to end.
            }
            if (current === running) current = null;
        }
    };

    /** Yield every ANALYSIS_SLICE_MS so playback commands still get serviced. */
    const analyzeChunks = async ({ samples, onProgress, cancelled }) => {
        const count = analysis.frameCountFor(samples.length);
        const analyzeFrame = analysis.createAnalyzer();
        const frames = Buffer.alloc(count * analysis.FRAME_BYTES);
        const step = Math.max(1, Math.round(count / 20));
        let index = 0;
        let sliceStart = Date.now();
        while (index < count) {
            if (cancelled()) return null;
            const frame = analyzeFrame(samples, index * analysis.HOP);
            frames.set(frame, index * analysis.FRAME_BYTES);
            index += 1;
            if (index % step === 0) onProgress(index / count);
            if (Date.now() - sliceStart >= ANALYSIS_SLICE_MS) {
                sliceStart = Date.now();
                await new Promise(resolve => setImmediate(resolve));
            }
        }
        const durationMs = Math.round((samples.length / analysis.SAMPLE_RATE) * 1000);
        return { frames, frameCount: count, durationMs };
    };

    const runEnsure = async (event, request, sourcePath = request.filePath) => {
        const cacheStore = getCache();
        const key = cacheStore.keyFor({ fileSignature: request.fileSignature });
        // A cache hit answers without touching mpv: playback may already be running.
        const cached = cacheStore.read(key);
        if (cached) {
            try {
                const parsed = analysis.parseFramesFile(cached);
                return { status: 'ready', cached: true, key, bytes: cached.length, header: parsed.header };
            } catch {
                cacheStore.remove(key);
            }
        }

        const mpvPath = typeof resolveMpvPath === 'function' ? await resolveMpvPath(sourcePath) : null;
        sendProgress(event, { songId: request.songId, phase: 'decoding', progress: 0 });

        const task = current;
        const decodeStarted = Date.now();
        let decoded;
        try {
            decoded = await sidecar.decodeToPcm({
                file: sourcePath,
                mpvPath: mpvPath ?? undefined,
                expectedDurationMs: request.durationMs,
                signal: task.controller.signal,
                tempRoot: typeof tempRoot === 'function' ? tempRoot() : undefined,
            });
        } catch (error) {
            if (task.cancelled) return failure('cancelled');
            const reason = error?.code === 'ABORT_ERR' ? 'cancelled' : mpvPath ? 'decode-failed' : 'no-mpv';
            return failure(reason);
        }
        const decodeMs = Date.now() - decodeStarted;

        sendProgress(event, { songId: request.songId, phase: 'analyzing', progress: 0 });
        const analyzeStarted = Date.now();
        let analyzed;
        try {
            const pcm = fs.readFileSync(decoded.pcmPath);
            const samples = analysis.samplesFromPcm(pcm);
            analyzed = await analyzeChunks({
                samples,
                cancelled: () => task.cancelled,
                onProgress: progress => sendProgress(event, { songId: request.songId, phase: 'analyzing', progress }),
            });
        } catch {
            decoded.cleanup();
            return failure('analysis-failed');
        } finally {
            decoded.cleanup();
        }
        if (!analyzed) return failure('cancelled');
        const analyzeMs = Date.now() - analyzeStarted;

        let encoded;
        try {
            encoded = analysis.encodeFrames(analyzed);
            cacheStore.write(key, encoded);
            cacheStore.prune();
        } catch {
            return failure('cache-failed');
        }
        sendProgress(event, { songId: request.songId, phase: 'ready', progress: 1 });
        const parsed = analysis.parseFramesFile(encoded);
        return {
            status: 'ready',
            cached: false,
            key,
            bytes: encoded.length,
            header: parsed.header,
            decodeMs,
            analyzeMs,
            totalMs: Date.now() - decodeStarted,
        };
    };

    // Staged songs: the renderer has the file handle, so it streams the bytes here in bounded chunks and
    // we write a temp file for mpv. One song at a time, same as the analysis queue.
    /** stageId -> { fd, file, meta, bytes } */
    const stages = new Map();

    const discardStage = stageId => {
        const stage = stages.get(stageId);
        if (!stage) return null;
        stages.delete(stageId);
        try { fs.closeSync(stage.fd); } catch { /* already closed */ }
        try { fs.unlinkSync(stage.file); } catch { /* already gone */ }
        return stage;
    };

    const discardAllStages = () => {
        for (const stageId of Array.from(stages.keys())) discardStage(stageId);
    };

    const stageDirectory = () => {
        const dir = typeof tempRoot === 'function' ? tempRoot() : tempRoot;
        return typeof dir === 'string' && dir ? dir : undefined;
    };

    const beginTask = (event, request, sourcePath, onSettled) => {
        const controller = new AbortController();
        const task = { request, controller, cancelled: false, done: null };
        current = task;
        task.done = (async () => {
            try {
                return await runEnsure(event, request, sourcePath);
            } catch {
                return failure('analysis-failed');
            } finally {
                if (current === task) current = null;
                onSettled?.();
            }
        })();
        return task.done;
    };

    const firstParty = (channel, handler) => createSenderGuardedHandler({ channel, isTrusted, handler });

    ipcMain.handle('spectrum-stage-begin', firstParty('spectrum-stage-begin', (_event, payload) => {
        const meta = validateMeta(payload);
        if (!meta) return failure('bad-request');
        discardAllStages();
        const dir = stageDirectory();
        if (!dir) return failure('stage-failed');
        const file = path.join(dir, `folia-spectrum-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}.bin`);
        try {
            const fd = fs.openSync(file, 'w');
            const stageId = crypto.randomBytes(12).toString('hex');
            stages.set(stageId, { fd, file, meta, bytes: 0 });
            return { status: 'staged', stageId, chunkBytes: MAX_STAGE_CHUNK_BYTES };
        } catch {
            return failure('stage-failed');
        }
    }));

    ipcMain.handle('spectrum-stage-chunk', firstParty('spectrum-stage-chunk', (_event, payload) => {
        const stageId = typeof payload?.stageId === 'string' ? payload.stageId : '';
        const stage = stages.get(stageId);
        if (!stage) return failure('no-stage');
        const chunk = payload?.chunk;
        const bytes = chunk instanceof Uint8Array
            ? chunk
            : (chunk instanceof ArrayBuffer ? new Uint8Array(chunk) : null);
        if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_STAGE_CHUNK_BYTES) {
            discardStage(stageId);
            return failure('bad-request');
        }
        if (stage.bytes + bytes.byteLength > MAX_STAGE_BYTES) {
            discardStage(stageId);
            return failure('too-large');
        }
        try {
            fs.writeSync(stage.fd, bytes);
            stage.bytes += bytes.byteLength;
            return { status: 'staged', received: stage.bytes };
        } catch {
            discardStage(stageId);
            return failure('stage-failed');
        }
    }));

    ipcMain.handle('spectrum-stage-abort', firstParty('spectrum-stage-abort', (_event, payload) => {
        const stageId = typeof payload?.stageId === 'string' ? payload.stageId : '';
        return { abandoned: Boolean(discardStage(stageId)) };
    }));

    ipcMain.handle('spectrum-stage-end', firstParty('spectrum-stage-end', async (event, payload) => {
        const stageId = typeof payload?.stageId === 'string' ? payload.stageId : '';
        const stage = stages.get(stageId);
        if (!stage) return failure('no-stage');
        stages.delete(stageId);
        try { fs.closeSync(stage.fd); } catch { /* already closed */ }
        if (stage.bytes < 4096) {
            try { fs.unlinkSync(stage.file); } catch { /* already gone */ }
            return failure('too-small');
        }
        cancelCurrent();
        await waitForIdle();
        return beginTask(event, stage.meta, stage.file, () => {
            try { fs.unlinkSync(stage.file); } catch { /* already gone */ }
        });
    }));

    ipcMain.handle('spectrum-ensure', firstParty('spectrum-ensure', async (event, payload) => {
        const request = validateRequest(payload);
        if (!request) return failure('bad-request');
        // Latest wins: a second request while the first is decoding/analyzing replaces it.
        cancelCurrent();
        await waitForIdle();
        return beginTask(event, request, request.filePath);
    }));

    ipcMain.handle('spectrum-status', firstParty('spectrum-status', () => {
        if (!current) return { running: false };
        return {
            running: true,
            songId: current.request.songId,
            phase: 'running',
            cancelled: current.cancelled,
        };
    }));

    ipcMain.handle('spectrum-cancel', firstParty('spectrum-cancel', (_event, songId) => {
        if (!current) return { cancelled: false };
        if (isText(songId) && songId !== current.request.songId) return { cancelled: false };
        return { cancelled: cancelCurrent() };
    }));

    ipcMain.handle('spectrum-load', firstParty('spectrum-load', (_event, payload) => {
        const key = typeof payload?.key === 'string' ? payload.key : '';
        if (!/^[0-9a-f]{40}$/.test(key)) return failure('bad-request');
        const buffer = getCache().read(key);
        if (!buffer) return failure('missing');
        try {
            const parsed = analysis.parseFramesFile(buffer);
            return { status: 'ready', key, header: parsed.header, frames: parsed.frames };
        } catch {
            return failure('corrupt');
        }
    }));

    ipcMain.handle('spectrum-cache-stats', firstParty('spectrum-cache-stats', () => getCache().stats()));

    // Settings' storage tab clears this cache like the other four; nothing here is user data.
    ipcMain.handle('spectrum-cache-clear', firstParty('spectrum-cache-clear', () => getCache().clearAll()));

    // 退出时把正在解码的 mpv 子进程停掉并删掉暂存文件：sidecar 是独立进程，主进程退出后
    // 它还会跑完这一次解码，临时 PCM 目录也会留在 %TEMP% 里。
    if (app && typeof app.on === 'function') {
        app.on('will-quit', () => {
            cancelCurrent();
            discardAllStages();
        });
    }

    return {
        cancel: cancelCurrent,
        discardStages: discardAllStages,
        isRunning: () => Boolean(current),
        cache: () => getCache(),
        root: () => userData(),
    };
};

module.exports = {
    MIN_DURATION_MS,
    MAX_DURATION_MS,
    ANALYSIS_SLICE_MS,
    MAX_STAGE_BYTES,
    MAX_STAGE_CHUNK_BYTES,
    PROGRESS_CHANNEL,
    validateMeta,
    validateRequest,
    createSpectrumHost,
};
