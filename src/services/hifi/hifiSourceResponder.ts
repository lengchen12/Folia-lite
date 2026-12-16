import type { HifiReadRequest, HifiReadResponse } from '../../types/hifi';

// src/services/hifi/hifiSourceResponder.ts
// 本地歌曲交给 mpv 时，主进程的源桥按块向渲染端要字节；这里记着 sourceKey → File，按请求切片回送。

export type HifiSourceResponder = {
    register: (sourceKey: string, file: Blob) => void;
    unregister: (sourceKey: string) => void;
    clear: () => void;
    has: (sourceKey: string) => boolean;
    /** 读出请求的那一段，交给 respond，并把同一个回应返回给调用方。 */
    handleRead: (request: HifiReadRequest) => Promise<HifiReadResponse>;
};

export type HifiSourceResponderOptions = {
    /** 把回应送回主进程，通常是 window.electron.hifi.respondRead。 */
    respond: (readId: string, response: HifiReadResponse) => void | Promise<void>;
    /**
     * 可选：把整首字节搬进主进程内存（window.electron.hifi.stageSource / stageChunk）。
     * 有它时，播放期间的 Range 请求由主进程内存直接回答，渲染端被长任务压住也不会让 mpv 断粮。
     */
    stage?: {
        begin: (sourceKey: string, size: number) => Promise<boolean>;
        chunk: (sourceKey: string, offset: number, data: Uint8Array) => Promise<boolean>;
    };
};

/** 每块 8 MB：太小是往返次数多，太大是一次性占住渲染端更久。 */
const STAGE_CHUNK_BYTES = 8 * 1024 * 1024;
/**
 * C5：起播/切歌后先等这么久再把整首搬进主进程。启动头几秒渲染端在画首屏、解封面，
 * 搬运 25 MB 的切片会抢同一根线程；这期间 Range 请求照旧走逐块回送。
 */
const STAGE_DELAY_MS = 5_000;

const isValidRange = (offset: number, length: number) => (
    Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(length) && length >= 0
);

export const createHifiSourceResponder = ({ respond, stage }: HifiSourceResponderOptions): HifiSourceResponder => {
    const sources = new Map<string, Blob>();
    /** sourceKey → 这次暂存是否还要继续（注销就置 false，正在跑的那一轮下一块就停）。 */
    const staging = new Map<string, boolean>();
    /** sourceKey → 还没到时的那只延迟计时器。 */
    const stageTimers = new Map<string, ReturnType<typeof setTimeout>>();

    const stageWholeFile = async (sourceKey: string, file: Blob) => {
        if (!stage) return;
        staging.set(sourceKey, true);
        try {
            const started = await stage.begin(sourceKey, file.size);
            if (!started) {
                staging.delete(sourceKey);
                return;
            }
            for (let offset = 0; offset < file.size; offset += STAGE_CHUNK_BYTES) {
                if (staging.get(sourceKey) !== true) return;
                const slice = file.slice(offset, Math.min(offset + STAGE_CHUNK_BYTES, file.size));
                const bytes = new Uint8Array(await slice.arrayBuffer());
                if (staging.get(sourceKey) !== true) return;
                const accepted = await stage.chunk(sourceKey, offset, bytes);
                if (!accepted) return;
            }
        } catch (error) {
            console.warn('[HiFi] could not stage the whole file in the main process', error);
        } finally {
            staging.delete(sourceKey);
        }
    };

    const read = async ({ sourceKey, offset, length }: HifiReadRequest): Promise<HifiReadResponse> => {
        const file = sources.get(sourceKey);
        if (!file) {
            return { status: 'unknown-source' };
        }
        if (!isValidRange(offset, length)) {
            console.warn('[HiFi] source read rejected: invalid range', { offset, length });
            return { status: 'failed' };
        }
        try {
            // slice 自己会把越过文件尾的部分截掉，尾块和越界都回实际读到的字节。
            const buffer = await file.slice(offset, offset + length).arrayBuffer();
            return { status: 'ok', data: new Uint8Array(buffer) };
        } catch (error) {
            console.warn('[HiFi] source read failed', error);
            return { status: 'failed' };
        }
    };

    return {
        register: (sourceKey, file) => {
            sources.set(sourceKey, file);
            const pending = stageTimers.get(sourceKey);
            if (pending !== undefined) clearTimeout(pending);
            if (!stage) return;
            // 后台搬运，不 await：起播不等它，搬完之前仍然走逐块请求；留出起播那几秒再开始。
            const timer = setTimeout(() => {
                stageTimers.delete(sourceKey);
                if (sources.get(sourceKey) !== file) return;
                void stageWholeFile(sourceKey, file);
            }, STAGE_DELAY_MS);
            stageTimers.set(sourceKey, timer);
        },
        unregister: (sourceKey) => {
            const timer = stageTimers.get(sourceKey);
            if (timer !== undefined) {
                clearTimeout(timer);
                stageTimers.delete(sourceKey);
            }
            sources.delete(sourceKey);
            staging.set(sourceKey, false);
        },
        clear: () => {
            for (const timer of stageTimers.values()) clearTimeout(timer);
            stageTimers.clear();
            sources.clear();
            for (const key of staging.keys()) staging.set(key, false);
        },
        has: (sourceKey) => sources.has(sourceKey),
        handleRead: async (request) => {
            const response = await read(request);
            try {
                await respond(request.readId, response);
            } catch (error) {
                console.warn('[HiFi] source read reply failed', error);
            }
            return response;
        },
    };
};

/** 本地源的随机键：32 位十六进制，符合主进程对 sourceKey 的校验。 */
export const createSourceKey = (): string => {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
};
