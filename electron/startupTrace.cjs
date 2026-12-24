// electron/startupTrace.cjs
//
// D1：启动时间线落盘。主进程自己的点（moduleLoaded、whenReady、windowCreated、windowReadyToShow、
// windowShow、didFinishLoad）和渲染层经 `startup-trace` 发来的点（bootstrapStart、splashHidden、
// startupReady.*、splashGateReleased/splashGateTimeout… firstPaint、longtask）写到
// `<data>/logs/startup-trace.log`。
//
// 每行：`<ISO 时间> +<距进程启动的毫秒>ms [main|renderer] <名字> [详情]`。追加写、队列串行，
// 写前超过上限就轮转（最多 2 MB 当前文件 + 2 个旧文件），写失败静默丢弃——观测不能弄坏或拖慢启动路径。

const fs = require('node:fs');
const path = require('node:path');
const { rotatedName, pruneRotated } = require('./logFile.cjs');

const STARTUP_TRACE_MAX_BYTES = 2 * 1024 * 1024;
const STARTUP_TRACE_KEEP_ROTATED = 2;

const rotatedPathFor = (filePath) => {
    const extension = path.extname(filePath);
    return `${filePath.slice(0, -extension.length)}-${rotatedName(new Date())}${extension}`;
};

const createStartupTrace = ({
    filePath,
    startAt = Date.now(),
    now = Date.now,
    appendFile = fs.promises.appendFile,
    maxBytes = STARTUP_TRACE_MAX_BYTES,
    keepRotated = STARTUP_TRACE_KEEP_ROTATED,
} = {}) => {
    let queue = Promise.resolve();
    if (filePath) {
        try {
            pruneRotated(filePath, keepRotated);
        } catch {
            // 旧文件清理失败不影响启动打点。
        }
    }

    const rotateIfNeeded = () => {
        if (!filePath || !(maxBytes > 0)) return;
        const size = fs.statSync(filePath).size;
        if (size < maxBytes) return;
        fs.renameSync(filePath, rotatedPathFor(filePath));
        pruneRotated(filePath, keepRotated);
    };

    const mark = (source, name, detail = '') => {
        if (!filePath || !name) return;
        const at = now();
        const suffix = detail ? ` ${detail}` : '';
        const line = `${new Date(at).toISOString()} +${at - startAt}ms [${source}] ${name}${suffix}\n`;
        queue = queue
            .then(async () => {
                try {
                    rotateIfNeeded();
                } catch {
                    // 没有旧文件（第一次写）或文件正被占用：继续尝试追加，不能因轮转丢掉这条记录。
                }
                await appendFile(filePath, line, 'utf8');
            })
            .catch(() => undefined);
    };

    return { mark, filePath };
};

module.exports = {
    createStartupTrace,
    STARTUP_TRACE_MAX_BYTES,
    STARTUP_TRACE_KEEP_ROTATED,
};
