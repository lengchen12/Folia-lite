'use strict';

const fs = require('fs');
const path = require('path');

// electron/components/sherpaShell.cjs
// sherpa 运行时组件分成两半：JS 壳（sherpa-onnx-node，~50 KB，跟着应用打包）和平台原生包
// （sherpa-onnx-win-x64，~23 MB，用户在组件页下载或自备）。两者必须同版本配对；这个模块负责
// 「把壳复制到原生包旁边」与「读版本」，安装后的放置与分析进程的加载器共用。

const SHELL_PACKAGE = 'sherpa-onnx-node';
const PLATFORM_PACKAGE = 'sherpa-onnx-win-x64';
const RUNTIME_DIR_ENV = 'FOLIA_SHERPA_RUNTIME_DIR';
const SHELL_DIR_ENV = 'FOLIA_SHERPA_SHELL_DIR';

const readPackageVersion = dir => {
    try {
        return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version ?? null;
    } catch {
        return null;
    }
};

const copyTreeSync = (source, target) => {
    fs.mkdirSync(target, { recursive: true });
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
        const from = path.join(source, entry.name);
        const to = path.join(target, entry.name);
        if (entry.isDirectory()) copyTreeSync(from, to);
        else if (entry.isFile()) fs.writeFileSync(to, fs.readFileSync(from));
    }
};

/**
 * The loader expects the shell at <runtimeDir>/sherpa-onnx-node beside <runtimeDir>/sherpa-onnx-win-x64.
 * The shell always comes from the copy that shipped with this app (an upgrade replaces it), never from
 * the platform package; the platform package's version is matched against the shell's before loading.
 */
const ensureSherpaShell = ({ runtimeDir, shellSourceDir }) => {
    if (!runtimeDir || !shellSourceDir) return null;
    const sourceVersion = readPackageVersion(shellSourceDir);
    if (!sourceVersion) return null;
    const target = path.join(runtimeDir, SHELL_PACKAGE);
    if (readPackageVersion(target) === sourceVersion) return target;
    fs.rmSync(target, { recursive: true, force: true });
    copyTreeSync(shellSourceDir, target);
    return target;
};

module.exports = {
    SHELL_PACKAGE,
    PLATFORM_PACKAGE,
    RUNTIME_DIR_ENV,
    SHELL_DIR_ENV,
    readPackageVersion,
    ensureSherpaShell,
};
