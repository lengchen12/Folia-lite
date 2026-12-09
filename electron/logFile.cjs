const fs = require('fs');
const path = require('path');

/**
 * 把主进程的 console 输出同时落到一个文件里，追加写，按大小轮转并保留最近几个文件。
 *
 * 为什么不用简单的重定向：绿色版的日志要跟着 exe 走（`data/logs`），而重启会换进程、换文件句柄；
 * 由应用自己管文件，才能保证「重启之后旧日志还在」。文件超过 maxBytes 时改名成
 * `<name>-<时间戳>.log` 后继续写新文件。
 *
 * 为什么要有保留：轮转出来的旧文件以前一个都不删，实测一台机器上 `data/logs` 攒到 53 MB，
 * 其中三分之二是已经没人会看的旧 `folia-*.log`。文件名里的时间戳是 ISO，字典序就是时间序，
 * 所以不读 stat 也能按「最旧」排序删除。
 *
 * 异常单独一份：`error` 级别同时写进 errorFilePath。正常日志留几个文件、按周算就够，
 * 而一条崩溃/报错的值班周期长得多，两档保留期分开，才不会「为了留错把正常日志一起留半年」。
 */

/** 轮转出来的文件名：`<stem>-<ISO 时间戳><扩展名>`；日志与批次 jsonl 共用这一套命名。 */
const rotatedName = (stamp = new Date()) => stamp.toISOString().replace(/[:.]/g, '-');

const rotatedPathFor = (filePath, stamp) => {
    const extension = path.extname(filePath);
    return `${filePath.slice(0, -extension.length)}-${rotatedName(stamp)}${extension}`;
};

/** 某个文件已经轮转出来的兄弟文件，按名字（即时间）从旧到新。 */
const listRotated = (filePath) => {
    const dir = path.dirname(filePath);
    const extension = path.extname(filePath);
    const stem = path.basename(filePath).slice(0, -extension.length);
    try {
        return fs.readdirSync(dir)
            .filter(name => name.startsWith(`${stem}-`) && name.endsWith(extension))
            .sort();
    } catch {
        return [];
    }
};

/** 只留最近的 keep 个轮转文件；keep 非正数表示不清理。 */
const pruneRotated = (filePath, keep) => {
    if (!(keep > 0)) return;
    const dir = path.dirname(filePath);
    const kept = listRotated(filePath);
    const excess = kept.length - keep;
    for (let index = 0; index < excess; index += 1) {
        try {
            fs.unlinkSync(path.join(dir, kept[index]));
        } catch {
            // 被占用或已经不在：下一个文件继续，不为一个删不掉的日志失败。
        }
    }
};

/** 一个文件的追加器：写前看大小，超了就改名并顺手剪掉更旧的轮转文件。 */
const createRotatingAppender = (filePath, { maxBytes, keepRotated }) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    // 打开时就剪一次：上一次运行留下的旧文件不该等到「下次写满」才被清掉。
    pruneRotated(filePath, keepRotated);

    const rotateIfNeeded = () => {
        try {
            const size = fs.statSync(filePath).size;
            if (size < maxBytes) return;
            fs.renameSync(filePath, rotatedPathFor(filePath));
            pruneRotated(filePath, keepRotated);
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
    };

    return (text) => {
        try {
            rotateIfNeeded();
            fs.appendFileSync(filePath, text, 'utf8');
        } catch {
            // 日志写不进去不能影响播放。
        }
    };
};

const installFileLog = (filePath, {
    maxBytes = 8 * 1024 * 1024,
    mirrored = ['log', 'warn', 'error', 'info'],
    keepRotated = 5,
    errorFilePath = null,
    errorMaxBytes = 2 * 1024 * 1024,
    errorKeepRotated = 30,
} = {}) => {
    if (typeof filePath !== 'string' || filePath === '') throw new TypeError('File log needs a path');

    const append = createRotatingAppender(filePath, { maxBytes, keepRotated });
    const appendError = typeof errorFilePath === 'string' && errorFilePath !== ''
        ? createRotatingAppender(errorFilePath, { maxBytes: errorMaxBytes, keepRotated: errorKeepRotated })
        : null;

    const format = (level, args) => `${new Date().toISOString()} [${level}] ${args.map(arg => {
        if (arg instanceof Error) return arg.stack ?? arg.message;
        if (typeof arg === 'string') return arg;
        try {
            return JSON.stringify(arg);
        } catch {
            return String(arg);
        }
    }).join(' ')}\n`;

    const write = (level, args) => {
        const line = format(level, args);
        append(line);
        if (level === 'error' && appendError) appendError(line);
    };

    for (const level of mirrored) {
        const original = console[level]?.bind(console);
        if (!original) continue;
        console[level] = (...args) => {
            write(level, args);
            original(...args);
        };
    }

    return { filePath, errorFilePath: appendError ? errorFilePath : null };
};

module.exports = { installFileLog, createRotatingAppender, listRotated, pruneRotated, rotatedName };
