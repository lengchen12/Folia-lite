'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const analysis = require('./analysis.cjs');

// electron/spectrum/cache.cjs
// 影子频谱的磁盘缓存：一首歌一份 .frames，键由「文件指纹 + 算法版本 + FFT 参数」算出来，
// 所以同一首歌重新导入、改标签（字节变了）或算法升级都会自然换键，旧文件由 LRU 清掉。
//
// 写盘是原子的：先写 `<key>.frames.incoming-<pid>-<ts>`，校验通过再 rename。读回时同样先
// 过一遍 parseFramesFile，坏文件（半截、旧 magic、版本不符）直接删掉当没有——渲染层只认
// 「有 / 没有」，不处理损坏。
//
// 容量按 2 GB 算：v2 每帧 141 B、60 fps，四分钟的歌 2.2 MB，约 900 首；调用方每次写完都可
// prune，扫描是同步的几百个文件，够快。

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024 * 1024;
const FILE_SUFFIX = '.frames';
const TEMP_MARKER = '.incoming-';
const STALE_TEMP_MS = 60 * 60 * 1000;

/**
 * The cache key. Anything that would make an old strip wrong belongs in here: the
 * file signature (path/size/mtime), the algorithm version, and the analysis
 * parameters that shape the frames.
 */
function cacheKeyFor({ fileSignature, algorithmVersion = analysis.ALGORITHM_VERSION } = {}) {
    const signature = typeof fileSignature === 'string' ? fileSignature.trim() : '';
    if (!signature) throw new TypeError('spectrum cache needs a file signature');
    return crypto
        .createHash('sha1')
        .update(
            [
                signature,
                `algo${algorithmVersion}`,
                `rate${analysis.SAMPLE_RATE}`,
                `fft${analysis.FFT_SIZE}`,
                `hop${analysis.HOP}`,
                `bands${analysis.BAND_COUNT}`,
                `bars${analysis.MONET_BAR_COUNT}`,
            ].join('|'),
        )
        .digest('hex');
}

function cacheFilePath(dir, key) {
    if (typeof key !== 'string' || !/^[0-9a-f]{40}$/.test(key)) throw new TypeError('spectrum cache got a bad key');
    return path.join(dir, `${key}${FILE_SUFFIX}`);
}

function statSafe(target) {
    try {
        return fs.statSync(target);
    } catch {
        return null;
    }
}

function removeQuietly(target) {
    try {
        fs.unlinkSync(target);
        return true;
    } catch {
        return false;
    }
}

function createSpectrumCache({ dir, maxBytes = DEFAULT_MAX_BYTES } = {}) {
    if (typeof dir !== 'string' || !dir) throw new TypeError('spectrum cache needs a directory');
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) throw new TypeError('spectrum cache needs a positive byte budget');
    fs.mkdirSync(dir, { recursive: true });

    /** Every .frames file, with the mtime the LRU order uses. */
    const entries = () => {
        let names;
        try {
            names = fs.readdirSync(dir);
        } catch {
            return [];
        }
        const found = [];
        for (const name of names) {
            if (!name.endsWith(FILE_SUFFIX) || name.includes(TEMP_MARKER)) continue;
            const target = path.join(dir, name);
            const stat = statSafe(target);
            if (!stat || !stat.isFile()) continue;
            found.push({ name, path: target, bytes: stat.size, mtimeMs: stat.mtimeMs });
        }
        return found;
    };

    /** Reading a cached strip counts as using it, so the LRU order follows playback. */
    const touch = target => {
        const now = new Date();
        try {
            fs.utimesSync(target, now, now);
        } catch {
            // A file that vanished between read and touch is already handled by read().
        }
    };

    const read = key => {
        const target = cacheFilePath(dir, key);
        let buffer;
        try {
            buffer = fs.readFileSync(target);
        } catch {
            return null;
        }
        try {
            analysis.parseFramesFile(buffer);
        } catch {
            removeQuietly(target);
            return null;
        }
        touch(target);
        return buffer;
    };

    const write = (key, buffer) => {
        if (!Buffer.isBuffer(buffer)) throw new TypeError('spectrum cache only writes Buffers');
        // Validate before touching the disk: a half-built strip should fail in the caller, not become
        // a file that read() then has to delete.
        analysis.parseFramesFile(buffer);
        const target = cacheFilePath(dir, key);
        const temp = path.join(dir, `${key}${FILE_SUFFIX}${TEMP_MARKER}${process.pid}-${Date.now()}`);
        fs.writeFileSync(temp, buffer);
        try {
            fs.renameSync(temp, target);
        } catch (error) {
            removeQuietly(temp);
            throw error;
        }
        touch(target);
        return target;
    };

    const remove = key => {
        try {
            return removeQuietly(cacheFilePath(dir, key));
        } catch {
            return false;
        }
    };

    const has = key => statSafe(cacheFilePath(dir, key)) !== null;

    const removeStaleTemps = now => {
        let names;
        try {
            names = fs.readdirSync(dir);
        } catch {
            return 0;
        }
        let removed = 0;
        for (const name of names) {
            if (!name.includes(TEMP_MARKER)) continue;
            const target = path.join(dir, name);
            const stat = statSafe(target);
            if (stat && now - stat.mtimeMs > STALE_TEMP_MS && removeQuietly(target)) removed += 1;
        }
        return removed;
    };

    /** Oldest-first deletion until the directory fits the budget. */
    const prune = (now = Date.now()) => {
        removeStaleTemps(now);
        const found = entries().sort((a, b) => a.mtimeMs - b.mtimeMs);
        let total = found.reduce((sum, entry) => sum + entry.bytes, 0);
        const removed = [];
        let index = 0;
        while (total > maxBytes && index < found.length) {
            const entry = found[index];
            index += 1;
            if (removeQuietly(entry.path)) {
                total -= entry.bytes;
                removed.push(entry.name);
            }
        }
        return { removed, bytes: total, files: found.length - removed.length };
    };

    /**
   * The whole directory goes: every strip is rebuilt from the song, so the settings row can offer a
   * plain "clear" next to the byte count. Stale temp files are swept as well — they are ours too.
   */
    const clearAll = () => {
        let names;
        try {
            names = fs.readdirSync(dir);
        } catch {
            return { removed: 0, bytes: 0 };
        }
        let removed = 0;
        let bytes = 0;
        for (const name of names) {
            if (!name.includes(FILE_SUFFIX) && !name.includes(TEMP_MARKER)) continue;
            const target = path.join(dir, name);
            const stat = statSafe(target);
            if (!stat || !stat.isFile()) continue;
            if (removeQuietly(target)) {
                removed += 1;
                bytes += stat.size;
            }
        }
        return { removed, bytes };
    };

    const stats = () => {
        const found = entries();
        return {
            dir,
            files: found.length,
            bytes: found.reduce((sum, entry) => sum + entry.bytes, 0),
            maxBytes,
        };
    };

    return {
        dir,
        maxBytes,
        keyFor: cacheKeyFor,
        pathFor: key => cacheFilePath(dir, key),
        has,
        read,
        write,
        remove,
        prune,
        clearAll,
        stats,
    };
}

module.exports = {
    DEFAULT_MAX_BYTES,
    FILE_SUFFIX,
    cacheKeyFor,
    cacheFilePath,
    createSpectrumCache,
};
