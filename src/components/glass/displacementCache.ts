// 位移图缓存。
// 生成一张图 = 跑一遍 SDF + 噪声 + 编码成 PNG，几十毫秒；而同尺寸的面板会反复挂载。
// 预算按「像素」而不是「张数」算：时间轴那张比胶囊大一个量级。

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

export function getDisplacementMap(request: DisplacementMapRequest): string {
    const key = keyOf(request);
    const found = entries.get(key);
    if (found) {
        hits += 1;
        // LRU：命中就挪到队尾
        entries.delete(key);
        entries.set(key, found);
        return found.dataUrl;
    }

    const encoded = buildDisplacementDataUrl({
        width: request.width,
        height: request.height,
        radius: request.radius,
        bevel: request.bevel,
        warp: request.warp,
        scale: request.mapScale,
    });
    const dataUrl = encoded.dataUrl;
    misses += 1;

    const pixels = Math.ceil(request.width * request.mapScale) * Math.ceil(request.height * request.mapScale);
    entries.set(key, { dataUrl, pixels });
    totalPixels += pixels;

    while (totalPixels > MAX_MAP_PIXELS && entries.size > 1) {
        const oldest = entries.keys().next();
        if (oldest.done) break;
        const evicted = entries.get(oldest.value);
        entries.delete(oldest.value);
        if (evicted) totalPixels -= evicted.pixels;
    }

    return dataUrl;
}

export function __glassCacheStats(): { hits: number; misses: number; pixels: number; entries: number } {
    return { hits, misses, pixels: totalPixels, entries: entries.size };
}

export function __resetGlassCache(): void {
    entries.clear();
    totalPixels = 0;
    hits = 0;
    misses = 0;
}
