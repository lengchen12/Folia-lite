// electron/portable.cjs
// 绿色版（解压即用）的路径改道：所有用户数据落在 exe 旁边的 data/，不碰 %APPDATA%、不写注册表。
//
// 触发条件（按优先级）：
//   1. FOLIA_PORTABLE_DIR —— 显式覆盖，给开发时试绿色模式用（打包后也认）
//   2. PORTABLE_EXECUTABLE_DIR —— electron-builder 的 portable 目标注入，文件夹被解到临时目录时用
//   3. 打包后的 exe 同级存在 folia-portable.flag 标记文件 —— 绿色目录版的判定依据
// 判定不看「是不是解压版」，只看有没有标记：安装版里放一个标记文件也会进便携模式，这是有意为之——
// 判断依据是用户把数据放在哪，而不是我们怎么打的包。
//
// 必须在 `new Store()`、`app.whenReady()` 之前调用：electron-store 用 app.getPath('userData')
// 解析配置目录，Chromium 也在这之后才建 session 与日志目录。
//
// 打包版一律走绿色模式：数据只落在 exe 旁边的 data/，**没有任何回退到 %APPDATA% 的分支**。
// 只有「exe 旁边写不进去」这一种异常（只读 U 盘、被安全软件锁住），那时 applyPortablePaths 返回
// ok:false，由 main.cjs 弹一个错误框并退出——把问题交给用户，而不是悄悄把他的数据塞进系统盘。

const PORTABLE_MARKER_FILE = 'folia-portable.flag';
const DATA_DIR_NAME = 'data';

/**
  * 静态判定：这次运行是不是绿色模式，根目录在哪。
  * 返回 null 表示按普通安装版走（%APPDATA%）。
  */
function resolvePortableRoot({ isPackaged, exePath, env, fs: fsLike, pathModule }) {
    const path = pathModule || require('path');
    const dirOfExe = path.dirname(exePath);

    const explicit = env && env.FOLIA_PORTABLE_DIR;
    if (explicit && fsLike.existsSync(explicit)) {
        return { root: explicit, source: 'explicit' };
    }

    const builderPortable = env && env.PORTABLE_EXECUTABLE_DIR;
    if (builderPortable && fsLike.existsSync(builderPortable)) {
        return { root: builderPortable, source: 'env' };
    }

    if (!isPackaged) return null;

    // Packaged builds are green disks, full stop: the data folder lives next to the exe. There is no
    // read-only fallback any more — a build whose folder cannot be written to stops at startup with a
    // message instead of quietly moving the user's library into %APPDATA%.
    const marker = path.join(dirOfExe, PORTABLE_MARKER_FILE);
    return { root: dirOfExe, source: fsLike.existsSync(marker) ? 'marker' : 'beside-exe' };
}

/**
  * 真正落地一次写入来判定：创建 data/，在里面写一个探针文件再删掉。
  * 只读目录（Program Files、只读 U 盘、网络盘）会在这里失败，调用方据此弹框退出。
  */
function canWriteDataDir(dataDir, fsLike) {
    try {
        if (typeof fsLike.mkdirSync === 'function') fsLike.mkdirSync(dataDir, { recursive: true });
        const probe = require('path').join(dataDir, '.write-probe');
        fsLike.writeFileSync(probe, '');
        fsLike.unlinkSync(probe);
        return true;
    } catch {
        return false;
    }
}

/**
  * 判定并改道 app 的四个路径（userData / sessionData / logs / crashDumps）。
  * 返回 null 表示这次没进绿色模式。
  */
function applyPortablePaths({ app, exePath, env, fs, pathModule }) {
    const path = pathModule || require('path');
    const resolved = resolvePortableRoot({
        isPackaged: app.isPackaged,
        exePath: exePath || app.getPath('exe'),
        env,
        fs,
        pathModule: path,
    });
    if (!resolved) return null;

    const dataDir = path.join(resolved.root, DATA_DIR_NAME);
    if (!canWriteDataDir(dataDir, fs)) {
        // 这里不 setPath：把「写不进去」原样交给 main.cjs 去弹框，绝不回退到 %APPDATA%。
        return { ok: false, root: resolved.root, dataDir, source: resolved.source, reason: 'unwritable' };
    }

    app.setPath('userData', dataDir);
    app.setPath('sessionData', path.join(dataDir, 'session'));
    app.setPath('logs', path.join(dataDir, 'logs'));
    app.setPath('crashDumps', path.join(dataDir, 'crash-dumps'));

    return { ok: true, root: resolved.root, dataDir, source: resolved.source };
}

/**
 * 开发版数据目录：仓库根下的 data/，与绿色版（<exe>/data）同一形状、同一套子目录。
 *
 * 2026-12-05 之前 dev 用 data/dev，打包版用 <exe>/data：同一个用户的两份数据分居两处，
 * 「把开发版的 data 粘进打包版」永远对不上（release-contract 的 I1）。现在两边都是
 * <数据根>/data，里面再分 session/、logs/、cache/、components/models/。
 *
 * 首次启动时做两次一次性搬家，两次都幂等、都不覆盖已有数据、失败都不删源：
 *   1. %APPDATA%/Folia-dev  →  data/（更早的 dev 布局，占系统盘）
 *   2. data/dev             →  data/（上一版 dev 布局，多套了一层 dev/）
 */
const DEV_DATA_DIR_NAME = 'dev';
const LEGACY_DEV_APP_DATA_DIR_NAME = 'Folia-dev';

/** 递归复制目录（跨盘时 rename 会失败，那时走这里再删源）。 */
const copyDirectory = (from, to, fsLike, path) => {
    fsLike.mkdirSync(to, { recursive: true });
    for (const entry of fsLike.readdirSync(from, { withFileTypes: true })) {
        const source = path.join(from, entry.name);
        const target = path.join(to, entry.name);
        if (entry.isDirectory()) copyDirectory(source, target, fsLike, path);
        else fsLike.copyFileSync(source, target);
    }
};

/**
 * 把 from 目录的内容并进 into：目标里已有同名项就跳过（先到先得，绝不覆盖）。
 * 只在 from 被清空时才删它；删不掉就留着，不影响使用。
 * @returns {number} 实际搬过去的条目数
 */
const mergeDirectoryInto = ({ from, into, fsLike, path }) => {
    if (!fsLike.existsSync(from)) return 0;
    // into 里已经有 config.json = 已经有一套新数据，旧目录只当残留，不碰。
    if (fsLike.existsSync(path.join(into, 'config.json'))) return 0;
    fsLike.mkdirSync(into, { recursive: true });
    let moved = 0;
    for (const entry of fsLike.readdirSync(from, { withFileTypes: true })) {
        const source = path.join(from, entry.name);
        const target = path.join(into, entry.name);
        if (fsLike.existsSync(target)) continue;
        try {
            fsLike.renameSync(source, target);
        } catch {
            if (entry.isDirectory()) copyDirectory(source, target, fsLike, path);
            else fsLike.copyFileSync(source, target);
            fsLike.rmSync(source, { recursive: true, force: true });
        }
        moved += 1;
    }
    try {
        if (fsLike.readdirSync(from).length === 0) fsLike.rmSync(from, { recursive: true, force: true });
    } catch (error) {
        console.warn('[Dev] could not remove the emptied legacy folder:', error);
    }
    return moved;
};

/**
 * 开发运行时把用户数据目录挪进仓库（<repo>/data），不再写系统盘的 %APPDATA%。
 * @param {{ app: { isPackaged: boolean, getAppPath: () => string, getPath: (name: string) => string, setPath: (name: string, value: string) => void }, pathModule?: any, fs?: any }} options
 * @returns {{ userData: string, migratedFrom: string | null, liftedFrom: string | null } | null}
 */
function applyDevDataPaths({ app, pathModule, fs: fsInput }) {
    if (app.isPackaged) return null;
    const path = pathModule || require('path');
    const fsLike = fsInput || require('fs');
    const dataRoot = path.join(app.getAppPath(), DATA_DIR_NAME);

    try {
        fsLike.mkdirSync(dataRoot, { recursive: true });
    } catch (error) {
        // 仓库不可写（只读介质、被安全软件锁住）：继续用旧路径，别把启动弄挂。
        console.warn('[Dev] could not create the data folder:', error);
        return null;
    }

    const legacyAppData = path.join(app.getPath('appData'), LEGACY_DEV_APP_DATA_DIR_NAME);
    const migratedFrom = mergeDirectoryInto({ from: legacyAppData, into: dataRoot, fsLike, path }) > 0
        ? legacyAppData
        : null;
    const legacyDev = path.join(dataRoot, DEV_DATA_DIR_NAME);
    const liftedFrom = mergeDirectoryInto({ from: legacyDev, into: dataRoot, fsLike, path }) > 0
        ? legacyDev
        : null;

    app.setPath('userData', dataRoot);
    app.setPath('sessionData', path.join(dataRoot, 'session'));
    app.setPath('logs', path.join(dataRoot, 'logs'));
    app.setPath('crashDumps', path.join(dataRoot, 'crash-dumps'));
    return { userData: dataRoot, migratedFrom, liftedFrom };
}

module.exports = {
    PORTABLE_MARKER_FILE,
    DATA_DIR_NAME,
    DEV_DATA_DIR_NAME,
    LEGACY_DEV_APP_DATA_DIR_NAME,
    resolvePortableRoot,
    applyPortablePaths,
    applyDevDataPaths,
};
