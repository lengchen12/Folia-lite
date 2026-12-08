#!/usr/bin/env node
/**
 * 覆盖升级演练（契约 T4 / I3，docs/plans/release-contract.md）。
 *
 *   node dev/packaging/upgradeSmoke.mjs               # 解压 → 起一次 → 再覆盖 → 再起
 *   node dev/packaging/upgradeSmoke.mjs --keep        # 保留解压目录，方便看现场
 *   node dev/packaging/upgradeSmoke.mjs --zip <zip>   # 换一个包（默认 release/ 里最新的）
 *
 * 验的是用户的升级动作本身：把新包**整个解压覆盖**到应用目录，然后
 *   1. data/ 里的东西一个不少、内容不变（配置文件的 sha256 前后一致）；
 *   2. 覆盖后还能起，origin 还是 http://localhost:3000，数据根还是 <应用根>/data。
 *
 * 为什么不放进默认门禁：它要真的启动两次 Electron（约 20 秒），而且只在 Windows 上成立；
 * 发版前跑一次，等价于「干净机器上覆盖一次」的人工步骤。
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const keep = args.includes('--keep');
const zipArg = args[args.indexOf('--zip') + 1];
const dir = path.join(REPO, '.tmp', 'upgrade-smoke');

function newestZip() {
    const releaseDir = path.join(REPO, 'release');
    const zips = fs.existsSync(releaseDir)
        ? fs.readdirSync(releaseDir).filter(name => name.toLowerCase().endsWith('.zip'))
            .map(name => path.join(releaseDir, name))
            .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
        : [];
    return zips[0] || null;
}

const zip = zipArg ? path.resolve(zipArg) : newestZip();
if (!zip || !fs.existsSync(zip)) {
    console.error('[upgrade] 找不到 zip；先跑 node dev/packaging/buildPortable.mjs');
    process.exit(2);
}
console.log(`[upgrade] zip: ${zip}`);

const entries = unzipSync(fs.readFileSync(zip));
const extract = () => {
    for (const [name, content] of Object.entries(entries)) {
        const target = path.join(dir, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
    }
};

const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** 应用根的那个 exe：按目录找，别写死名字（产品名改过一次）。 */
function exeNameOf(root) {
    const found = fs.readdirSync(root)
        .filter(name => name.toLowerCase().endsWith('.exe') && !name.toLowerCase().includes('helper'));
    if (found.length !== 1) throw new Error(`应用根应当只有一个 exe，实际 ${found.length} 个：${found.join(', ')}`);
    return found[0];
}

// 冒烟进程默认跑 60 秒；正常情况 3–5 秒就打印 [smoke] 并退出。
const runSmoke = () => new Promise((resolve) => {
    const env = { ...process.env, FOLIA_SMOKE: '1' };
    // 托管运行时（IDE、DSH）会给整棵进程树设 ELECTRON_RUN_AS_NODE=1，Electron 会退化成 node。
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(path.join(dir, exeNameOf(dir)), [], {
        cwd: dir,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
    });
    let out = '';
    let err = '';
    child.stdout.on('data', chunk => { out += chunk.toString(); });
    child.stderr.on('data', chunk => { err += chunk.toString(); });
    const timer = setTimeout(() => child.kill(), 60_000);
    child.on('exit', code => {
        clearTimeout(timer);
        const line = out.split(/\r?\n/).find(text => text.startsWith('[smoke]'));
        if (code !== 0 && !line) console.error(`[upgrade] 冒烟退出码 ${code}：${(err || out).slice(-400)}`);
        resolve({ code, line });
    });
});

const problems = [];
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
extract();

const first = await runSmoke();
if (!first.line) problems.push('第一次启动没有打印 [smoke]');
else console.log(`[upgrade] 第一次启动：${first.line}`);

const config = path.join(dir, 'data', 'config.json');
const beforeHash = fs.existsSync(config) ? digest(config) : null;
const beforeList = fs.existsSync(path.join(dir, 'data')) ? fs.readdirSync(path.join(dir, 'data')).sort().join(',') : '';
if (!beforeList.includes('config.json')) problems.push('第一次启动没有写出 data/config.json');

// 用户的升级动作：整包覆盖应用到同一个目录，不删 data/。
extract();
const afterHash = fs.existsSync(config) ? digest(config) : null;
const afterList = fs.existsSync(path.join(dir, 'data')) ? fs.readdirSync(path.join(dir, 'data')).sort().join(',') : '';
if (beforeList !== afterList) problems.push(`覆盖后 data/ 变了：${beforeList} → ${afterList}`);
if (beforeHash !== afterHash) problems.push('覆盖后 data/config.json 的内容变了');

const second = await runSmoke();
if (!second.line) problems.push('覆盖后启动没有打印 [smoke]');
else {
    console.log(`[upgrade] 覆盖后启动：${second.line}`);
    if (!second.line.includes('storage=ok')) problems.push('覆盖后存储写不进');
    if (!second.line.includes('origin=http://localhost:3000')) problems.push('覆盖后 origin 变了');
}

if (problems.length === 0) {
    console.log('[upgrade] 通过：覆盖应用目录没有碰 data/，覆盖后还能起、数据根与 origin 都没漂');
} else {
    for (const problem of problems) console.error(`[upgrade] ✗ ${problem}`);
}

if (!keep) {
    try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (error) {
        // 刚退出的进程偶尔还攥着句柄；留着也无害，buildPortable 下次会清。
        console.log(`[upgrade] 解压目录暂时删不掉（${error.code}），下次打包前会自动清`);
    }
} else {
    console.log(`[upgrade] 保留了解压目录：${dir}`);
}

process.exit(problems.length === 0 ? 0 : 1);
