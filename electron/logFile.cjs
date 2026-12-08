const fs = require('fs');
const path = require('path');

/**
 * 把主进程的 console 输出同时落到一个文件里，追加写，永不删除。
 *
 * 为什么不用简单的重定向：绿色版的日志要跟着 exe 走（`data/logs`），而重启会换进程、换文件句柄；
 * 由应用自己管文件，才能保证「重启之后旧日志还在」。文件超过 maxBytes 时改名成
 * `<name>-<时间戳>.log` 后继续写新文件——旧的保留，不删。
 */
const installFileLog = (filePath, { maxBytes = 8 * 1024 * 1024, mirrored = ['log', 'warn', 'error', 'info'] } = {}) => {
    if (typeof filePath !== 'string' || filePath === '') throw new TypeError('File log needs a path');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });

    const rotateIfNeeded = () => {
        try {
            const size = fs.statSync(filePath).size;
            if (size < maxBytes) return;
            const stamp = new Date().toISOString().replace(/[:.]/g, '-');
            fs.renameSync(filePath, filePath.replace(/\.log$/, `-${stamp}.log`));
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
    };

    const write = (level, args) => {
        const line = `${new Date().toISOString()} [${level}] ${args.map(arg => {
            if (arg instanceof Error) return arg.stack ?? arg.message;
            if (typeof arg === 'string') return arg;
            try {
                return JSON.stringify(arg);
            } catch {
                return String(arg);
            }
        }).join(' ')}\n`;
        try {
            rotateIfNeeded();
            fs.appendFileSync(filePath, line, 'utf8');
        } catch {
            // 日志写不进去不能影响播放。
        }
    };

    for (const level of mirrored) {
        const original = console[level]?.bind(console);
        if (!original) continue;
        console[level] = (...args) => {
            write(level, args);
            original(...args);
        };
    }

    return { filePath };
};

module.exports = { installFileLog };
