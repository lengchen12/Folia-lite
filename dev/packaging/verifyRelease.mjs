#!/usr/bin/env node
/**
 * 发布前的自动验收（契约 T6，docs/plans/release-contract.md）。
 *
 *   node dev/packaging/verifyRelease.mjs             # 验最新的 release/*.7z 或 *.zip
 *   node dev/packaging/verifyRelease.mjs <包>        # 验指定的 .7z / .zip
 *   node dev/packaging/verifyRelease.mjs <包> --smoke D:\tmp\folia-smoke
 *                                                   # 解压并跑冒烟（打印 origin / dataRoot / songs）
 *
 * 验的是「覆盖升级不会碰数据」这条承诺的三件事：
 *   1. 包根就是应用根（没有 folia-v0.1.0/ 这种外套层）；
 *   2. data/ 只带说明文件，没有 session/ 缓存/配置/用量台账；
 *   3. 解压出来的 exe 能在本机起窗，origin 是 http://localhost:3000（契约 I2）。
 *
 * 2026-12-14 起默认产物是 .7z（不再默认出 150+ MB 的 zip）；两种格式都能验，
 * 7z 用 electron-winstaller 自带的 7z.exe 解包，不要求机器上装 7-Zip。
 */

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
// `--smoke` 后面跟的才是目录；紧跟着的另一个开关（`--smoke --keep-smoke`）不能被当成路径，
// 否则会在仓库根建出一个叫 `--keep-smoke` 的目录，GitHub Desktop 里就多出几百个「未跟踪文件」。
let smokeDir = null;
const positional = [];
for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--smoke') {
        const next = args[index + 1];
        if (next !== undefined && !next.startsWith('--')) {
            smokeDir = next;
            index += 1;
        }
        continue;
    }
    if (arg.startsWith('--')) continue;
    positional.push(arg);
}
const archiveArg = positional[0];

const problems = [];
const note = message => console.log(`[verify] ${message}`);
const problem = message => {
    problems.push(message);
    console.error(`[verify] ✗ ${message}`);
};

/** 最新的包：先找 .7z（默认产物），没有再找 .zip。 */
function newestArchive() {
    const releaseDir = path.join(REPO, 'release');
    if (!fs.existsSync(releaseDir)) return null;
    const archives = fs.readdirSync(releaseDir)
        .filter(name => /\.(7z|zip)$/iu.test(name))
        .map(name => path.join(releaseDir, name))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    const seven = archives.find(name => name.toLowerCase().endsWith('.7z'));
    return seven || archives[0] || null;
}

const archivePath = archiveArg ? path.resolve(archiveArg) : newestArchive();
if (!archivePath || !fs.existsSync(archivePath)) {
    console.error('[verify] 找不到发布包；先跑 node dev/packaging/buildPortable.mjs');
    process.exit(2);
}
note(`包: ${archivePath}`);

const isSevenZip = archivePath.toLowerCase().endsWith('.7z');
const sevenZipBinary = process.env.SEVEN_ZIP || path.join(REPO, 'node_modules', 'electron-winstaller', 'vendor', '7z.exe');
const workDir = path.join(REPO, '.tmp', `verify-${path.basename(archivePath, path.extname(archivePath))}`);

function extractSevenZip(archive, destination) {
    fs.rmSync(destination, { recursive: true, force: true });
    fs.mkdirSync(destination, { recursive: true });
    const result = spawnSync(sevenZipBinary, ['x', `-o${destination}`, '-y', archive], {
        encoding: 'utf8',
    });
    if (result.error || result.status !== 0) {
        console.error(result.stdout ?? '');
        console.error(result.stderr ?? '');
        problem(`7z 解包失败（${sevenZipBinary}）`);
        return false;
    }
    return true;
}

/** 包里的条目名，按 posix 相对路径给出（zip 直接读，7z 解到临时目录再走一遍）。 */
let names = [];
if (isSevenZip) {
    if (extractSevenZip(archivePath, workDir)) {
        const walk = (dir, prefix = '') => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
                names.push(rel);
                if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
            }
        };
        walk(workDir);
    }
} else {
    const files = unzipSync(fs.readFileSync(archivePath));
    names = Object.keys(files);
    fs.rmSync(workDir, { recursive: true, force: true });
    for (const [name, content] of Object.entries(files)) {
        const target = path.join(workDir, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
    }
}

// 1. 只有一份清单：包根就是应用根
const exeNames = names.filter(name => name.toLowerCase().endsWith('.exe'));
const exeName = exeNames.find(name => !name.includes('/'));
if (!exeName) problem('包根没有 exe（可能套了一层 folia-v0.1.0/ 目录）');
if (!names.includes('resources/app.asar')) problem('缺 resources/app.asar');

// 2. data/ 只许两个占位说明
const dataEntries = names.filter(name => name === 'data' || name.startsWith('data/'));
const allowedData = new Set([
    'data/README.txt',
    'data/components/models/README.txt',
]);
for (const entry of dataEntries) {
    if (entry === 'data' || entry === 'data/components' || entry === 'data/components/models') continue;
    if (!allowedData.has(entry)) problem(`包里的 data/ 带了不该带的东西：${entry}`);
}
if (!dataEntries.includes('data/README.txt')) problem('包里没有 data/README.txt（占位目录没打进去）');
if (!dataEntries.includes('data/components/models/README.txt')) problem('包里没有 data/components/models/README.txt');

// 3. 覆盖升级风险文件；根目录不再随包 README 说明（2026-12-21 起）
for (const forbidden of ['data/config.json', 'data/session', 'data/ai-usage.jsonl', 'data/cache', 'data/logs', 'logs', 'README.txt', 'README-upgrade.txt']) {
    if (names.includes(forbidden) || names.some(name => name.startsWith(`${forbidden}/`))) {
        problem(`包里打包了真实数据：${forbidden}`);
    }
}

// 3b. 权重不进包：契约要求模型与权重一律落在 <数据根>/components/models，由用户在组件页按需下载
//     （M3-22 起 beat_this 与 htdemucs 都不随包）。2026-12-09 起也没有 resources/models 这一层兼容目录：
//     本 fork 还没有用户，不需要迁就老安装包；包里只留 data/components/models/README.txt 占位。
const bundledModelEntries = names.filter(name => name.startsWith('resources/models/'));
if (bundledModelEntries.length > 0) {
    problem(`安装包带了 resources/models/ 下的文件：${bundledModelEntries.slice(0, 3).join(', ')}（权重应只放 data/components/models）`);
}

// 3c. Chromium 的 19.4 MB 许可汇编不随包（2026-12-09 起改为链接，链接写在 docs/packaging.md）。
if (names.includes('LICENSES.chromium.html')) {
    problem('包里不应再带 LICENSES.chromium.html（已改为链接，见 docs/packaging.md）');
}

// 4. 可选：真的跑一次（工作目录里已经是解出来的包）
async function smoke() {
    const extractTo = path.resolve(smokeDir || workDir);
    if (smokeDir) {
        if (isSevenZip) {
            if (!extractSevenZip(archivePath, extractTo)) return;
        } else {
            fs.rmSync(extractTo, { recursive: true, force: true });
            for (const name of names) {
                const source = path.join(workDir, name);
                const target = path.join(extractTo, name);
                if (fs.statSync(source).isDirectory()) {
                    fs.mkdirSync(target, { recursive: true });
                } else {
                    fs.mkdirSync(path.dirname(target), { recursive: true });
                    fs.copyFileSync(source, target);
                }
            }
        }
    }
    const exe = path.join(extractTo, exeName);
    note(`smoke: ${exe}`);
    const result = await new Promise((resolve) => {
        // IDE/托管运行时（例如 DSH）会给整棵进程树设 ELECTRON_RUN_AS_NODE=1；
        // 带着它启动，Electron 会退化成 node，main.cjs 一 require('electron') 就崩，也不会有 [smoke] 行。
        const smokeEnv = { ...process.env, FOLIA_SMOKE: '1' };
        delete smokeEnv.ELECTRON_RUN_AS_NODE;
        const child = spawn(exe, [], {
            cwd: extractTo,
            env: smokeEnv,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
        });
        let out = '';
        let err = '';
        child.stdout.on('data', chunk => { out += chunk.toString(); });
        child.stderr.on('data', chunk => { err += chunk.toString(); });
        const timer = setTimeout(() => child.kill(), 90_000);
        child.on('exit', code => { clearTimeout(timer); resolve({ code, out, err }); });
    });
    const line = result.out.split(/\r?\n/).find(text => text.startsWith('[smoke]'));
    if (result.code !== 0) problem(`冒烟退出码 ${result.code}：${(result.err || result.out).slice(0, 800)}`);
    if (!line) problem('冒烟没有打印 [smoke] 行');
    else {
        note(line);
        if (!line.includes('origin=http://localhost:3000')) problem(`冒烟 origin 不是 http://localhost:3000：${line}`);
        // 空数据根里曲库表还没建，songs=-1 是正常；能证明「存储可写」的是 storage 那一段。
        if (!line.includes('storage=ok')) {
            problem(`冒烟没能在这个 origin 上写存储：${line}（数据根可能没接对）`);
        }
        if (!line.includes('dataRoot=')) {
            problem(`冒烟没有报告数据根：${line}`);
        }
        // PWA 在桌面构建里关掉了，覆盖升级前还清过一次 storage；这里必须是 0。
        const sw = / sw=(\d+)/u.exec(line)?.[1];
        if (sw === undefined) problem(`冒烟没有报告 service worker 数量：${line}`);
        else if (Number(sw) !== 0) problem(`打包版还注册着 ${sw} 个 service worker：${line}`);
    }
    const resources = path.join(extractTo, 'resources', 'app.asar');
    if (fs.existsSync(resources)) note(`app.asar ${(fs.statSync(resources).size / (1024 * 1024)).toFixed(1)} MB`);
}

const sums = `${archivePath}.sha256`;
if (fs.existsSync(sums)) {
    const expected = fs.readFileSync(sums, 'utf8').trim().split(/\s+/u)[0];
    const actual = crypto.createHash('sha256').update(fs.readFileSync(archivePath)).digest('hex');
    if (expected !== actual) problem(`sha256 不符：文件 ${actual}，清单 ${expected}`);
    else note('sha256 与清单一致');
} else {
    note('没有 .sha256 清单，跳过校验');
}

(async () => {
    if (smokeDir || args.includes('--smoke')) {
        // 默认从工作目录直接跑（已经解好），不再复制一份；--smoke <目录> 才解到指定目录。
        await smoke();
    }
    // 留一份解出来的应用在仓库里会让下一次 `npm run pack:portable` 的 vite 构建卡住（插件会去扫它）。
    // 默认删掉；调试时加 --keep-smoke 留着（只对工作目录有效）。
    if (!args.includes('--keep-smoke') && (!smokeDir || path.resolve(smokeDir) === workDir)) {
        try {
            fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        } catch (error) {
            // Windows 偶尔还攥着刚退出的进程的句柄；下次打包前 buildPortable 会再清一次。
            note(`解压目录暂时删不掉（${error.code}），下次打包前会自动清：${workDir}`);
        }
    }
    if (problems.length > 0) {
        console.error(`\n[verify] ${problems.length} 个问题`);
        process.exit(1);
    }
    console.log('\n[verify] 通过：包结构、data 占位、覆盖升级面都符合契约');
})();
