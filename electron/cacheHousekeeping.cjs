const fsp = require('node:fs/promises');
const path = require('node:path');

/**
 * Chromium 的 HTTP 缓存对这个播放器没有任何用处：它不联网，除了本机的开发服务器和
 * `folia-cover://` 之外没有东西可缓存。可它自己不会停——实测一份用了几周的 dev 配置里
 * `Cache` 长到 353 MB、`Code Cache` 到 295 MB。启动时量一次，超过上限就整目录清空。
 *
 * 只清 Chromium 自己会重建的目录，不碰 `Local Storage`、`IndexedDB`、`blob_storage`：
 * 那几处装的是用户的曲库与设置。
 */
const CHROMIUM_CACHE_CLEAR_LIMIT_BYTES = 512 * 1024 * 1024;
const CHROMIUM_CACHE_DIRECTORIES = [
    'Cache',
    'Code Cache',
    'GPUCache',
    'DawnCache',
    'DawnWebGPUCache',
    'DawnGraphiteCache',
    'Shared Dictionary',
];

const directorySize = async (directory) => {
    let total = 0;
    let entries;
    try {
        entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch {
        return 0;
    }
    for (const entry of entries) {
        const target = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            total += await directorySize(target);
            continue;
        }
        try {
            total += (await fsp.stat(target)).size;
        } catch {
            // 文件在两次调用之间被 Chromium 删掉了；当作 0 字节。
        }
    }
    return total;
};

const clearDirectoryContents = async (directory) => {
    let entries;
    try {
        entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch {
        return 0;
    }
    let removed = 0;
    for (const entry of entries) {
        try {
            await fsp.rm(path.join(directory, entry.name), { recursive: true, force: true });
            removed += 1;
        } catch {
            // 被 Chromium 打开着的那几个文件删不掉，留给下一次启动。
        }
    }
    return removed;
};

/**
 * 超过上限才清。返回实际发生的事情，方便启动日志写一行，也方便测试断言。
 */
const pruneChromiumCache = async (directory, options = {}) => {
    const limitBytes = options.limitBytes ?? CHROMIUM_CACHE_CLEAR_LIMIT_BYTES;
    const bytes = await directorySize(directory);
    if (bytes <= limitBytes) {
        return { cleared: false, bytes, removed: 0 };
    }
    const removed = await clearDirectoryContents(directory);
    return { cleared: true, bytes, removed };
};

/**
 * 把 Chromium 所有可重建缓存当一桶算：合计超过上限才整批清空。
 * 单看 `Cache` 会漏掉 Code Cache/GPU 缓存长期增长；合起来也避免每个目录各留一个上限。
 */
const pruneChromiumCaches = async (sessionRoot, options = {}) => {
    const limitBytes = options.limitBytes ?? CHROMIUM_CACHE_CLEAR_LIMIT_BYTES;
    const directories = options.directories ?? CHROMIUM_CACHE_DIRECTORIES;
    const entries = [];
    let bytes = 0;
    for (const name of directories) {
        const size = await directorySize(path.join(sessionRoot, name));
        entries.push({ name, bytes: size, removed: 0 });
        bytes += size;
    }
    if (bytes <= limitBytes) {
        return { cleared: false, bytes, removed: 0, directories: entries };
    }
    let removed = 0;
    for (const entry of entries) {
        if (entry.bytes === 0) continue;
        entry.removed = await clearDirectoryContents(path.join(sessionRoot, entry.name));
        removed += entry.removed;
    }
    return { cleared: true, bytes, removed, directories: entries };
};

module.exports = {
    CHROMIUM_CACHE_CLEAR_LIMIT_BYTES,
    CHROMIUM_CACHE_DIRECTORIES,
    directorySize,
    clearDirectoryContents,
    pruneChromiumCache,
    pruneChromiumCaches,
};
