// electron/diskUsage.cjs
// 这个应用往盘上写了多少，按小时记。没有测量工具时，"今天怎么涨了 3 GB"只能靠猜；这里每 60 秒
// 量一次数据目录里几个会长大的文件夹，把增量按小时写进主进程日志。
//
// 口径（docs/plans/perf-budget.md 第六节第 1 项）：Cache（Chromium 的 HTTP/代码缓存）、
// local-cover-assets（本地封面）、artifacts（导出与临时产物）、IndexedDB（曲库与播放历史）、
// logs（日志）。只读目录、只写日志：没有 IPC，不碰渲染进程，也不进设置。
//
// 读不到的目录按 0 算（第一次写入之前它本来就不存在），符号链接跳过；一次扫描超过 300 ms 就
// 打一条 warn 并把间隔退到每 5 分钟——盘慢的机器上不该为了记数自己变成负担。

const fsp = require('node:fs/promises');
const path = require('node:path');

const TICK_MS = 60_000;
const HOUR_MS = 3_600_000;
const SLOW_SCAN_MS = 300;
/** 一次扫描太慢时，往后每几个 tick 才扫一次。 */
const SLOW_SCAN_BACKOFF = 5;

/** 分开记账的文件夹（数据目录下），以及日志里的短名。 */
const FOLDERS = [
    { name: 'Cache', dir: 'Cache', short: 'cache' },
    { name: 'local-cover-assets', dir: 'local-cover-assets', short: 'covers' },
    { name: 'artifacts', dir: 'artifacts', short: 'artifacts' },
    { name: 'IndexedDB', dir: 'IndexedDB', short: 'indexeddb' },
    { name: 'logs', dir: 'logs', short: 'logs' },
];

const MB = 1048576;

/** 总量决定单位：一兆以上报 MB（小数点后一位），不到一兆报 KB——量小的时候 MB 全是 0.0。 */
const unitFor = bytes => (Math.abs(bytes) >= MB ? { divisor: MB, unit: 'MB', digits: 1 } : { divisor: 1024, unit: 'KB', digits: 0 });

const formatIn = (bytes, { divisor, digits }) => (bytes / divisor).toFixed(digits);

/** `+12.3 MB this hour (covers 10.1, cache 1.8)`：只列有增量的项，大的在前。 */
const describe = (bytes, suffixes, parts) => {
    const unit = unitFor(bytes);
    return `+${formatIn(bytes, unit)} ${unit.unit} ${suffixes}${parts.length ? ` (${parts.join(', ')})` : ''}`;
};

/**
 * 一个目录下的文件总字节。读不到的子目录（EPERM、正在被删）按 0 算，符号链接不跟：数据目录里的
 * 链接都是外部磁盘或别的程序的东西，量进来就不是"这个应用写了多少"。
 */
const directoryBytes = async (directory) => {
    let total = 0;
    let entries;
    try {
        entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch {
        return 0;
    }
    for (const entry of entries) {
        const target = path.join(directory, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
            total += await directoryBytes(target);
            continue;
        }
        if (!entry.isFile()) continue;
        try {
            const stat = await fsp.lstat(target);
            total += stat.size;
        } catch {
            // 扫描期间被删掉的文件不计。
        }
    }
    return total;
};

/**
 * 一次扫描：{ cache: 1234, covers: 0, ... }，单位字节。Chromium 的 Cache 不一定在数据目录下
 * （Electron 的 sessionData 可以和 userData 分开），所以它可以单独给。
 */
const measureFolders = async (rootDir, { cacheDir = null, folders = FOLDERS } = {}) => {
    const sizes = {};
    for (const folder of folders) {
        const base = folder.dir === 'Cache' && cacheDir ? cacheDir : path.join(rootDir, folder.dir);
        sizes[folder.short] = await directoryBytes(base);
    }
    return sizes;
};

/**
 * 起一个采样器。返回 { sample, tick, stop, snapshot }：`tick()` 是定时器调的那一步，测试可以直接
 * 调它；`stop()` 记一次会话总计并把定时器停掉。定时器 unref，不拦着进程退出。
 */
const startDiskUsageSampler = ({
    rootDir,
    cacheDir = null,
    log = line => console.log(line),
    warn = line => console.warn(line),
    tickMs = TICK_MS,
    hourMs = HOUR_MS,
    now = Date.now,
} = {}) => {
    if (!rootDir) throw new Error('startDiskUsageSampler needs a rootDir');

    let previous = null;
    let hourStart = now();
    let hourTotals = {};
    let sessionTotals = {};
    let ticks = 0;
    let skipEvery = 1;
    let lastSlowWarningAt = 0;
    let timer = null;
    let running = false;
    let stopped = false;

    const addTotals = (target, delta) => {
        for (const [key, value] of Object.entries(delta)) {
            target[key] = (target[key] ?? 0) + value;
        }
    };

    const sample = async () => {
        const startedAt = now();
        const sizes = await measureFolders(rootDir, { cacheDir });
        const elapsed = now() - startedAt;
        if (elapsed > SLOW_SCAN_MS) {
            skipEvery = SLOW_SCAN_BACKOFF;
            if (now() - lastSlowWarningAt >= hourMs) {
                lastSlowWarningAt = now();
                warn(`[Disk] measuring took ${elapsed} ms, backing off to every ${Math.round((tickMs * SLOW_SCAN_BACKOFF) / 1000)} s`);
            }
        } else if (skipEvery !== 1) {
            skipEvery = 1;
        }
        return { sizes, elapsed };
    };

    const flushHour = () => {
        const total = Object.values(hourTotals).reduce((sum, value) => sum + value, 0);
        if (total !== 0) {
            log(`[Disk] ${describe(total, 'this hour', describeParts(hourTotals, total))}`);
        }
        hourTotals = {};
        hourStart = now();
    };

    const tick = async () => {
        if (stopped || running) return;
        ticks += 1;
        if (skipEvery > 1 && ticks % skipEvery !== 0) return;
        running = true;
        try {
            const { sizes } = await sample();
            if (previous) {
                const delta = {};
                for (const key of Object.keys(sizes)) {
                    delta[key] = sizes[key] - (previous[key] ?? 0);
                }
                addTotals(hourTotals, delta);
                addTotals(sessionTotals, delta);
            }
            previous = sizes;
            if (now() - hourStart >= hourMs) flushHour();
        } catch (error) {
            warn(`[Disk] could not measure ${rootDir}: ${error?.message || error}`);
        } finally {
            running = false;
        }
    };

    const stop = () => {
        if (stopped) return;
        stopped = true;
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        const total = Object.values(sessionTotals).reduce((sum, value) => sum + value, 0);
        if (total !== 0) log(`[Disk] ${describe(total, 'this session', describeParts(sessionTotals, total))}`);
    };

    const schedule = () => {
        if (stopped) return;
        timer = setTimeout(() => {
            void tick().finally(schedule);
        }, tickMs);
        timer.unref?.();
    };

    const ready = tick().then(() => undefined);
    void ready.finally(schedule);

    return {
        sample,
        tick,
        ready,
        stop,
        get snapshot() {
            return { previous, hourTotals, sessionTotals };
        },
    };
};

/** `covers 10.1, cache 1.8`：按增量从大到小，只要非零项，单位跟总量一致。 */
function describeParts(totals, total) {
    const unit = unitFor(total);
    return Object.entries(totals)
        .filter(([, value]) => value !== 0)
        .sort((left, right) => right[1] - left[1])
        .map(([key, value]) => `${key} ${formatIn(value, unit)}`);
}

module.exports = {
    FOLDERS,
    SLOW_SCAN_MS,
    directoryBytes,
    measureFolders,
    startDiskUsageSampler,
};
