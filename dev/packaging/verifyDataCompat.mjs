#!/usr/bin/env node
/**
 * 数据兼容门禁（契约 T7，docs/plans/release-contract.md）。
 *
 *   node dev/packaging/verifyDataCompat.mjs                      # 用仓库 data/ 里的真实数据
 *   node dev/packaging/verifyDataCompat.mjs --data <数据目录>     # 指定一份旧数据
 *   node dev/packaging/verifyDataCompat.mjs --min-songs 3        # 断言的曲库条数下限
 *
 * 验的是「上一版的 data 打开新包，库还读得动」：解包 → 把旧 data 的 config 与
 * session 塞进去 → 冒烟启动 → 断言 origin、存储可写、曲库条数与 schema 版本都报得出来。
 * `verify:upgrade` 只验文件没被改；这条验的是**数据本身仍然可用**。
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const readArg = (flag) => {
    const index = args.indexOf(flag);
    if (index < 0) return null;
    const next = args[index + 1];
    return next !== undefined && !next.startsWith('--') ? next : null;
};
// 默认优先用提交在仓库里的夹具：CI 与任何一台机器都能跑同一条命令。
// 没有夹具时退回仓库自己的 data/（开发版真实库），给维护者发版前手动跑。
const fixtureDir = path.join(REPO, 'test', 'fixtures', 'data-v1');
const hasFixture = fs.existsSync(path.join(fixtureDir, 'session', 'IndexedDB'));
const dataDir = path.resolve(readArg('--data') ?? (hasFixture ? fixtureDir : path.join(REPO, 'data')));
const minSongs = Number(readArg('--min-songs') ?? 1);
const saveFixture = readArg('--save-fixture');
const archiveArg = args.find(arg => /\.(7z|zip)$/iu.test(arg));

const problem = message => { console.error(`[data-compat] ✗ ${message}`); process.exitCode = 1; };
const note = message => console.log(`[data-compat] ${message}`);

/** 最新的包：先找 .7z（默认产物），没有再找 .zip。 */
function newestArchive() {
    const dir = path.join(REPO, 'release');
    if (!fs.existsSync(dir)) return null;
    const archives = fs.readdirSync(dir)
        .filter(name => /\.(7z|zip)$/iu.test(name))
        .map(name => path.join(dir, name))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    return archives.find(name => name.toLowerCase().endsWith('.7z')) ?? archives[0] ?? null;
}

const archivePath = archiveArg ? path.resolve(archiveArg) : newestArchive();
if (!archivePath || !fs.existsSync(archivePath)) {
    console.error('[data-compat] 找不到发布包；先跑 node dev/packaging/buildPortable.mjs');
    process.exit(2);
}
if (!fs.existsSync(dataDir)) {
    console.error(`[data-compat] 找不到数据目录：${dataDir}`);
    process.exit(2);
}

note(`包: ${archivePath}`);
note(`data: ${dataDir}`);
const isSevenZip = archivePath.toLowerCase().endsWith('.7z');
const sevenZipBinary = process.env.SEVEN_ZIP || path.join(REPO, 'node_modules', 'electron-winstaller', 'vendor', '7z.exe');
const work = path.join(REPO, '.tmp', 'data-compat');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
if (isSevenZip) {
    const result = spawnSync(sevenZipBinary, ['x', `-o${work}`, '-y', archivePath], { encoding: 'utf8' });
    if (result.error || result.status !== 0) {
        console.error(result.stdout ?? '');
        console.error(result.stderr ?? '');
        console.error(`[data-compat] 7z 解包失败（${sevenZipBinary}）`);
        process.exit(2);
    }
} else {
    const files = unzipSync(fs.readFileSync(archivePath));
    for (const [name, content] of Object.entries(files)) {
        const target = path.join(work, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
    }
}
const exeName = fs.readdirSync(work).find(name => name.toLowerCase().endsWith('.exe'));
if (!exeName) { console.error('[data-compat] 包根没有 exe'); process.exit(2); }

// 只搬「旧数据里真正承载状态」的东西：设置 + 浏览器的库与 localStorage。
// 缓存、封面、日志不参与兼容性，搬它们只会让这一步变慢。
const appData = path.join(work, 'data');
fs.rmSync(appData, { recursive: true, force: true });
fs.mkdirSync(appData, { recursive: true });
const copies = [
    ['config.json', 'config.json'],
    ['session/IndexedDB', 'session/IndexedDB'],
    ['session/Local Storage', 'session/Local Storage'],
];
for (const [from, to] of copies) {
    const source = path.join(dataDir, from);
    if (!fs.existsSync(source)) { note(`跳过（旧数据里没有）：${from}`); continue; }
    fs.cpSync(source, path.join(appData, to), { recursive: true });
    note(`已放入：${to}`);
}

const exe = path.join(work, exeName);
const env = { ...process.env, FOLIA_SMOKE: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const result = await new Promise((resolve) => {
    const child = spawn(exe, [], { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', chunk => { out += chunk.toString(); });
    child.stderr.on('data', chunk => { err += chunk.toString(); });
    const timer = setTimeout(() => child.kill(), 90_000);
    child.on('exit', code => { clearTimeout(timer); resolve({ code, out, err }); });
});

const line = result.out.split(/\r?\n/).find(text => text.startsWith('[smoke]'));
if (!line) {
    problem(`冒烟没有打印 [smoke] 行（退出码 ${result.code}）：${(result.err || result.out).slice(0, 600)}`);
} else {
    note(line);
    const songs = Number(/ songs=(-?\d+)/u.exec(line)?.[1] ?? -1);
    const store = / store=([^ ]*)/u.exec(line)?.[1] ?? '';
    const dbv = Number(/ dbv=(\d+)/u.exec(line)?.[1] ?? 0);
    if (!line.includes('origin=http://localhost:3000')) problem(`origin 不是 http://localhost:3000：${line}`);
    if (!line.includes('storage=ok')) problem(`这个 origin 上存储不可写：${line}`);
    if (!store.includes('local_music')) problem(`没读出 Dexie 的 local_music 表：store=${store || '(空)'}`);
    if (!(songs >= minSongs)) problem(`曲库只读到 ${songs} 首（要求 ≥ ${minSongs}）`);
    if (!(dbv > 0)) problem(`没读到 schema 版本：dbv=${dbv}`);
    if (songs >= minSongs && store.includes('local_music')) note(`旧数据可用：local_music ${songs} 首，schema v${dbv}`);
}

fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
process.exit(process.exitCode ?? 0);

// --save-fixture <目录>：把这次搬进去的旧数据原样留一份，作为 test/fixtures 的回归夹具。
// 任何一个「旧 data/ 能打开」的库都可以这样变成夹具，不用手搓 leveldb。
if (saveFixture) {
    const target = path.resolve(saveFixture);
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    for (const [from, to] of copies) {
        const source = path.join(dataDir, from);
        if (!fs.existsSync(source)) continue;
        fs.cpSync(source, path.join(target, to), { recursive: true });
    }
    note(`夹具已写到：${target}（连同 README 一起提交）`);
}
