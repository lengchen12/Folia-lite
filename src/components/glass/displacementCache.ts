// 位移图缓存。
// 生成一张图 = 跑一遍 SDF + 噪声 + 编码成 PNG，几十毫秒；而同尺寸的面板会反复挂载。
// 预算按「像素」而不是「张数」算：时间轴那张比胶囊大一个量级。
//
// 生成放在 Worker 里做（`glassDisplacement.worker.ts`）：一张图在窗口线程上要 ~80 ms，
// 开设置的第一帧会被它拖成长任务。没有 Worker 的环境（jsdom、旧浏览器）退回同步生成。

import { buildDisplacementDataUrl } from './glassDisplacement';

const CACHE_VERSION = 1;
export const MAX_MAP_PIXELS = 4_000_000;

interface CacheEntry {
    dataUrl: string;
    pixels: number;
}

const entries = new Map<string, CacheEntry>();
let totalPixels = 0;
let hits = 0;
let misses = 0;

export interface DisplacementMapRequest {
    width: number;
    height: number;
    radius: number;
    bevel: number;
    warp: number;
    mapScale: number;
}

const keyOf = (request: DisplacementMapRequest): string => [
    `v${CACHE_VERSION}`,
    `${request.width}x${request.height}`,
    `r${Math.round(request.radius)}`,
    `b${request.bevel.toFixed(2)}`,
    `w${Math.round(request.warp)}`,
    `s${request.mapScale.toFixed(2)}`,
].join('|');

const pixelCountOf = (request: DisplacementMapRequest): number =>
    Math.ceil(request.width * request.mapScale) * Math.ceil(request.height * request.mapScale);

const store = (key: string, request: DisplacementMapRequest, dataUrl: string): void => {
    const pixels = pixelCountOf(request);
    entries.set(key, { dataUrl, pixels });
    totalPixels += pixels;

    while (totalPixels > MAX_MAP_PIXELS && entries.size > 1) {
        const oldest = entries.keys().next();
        if (oldest.done) break;
        const evicted = entries.get(oldest.value);
        entries.delete(oldest.value);
        if (evicted) totalPixels -= evicted.pixels;
    }
};

const touch = (key: string, entry: CacheEntry): string => {
    hits += 1;
    // LRU：命中就挪到队尾
    entries.delete(key);
    entries.set(key, entry);
    return entry.dataUrl;
};

export function getDisplacementMap(request: DisplacementMapRequest): string {
    const key = keyOf(request);
    const found = entries.get(key);
    if (found) return touch(key, found);

    const dataUrl = buildDisplacementDataUrl({
        width: request.width,
        height: request.height,
        radius: request.radius,
        bevel: request.bevel,
        warp: request.warp,
        scale: request.mapScale,
    }).dataUrl;
    misses += 1;
    store(key, request, dataUrl);
    return dataUrl;
}

interface DisplacementWorkerResponse {
    id: number;
    dataUrl?: string;
    error?: string;
}

let worker: Worker | null = null;
let workerFailed = false;
let nextWorkerRequestId = 1;
const pendingById = new Map<number, { key: string; request: DisplacementMapRequest; resolve: (url: string) => void }>();
const pendingByKey = new Map<string, Promise<string>>();

const resolveFallback = (key: string, request: DisplacementMapRequest, resolve: (url: string) => void): void => {
    pendingByKey.delete(key);
    resolve(getDisplacementMap(request));
};

const ensureWorker = (): Worker | null => {
    if (workerFailed) return null;
    if (worker) return worker;
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
    try {
        const created = new Worker(new URL('./glassDisplacement.worker.ts', import.meta.url), { type: 'module' });
        created.onmessage = (event: MessageEvent<DisplacementWorkerResponse>) => {
            const response = event.data;
            const pending = pendingById.get(response.id);
            if (!pending) return;
            pendingById.delete(response.id);
            pendingByKey.delete(pending.key);
            if (response.error || !response.dataUrl) {
                pending.resolve(getDisplacementMap(pending.request));
                return;
            }
            misses += 1;
            store(pending.key, pending.request, response.dataUrl);
            pending.resolve(response.dataUrl);
        };
        created.onerror = () => {
            // Worker 起不来（打包路径、CSP…）：已经排队的请求直接同步算完，之后都走同步。
            workerFailed = true;
            created.terminate();
            if (worker === created) worker = null;
            for (const [, pending] of pendingById) {
                resolveFallback(pending.key, pending.request, pending.resolve);
            }
            pendingById.clear();
        };
        worker = created;
        return created;
    } catch {
        workerFailed = true;
        return null;
    }
};

/** 异步版：Worker 可用时把计算与 PNG 编码挪出窗口线程；否则同步生成。 */
export function getDisplacementMapAsync(request: DisplacementMapRequest): Promise<string> {
    const key = keyOf(request);
    const found = entries.get(key);
    if (found) return Promise.resolve(touch(key, found));

    const inFlight = pendingByKey.get(key);
    if (inFlight) return inFlight;

    const activeWorker = ensureWorker();
    if (!activeWorker) return Promise.resolve(getDisplacementMap(request));

    let resolveUrl!: (url: string) => void;
    const promise = new Promise<string>((resolve) => {
        resolveUrl = resolve;
    });
    pendingByKey.set(key, promise);
    const id = nextWorkerRequestId;
    nextWorkerRequestId += 1;
    pendingById.set(id, { key, request, resolve: resolveUrl });
    try {
        activeWorker.postMessage({
            id,
            options: {
                width: request.width,
                height: request.height,
                radius: request.radius,
                bevel: request.bevel,
                warp: request.warp,
                scale: request.mapScale,
            },
        });
    } catch {
        pendingById.delete(id);
        pendingByKey.delete(key);
        resolveUrl(getDisplacementMap(request));
    }
    return promise;
}

export function __glassCacheStats(): { hits: number; misses: number; pixels: number; entries: number } {
    return { hits, misses, pixels: totalPixels, entries: entries.size };
}

export function __resetGlassCache(): void {
    for (const [, pending] of pendingById) {
        pending.resolve(getDisplacementMap(pending.request));
    }
    pendingById.clear();
    pendingByKey.clear();
    entries.clear();
    totalPixels = 0;
    hits = 0;
    misses = 0;
}
