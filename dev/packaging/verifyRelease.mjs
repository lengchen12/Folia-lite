#!/usr/bin/env node
/**
 * 发布前的自动验收（契约 T6，docs/plans/release-contract.md）。
 *
 *   node dev/packaging/verifyRelease.mjs             # 验最新的 release/*.zip
 *   node dev/packaging/verifyRelease.mjs <zip>       # 验指定 zip
 *   node dev/packaging/verifyRelease.mjs <zip> --smoke D:\tmp\folia-smoke
 *                                                   # 解压并跑冒烟（打印 origin / dataRoot / songs）
 *
 * 验的是「覆盖升级不会碰数据」这条承诺的三件事：
 *   1. zip 根就是应用根（没有 folia-v0.1.0/ 这种外套层）；
 *   2. data/ 只带说明文件，没有 session/ 缓存/配置/用量台账；
 *   3. 解压出来的 exe 能在本机起窗，origin 是 http://localhost:3000（契约 I2）。
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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
const zipArg = positional[0];

const problems = [];
const note = message => console.log(`[verify] ${message}`);
const problem = message => {
    problems.push(message);
    console.error(`[verify] ✗ ${message}`);
};

function newestZip() {
    const releaseDir = path.join(REPO, 'release');
    if (!fs.existsSync(releaseDir)) return null;
    const zips = fs.readdirSync(releaseDir)
        .filter(name => name.toLowerCase().endsWith('.zip'))
        .map(name => path.join(releaseDir, name))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    return zips[0] || null;
}

const zipPath = zipArg ? path.resolve(zipArg) : newestZip();
if (!zipPath || !fs.existsSync(zipPath)) {
    console.error('[verify] 找不到 zip；先跑 node dev/packaging/buildPortable.mjs');
    process.exit(2);
}
note(`zip: ${zipPath}`);

const bytes = fs.readFileSync(zipPath);
const files = unzipSync(bytes);
const names = Object.keys(files);

// 1. 只有一份清单：zip 根就是应用根
const exeNames = names.filter(name => name.toLowerCase().endsWith('.exe'));
const exeName = exeNames.find(name => !name.includes('/'));
if (!exeName) problem('zip 根没有 exe（可能套了一层 folia-v0.1.0/ 目录）');
if (!names.includes('resources/app.asar')) problem('缺 resources/app.asar');

// 2. data/ 只许两个占位说明
const dataEntries = names.filter(name => name === 'data' || name.startsWith('data/'));
const allowedData = new Set([
    'data/README.txt',
    'data/components/models/README.txt',
]);
for (const entry of dataEntries) {
    if (entry === 'data' || entry === 'data/components' || entry === 'data/components/models') continue;
    if (!allowedData.has(entry)) problem(`zip 里的 data/ 带了不该带的东西：${entry}`);
}
if (!dataEntries.includes('data/README.txt')) problem('zip 里没有 data/README.txt（占位目录没打进去）');
if (!dataEntries.includes('data/components/models/README.txt')) problem('zip 里没有 data/components/models/README.txt');

// 3. 覆盖升级风险文件
for (const forbidden of ['data/config.json', 'data/session', 'data/ai-usage.jsonl', 'data/cache', 'data/logs', 'logs']) {
    if (names.includes(forbidden) || names.some(name => name.startsWith(`${forbidden}/`))) {
        problem(`zip 里打包了真实数据：${forbidden}`);
    }
}

// 3b. 权重不进包：契约要求模型与权重一律落在 <数据根>/components/models，由用户在组件页按需下载
//     （M3-22 起 beat_this 与 htdemucs 都不随包）。2026-12-09 起也没有 resources/models 这一层兼容目录：
//     本 fork 还没有用户，不需要迁就老安装包；包里只留 data/components/models/README.txt 占位。
const bundledModelEntries = names.filter(name => name.startsWith('resources/models/'));
if (bundledModelEntries.length > 0) {
    problem(`安装包带了 resources/models/ 下的文件：${bundledModelEntries.slice(0, 3).join(', ')}（权重应只放 data/components/models）`);
}

// 3c. Chromium 的 19.4 MB 许可汇编不随包（2026-12-09：改为在 README-upgrade 里给链接）。
if (names.includes('LICENSES.chromium.html')) {
    problem('包里不应再带 LICENSES.chromium.html（已改为链接，见 README-upgrade.txt）');
}

// 4. 可选：真的跑一次
async function smoke() {
    const extractTo = path.resolve(smokeDir || path.join(REPO, '.tmp', 'release-smoke'));
    fs.rmSync(extractTo, { recursive: true, force: true });
    fs.mkdirSync(extractTo, { recursive: true });    for (const [name, content] of Object.entries(files)) {
        const target = path.join(extractTo, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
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
    // 留一份解出来的应用在仓库里会让下一次 `npm run pack:portable` 的 vite 构建卡住（插件会去扫它）。
    // 默认删掉；调试时加 --keep-smoke 留着。
    if (!args.includes('--keep-smoke')) {
        try {
            fs.rmSync(extractTo, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        } catch (error) {
            // Windows 偶尔还攥着刚退出的进程的句柄；下次打包前 buildPortable 会再清一次。
            note(`解压目录暂时删不掉（${error.code}），下次打包前会自动清：${extractTo}`);
        }
    } else {
        note(`保留了解压目录：${extractTo}`);
    }
}

const sums = `${zipPath}.sha256`;
if (fs.existsSync(sums)) {
    const expected = fs.readFileSync(sums, 'utf8').trim().split(/\s+/u)[0];
    const actual = crypto.createHash('sha256').update(bytes).digest('hex');
    if (expected !== actual) problem(`sha256 不符：文件 ${actual}，清单 ${expected}`);
    else note('sha256 与清单一致');
} else {
    note('没有 .sha256 清单，跳过校验');
}

(async () => {
    if (smokeDir || args.includes('--smoke')) await smoke();
    if (problems.length > 0) {
        console.error(`\n[verify] ${problems.length} 个问题`);
        process.exit(1);
    }
    console.log('\n[verify] 通过：zip 结构、data 占位、覆盖升级面都符合契约');
})();
