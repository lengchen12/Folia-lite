'use strict';

// 整首歌的字节先一次性搬进主进程内存，之后 mpv 每次 Range 请求都从这里切，不再回渲染端要。
// 目的只有一个：播放期间不再有「主进程 ⇄ 渲染端」的往返，渲染端被长任务压住时 mpv 不会断粮。
// 不落盘（SSD 只读不写），每首歌一份 Buffer，换歌即释放。

const DEFAULT_MAX_BYTES = 96 * 1024 * 1024;
// 主进程里同时留几首：当前 + 预载的下一首，再多就是泄漏（2026-11-19 实测按首累积到 271 MB）。
const MAX_TOTAL_BYTES = 192 * 1024 * 1024;
const MAX_ENTRIES = 3;

/**
 * @param {{ maxBytes?: number }} options
 */
function createStagedSources(options = {}) {
    const { maxBytes = DEFAULT_MAX_BYTES } = options;
    /** sourceKey → { buffer: Buffer, size: number, received: number } */
    const entries = new Map();

    const release = sourceKey => {
        entries.delete(sourceKey);
    };

    const releaseAll = () => {
        entries.clear();
    };

    /** 开始接收一份源；超过上限或大小不合法时返回 null（调用方继续走逐块请求的老路）。 */
    const begin = (sourceKey, size) => {
        if (typeof sourceKey !== 'string' || sourceKey === '') return null;
        if (!Number.isSafeInteger(size) || size < 0) return null;
        if (size > maxBytes) return null;
        // 同一份源重复 begin（窗口重建后重新登记）就从头来过，旧的 Buffer 直接丢掉。
        entries.delete(sourceKey);
        // 换歌即释放：只留最新的几首，别让整首缓冲随切歌一路堆在主进程里。
        let total = 0;
        for (const entry of entries.values()) total += entry.size;
        for (const key of [...entries.keys()]) {
            if (entries.size < MAX_ENTRIES && total + size <= MAX_TOTAL_BYTES) break;
            const dropped = entries.get(key);
            total -= dropped ? dropped.size : 0;
            entries.delete(key);
        }
        const entry = { buffer: Buffer.allocUnsafe(size), size, received: 0 };
        entries.set(sourceKey, entry);
        return { size };
    };

    /** 收一块；offset 由渲染端按顺序给出。落进来之前先按 size 校验，越界的直接拒。 */
    const append = (sourceKey, offset, data) => {
        const entry = entries.get(sourceKey);
        if (!entry) return false;
        if (!Number.isSafeInteger(offset) || offset < 0) return false;
        const bytes = data instanceof Uint8Array ? data : null;
        if (!bytes) return false;
        if (offset + bytes.byteLength > entry.size) return false;
        Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).copy(entry.buffer, offset);
        entry.received = Math.max(entry.received, offset + bytes.byteLength);
        return true;
    };

    const isComplete = sourceKey => {
        const entry = entries.get(sourceKey);
        return Boolean(entry) && entry.received >= entry.size;
    };

    /** 只在这份源已经整份到齐时才给切片：没到齐就让调用方回落到逐块请求，避免半份数据被当成完整文件。 */
    const read = (sourceKey, offset, length) => {
        const entry = entries.get(sourceKey);
        if (!entry || entry.received < entry.size) return null;
        if (!Number.isSafeInteger(offset) || offset < 0 || offset >= entry.size) return null;
        if (!Number.isSafeInteger(length) || length < 0) return null;
        const end = Math.min(offset + length, entry.size);
        return entry.buffer.subarray(offset, end);
    };

    const stagedBytes = () => {
        let total = 0;
        for (const entry of entries.values()) total += entry.size;
        return total;
    };

    return { begin, append, read, isComplete, release, releaseAll, stagedBytes, maxBytes };
}

module.exports = { createStagedSources, DEFAULT_MAX_BYTES };
