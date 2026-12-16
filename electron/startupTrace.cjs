// electron/startupTrace.cjs
//
// D1：启动时间线落盘。主进程自己的点（moduleLoaded、whenReady、windowCreated、windowReadyToShow、
// windowShow、didFinishLoad）和渲染层经 `startup-trace` 发来的点（bootstrapStart、splashHidden、
// startupReady.*、splashGateReleased/splashGateTimeout… firstPaint、longtask）写到
// `<data>/logs/startup-trace.log`。
//
// 每行：`<ISO 时间> +<距进程启动的毫秒>ms [main|renderer] <名字> [详情]`。追加写、队列串行，
// 写失败静默丢弃——观测不能弄坏或拖慢启动路径。

const fs = require('node:fs');

const createStartupTrace = ({
    filePath,
    startAt = Date.now(),
    now = Date.now,
    appendFile = fs.promises.appendFile,
} = {}) => {
    let queue = Promise.resolve();

    const mark = (source, name, detail = '') => {
        if (!filePath || !name) return;
        const at = now();
        const suffix = detail ? ` ${detail}` : '';
        const line = `${new Date(at).toISOString()} +${at - startAt}ms [${source}] ${name}${suffix}\n`;
        queue = queue
            .then(() => appendFile(filePath, line, 'utf8'))
            .catch(() => undefined);
    };

    return { mark, filePath };
};

module.exports = { createStartupTrace };
