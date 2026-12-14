#!/usr/bin/env node
/**
 * 打一份可发布的 Windows 便携包（契约 I4 / D5，docs/plans/release-contract.md）。
 *
 *   node dev/packaging/buildPortable.mjs                  # 构建 + 组包（默认只出 .7z）
 *   node dev/packaging/buildPortable.mjs --skip-build     # 复用 release/win-unpacked
 *   node dev/packaging/buildPortable.mjs --zip            # 另出一份 .zip（默认不再出，见下）
 *   node dev/packaging/buildPortable.mjs --out D:\dist    # 换个输出目录
 *
 * 产物：
 *   release/folia-v<版本>-win-x64.7z       默认产物：解压即用，7z 根就是应用根
 *   release/folia-v<版本>-win-x64.7z.sha256
 *   release/folia-v<版本>-win-x64.zip      （仅在 --zip 时）同树 deflate 版，仅供需要 zip 的场合
 *   release/folia-v<版本>-win-x64.zip.sha256
 *
 * 2026-12-14 起默认只出 .7z：LZMA2 比 deflate 小约 37%，Windows 11 资源管理器可直接解压，
 * 150+ MB 的 zip 不再有理由每次发布都产出一份。需要 zip 的场合显式加 --zip。
 *
 * 为什么要自己做包结构，而不让 electron-builder 打 portable：
 *   electron-builder 的 zip/portable 目标会把 dist 包进一个以应用名命名的子目录，而且
 *   不会给我们机会在包里放 `data/` 占位。用户直接把它解到应用根上就会多套一层
 *   （release-contract 的 R5）。这里显式规定包内部结构，并保证 `data/` 只带占位文件。
 */

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const has = name => args.includes(name);
const valueOf = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const skipBuild = has('--skip-build');
const skipRenderer = has('--skip-renderer');
/** 默认只出 .7z；zip 只在显式 --zip 时产出（2026-12-14 人的决定）。 */
const wantZip = has('--zip');
const wantSevenZip = !has('--no-7z');
const outDir = path.resolve(REPO, valueOf('--out', 'release'));
const unpacked = path.join(REPO, 'release', 'win-unpacked');
const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
const zipName = `folia-v${pkg.version}-win-x64.zip`;

// Chromium 的 19.4 MB 许可文本不随包：维护者 2026-12-09 决定按常见开源项目的做法改成链接。
// 分发时仍保留 Electron 自己的 MIT 许可（resources/ 旁的 LICENSE.electron 不动）。
const CHROMIUM_LICENSES_FILE = 'LICENSES.chromium.html';
const CHROMIUM_LICENSES_URL = 'https://chromium.googlesource.com/chromium/src/+/main/LICENSE';
const ELECTRON_LICENSE_URL = 'https://github.com/electron/electron/blob/main/LICENSE';

const DATA_README = [
    '这个文件夹是 Folia 的「数据根」：曲库索引、评级、歌词草稿、设置、缓存都写在这里。',
    '',
    '升级时整包覆盖应用目录不会碰它——但请你仍然先复制一份备份。',
    '想彻底重来：关掉 Folia，把这个文件夹改名或删掉，下次启动会得到一份新的空数据。',
    '',
    'This folder is Folia\'s data root: library index, ratings, lyric drafts, settings and caches.',
    'Overwriting the application folder on upgrade does not touch it, but keep a backup anyway.',
    '',
].join('\n');

const MODELS_README = [
    '外接权重/模型放这里（声音分离、ASR、拍点检测等）。',
    '组件页下载的模型也会落到这个目录，校验通过才会被使用。',
    '',
    'Put optional weights/models here (stem separation, ASR, beat detection).',
    'Models downloaded from the Components page land here too, after their manifest checks pass.',
    '',
].join('\n');

const UPGRADE_README = [
    '升级说明 / Upgrading',
    '====================',
    '',
    '1. 先退出 Folia（托盘图标 → 退出，或用任务管理器确认没有 Folia.exe）。',
    '2. 把你现有的应用目录整体复制一份做备份（或至少备份 data 文件夹）。',
    '3. 清空原目录里除 data/ 以外的所有文件和文件夹。data/ 里是你的曲库、设置与缓存，',
    '   不能删；它决定升级后曲库、评分和听歌记录都还在。',
    '4. 把新包（zip 或 7z）直接解压进这个目录：包根就是应用根，里面没有再套一层。',
    '   也可以不清空、直接把新包覆盖到旧目录上——能启动，但旧版本残留的文件会留下。',
    '5. 启动。第一次启动会自动迁移数据版本，失败会弹框告诉你停在哪一步，',
    '   不会删你的文件。',
    '',
    '这个包里没有 data 文件夹里的真实数据，只有两个说明文件；',
    '你原来的 data 会原样保留。',
    '',
    `包里不再带 ${CHROMIUM_LICENSES_FILE}（19 MB 的 Chromium 与第三方许可汇编）。`,
    'Chromium 的许可见：',
    `  ${CHROMIUM_LICENSES_URL}`,
    'Electron（MIT）的许可见：',
    `  ${ELECTRON_LICENSE_URL}`,
    '',
    '1. Quit Folia first (tray icon -> Quit, or confirm in Task Manager that Folia.exe is gone).',
    '2. Back up the current application folder (at minimum, the data folder).',
    '3. Delete everything in the old application folder except data/. data/ holds your library,',
    '   settings and caches; it must survive the upgrade.',
    '4. Extract the new package (zip or 7z) straight into that folder: the archive root is the',
    '   application root, there is no extra nesting. Overlaying it on the old folder also works,',
    '   but files from the previous version stay behind.',
    '5. Start Folia. The first start migrates the data version; a failure stops with a dialog and',
    '   never deletes your files.',
    '',
    'The package carries no real data, only the two readmes under data/.',
    '',
    `The bundle no longer ships ${CHROMIUM_LICENSES_FILE}; Chromium's licenses live at`,
    `  ${CHROMIUM_LICENSES_URL}`,
    'and Electron\'s MIT license at',
    `  ${ELECTRON_LICENSE_URL}`,
    '',
].join('\n');

function fail(message) {
    console.error(`[pack] ${message}`);
    process.exit(1);
}

function assertUnpacked() {
    if (!fs.existsSync(unpacked)) fail(`找不到 ${unpacked}，先跑一次 npm run build:electron:dir`);
    const entries = fs.readdirSync(unpacked);
    const exe = entries.find(name => name.toLowerCase().endsWith('.exe'));
    if (!exe) fail(`${unpacked} 里没有 exe`);
    if (!fs.existsSync(path.join(unpacked, 'resources', 'app.asar'))) {
        fail(`${unpacked} 里没有 resources/app.asar（asar 没打出来？）`);
    }
    return exe;
}

/**
 * Drop Chromium's generated license bundle (19.4 MB). The upgrade readme carries the URLs instead;
 * `verifyRelease` fails if a future build smuggles it back in.
 */
function stripBundledLicenses() {
    const target = path.join(unpacked, CHROMIUM_LICENSES_FILE);
    if (!fs.existsSync(target)) return;
    const bytes = fs.statSync(target).size;
    fs.rmSync(target);
    console.log(`[pack] stripped ${CHROMIUM_LICENSES_FILE} (${(bytes / 1024 / 1024).toFixed(1)} MB)`);
}

/**
 * The unpacked folder is reused between builds: electron-builder overwrites its own output but
 * leaves behind whatever the app wrote there when it was started from this folder. The zip is a
 * copy of this tree, so a stale root-level `logs/` (crash logs from a smoke run) would ship to
 * every user. Remove the app-owned runtime folders before collecting; `data/` is rebuilt from the
 * placeholders right after.
 */
function cleanRuntimeFolders() {
    for (const relative of ['logs', 'data']) {
        fs.rmSync(path.join(unpacked, relative), { recursive: true, force: true });
    }
}

function writePlaceholders() {
    const files = [
        ['data/README.txt', DATA_README],
        ['data/components/models/README.txt', MODELS_README],
        ['README-upgrade.txt', UPGRADE_README],
    ];
    for (const [relative, content] of files) {
        const target = path.join(unpacked, relative);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content, 'utf8');
    }
}

function collectFiles(root, relative = '') {
    /** @type {Record<string, Uint8Array>} */
    const files = {};
    for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
        const next = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            Object.assign(files, collectFiles(root, next));
        } else if (entry.isFile()) {
            files[next] = fs.readFileSync(path.join(root, next));
        }
    }
    return files;
}

/**
 * 直接用 node 跑构建步骤，不依赖 npm 在 PATH 上。
 *   DSH 之类的托管运行时只带 node.exe，没有 npm.cmd；npm run X 会 "'npm' 不是内部或外部命令"。
 * 步骤与 package.json 的 build:electron:dir 对得上：模型不随包（不需要 models 步骤）、
 * 壁纸 helper 已经在仓库里就复用、vite 构建、electron-builder 组目录。
 */
function mergeEnv(overrides) {
    const merged = { ...process.env };
    for (const [key, value] of Object.entries(overrides ?? {})) {
        for (const existing of Object.keys(merged)) {
            if (existing.toUpperCase() === key.toUpperCase()) delete merged[existing];
        }
        merged[key] = value;
    }
    return merged;
}

function runNodeStep(label, args, env) {
    console.log(`[pack] ${label}`);
    const result = spawnSync(process.execPath, args, {
        cwd: REPO,
        stdio: 'inherit',
        env: mergeEnv(env),
    });
    if (result.error) fail(`${label} 起不来：${result.error.message}`);
    if (result.status !== 0) fail(`${label} 失败（退出码 ${result.status}）`);
}

/**
 * electron-builder 收集生产依赖时要调 npm（npm list / npm config list）。有些托管运行时只带
 * node.exe，没有 npm.cmd，于是 builder 拿到空输出直接报 "No JSON content found in output"。
 * 这里造一个最小垫片：npm list 交回 {}，builder 就会退到它自己的 node_modules 目录遍历器
 * （只读 package.json 的 dependencies/optionalDependencies），打包结果一致。
 * 机器上本来有 npm 时不会走到这里。
 */
function hasNpm() {
    // 不用 shell 探 'npm --version'：Windows 上 spawn + shell 会打 DEP0190。
    const probe = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['npm'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
    });
    return probe.status === 0 && (probe.stdout ?? '').trim().length > 0;
}

function ensureNpmShim() {
    if (hasNpm()) return process.env.PATH;

    const dir = path.join(REPO, '.tmp', 'npm-shim');
    fs.mkdirSync(dir, { recursive: true });
    const script = [
        `const args = process.argv.slice(2);`,
        `if (args[0] === 'config') { process.stdout.write(''); process.exit(0); }`,
        `if (args[0] === 'list') { process.stdout.write('{}'); process.exit(0); }`,
        `process.stdout.write('');`,
        '',
    ].join('\n');
    fs.writeFileSync(path.join(dir, 'npm.js'), script);
    fs.writeFileSync(
        path.join(dir, 'npm.cmd'),
        `@echo off\r\n"${process.execPath}" "${path.join(dir, 'npm.js')}" %*\r\n`,
    );
    console.log('[pack] no npm on PATH; using the dependency shim at .tmp/npm-shim');
    return `${dir}${path.delimiter}${process.env.PATH ?? ''}`;
}

function buildUnpacked() {
    const helper = path.join(REPO, 'build', 'folia-wallpaper-helper.exe');
    if (!fs.existsSync(helper)) {
        runNodeStep('building the wallpaper helper', [path.join(REPO, 'packaging', 'windows', 'build-wallpaper-helper.mjs')]);
    }
    if (!skipRenderer) {
        runNodeStep('building the renderer', [path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], {
            ELECTRON: 'true',
            ELECTRON_DEV: 'false',
        });
    }
    const builderPath = ensureNpmShim();
    runNodeStep(
        'assembling release/win-unpacked',
        [
            path.join(REPO, 'node_modules', 'electron-builder', 'cli.js'),
            '--config',
            'packaging/portable/electron-builder.json',
            '--win',
            '--x64',
        ],
        { PATH: builderPath },
    );
}

function main() {
    // 仓库里留一份解出来的应用副本（`.tmp/release-smoke`、手工拷的 release/copy-test）会让
    // vite 构建从 7 秒掉进十几分钟都出不来——构建插件会去扫它们。每次打包前先清掉。
    for (const stale of ['.tmp/release-smoke', '.tmp/smoke-in', 'release/copy-test']) {
        fs.rmSync(path.join(REPO, stale), { recursive: true, force: true });
    }
    if (!skipBuild) {
        buildUnpacked();
    }
    const exe = assertUnpacked();
    stripBundledLicenses();
    cleanRuntimeFolders();
    writePlaceholders();

    fs.mkdirSync(outDir, { recursive: true });

    if (wantSevenZip) {
        writeSevenZip();
    }
    if (wantZip) {
        writeZip(exe);
    }
    console.log('[pack] 下一步：node dev/packaging/verifyRelease.mjs');
}

/**
 * .7z（LZMA2）：默认产物。用 electron-winstaller 自带的 7z.exe，不要求机器上装 7-Zip；
 * 需要别的实现时用 SEVEN_ZIP 指路径。
 */
function writeSevenZip() {
    const sevenZipPath = path.join(outDir, `folia-v${pkg.version}-win-x64.7z`);
    fs.rmSync(sevenZipPath, { force: true });
    const sevenZipBinary = process.env.SEVEN_ZIP || path.join(REPO, 'node_modules', 'electron-winstaller', 'vendor', '7z.exe');
    const result = spawnSync(sevenZipBinary, ['a', '-t7z', '-mx=9', '-mmt=on', sevenZipPath, '.'], {
        cwd: unpacked,
        encoding: 'utf8',
    });
    if (result.error || result.status !== 0) {
        console.error(result.stdout ?? '');
        console.error(result.stderr ?? '');
        fail(`7z 失败（${sevenZipBinary}）：用 SEVEN_ZIP 指定 7z 可执行文件`);
    }
    const packed = fs.readFileSync(sevenZipPath);
    const digest = crypto.createHash('sha256').update(packed).digest('hex');
    fs.writeFileSync(`${sevenZipPath}.sha256`, `${digest}  ${path.basename(sevenZipPath)}\n`, 'utf8');
    console.log(`[pack] ${sevenZipPath}  (${(packed.length / 1024 / 1024).toFixed(1)} MB)`);
}

/** 可选 .zip：同树 deflate。仅在 --zip 时产出。 */
function writeZip(exe) {
    const files = collectFiles(unpacked);
    const zipped = zipSync(files, { level: 6 });
    const zipPath = path.join(outDir, zipName);
    fs.writeFileSync(zipPath, zipped);
    const digest = crypto.createHash('sha256').update(zipped).digest('hex');
    const sumsPath = `${zipPath}.sha256`;
    fs.writeFileSync(sumsPath, `${digest}  ${zipName}\n`, 'utf8');
    const megabytes = (zipped.length / (1024 * 1024)).toFixed(1);
    console.log(`[pack] ${zipPath}  (${megabytes} MB, exe: ${exe})`);
    console.log(`[pack] ${sumsPath}`);
}

main();
