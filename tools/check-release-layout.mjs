#!/usr/bin/env node
/**
 * 发布契约的静态检查（契约 T5 / §6，docs/plans/release-contract.md）。
 *
 *   node tools/check-release-layout.mjs
 *
 * 拦的是「以后某次提交悄悄把契约改回去」的六种写法。它是静态的，不需要打包，
 * 所以能挂在门禁里每天跑。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const note = message => console.log(`[release-layout] ${message}`);
const fail = message => problems.push(message);

function read(relative) {
    return fs.readFileSync(path.join(REPO, relative), 'utf8');
}

function relLines(relative, pattern) {
    const text = read(relative);
    const lines = text.split(/\r?\n/u);
    const hits = [];
    for (let index = 0; index < lines.length; index += 1) {
        if (pattern.test(lines[index])) hits.push({ line: index + 1, text: lines[index].trim() });
    }
    return hits;
}

// R2：入口只有一个 origin；打包版不许 loadFile。
if (relLines('electron/main.cjs', /\.loadFile\(/u).length > 0) {
    fail('electron/main.cjs 用了 loadFile()：打包版必须走 http://localhost:3000（契约 I2 / R2）');
}
// 只拦「代码里拼 origin」，注释与给用户看的错误文案不算（它们不会影响加载）。
const originFiles = relLines('electron/main.cjs', /(loadURL|new URL)\(\s*[\x27\x60]https?:\/\/localhost/u);
if (originFiles.length > 0) {
    fail(`electron/main.cjs 自己拼了 origin（第 ${originFiles.map(hit => hit.line).join(', ')} 行）：应走 electron/appOrigin.cjs`);
}
if (!read('electron/main.cjs').includes("require('./appOrigin.cjs')")) {
    fail('electron/main.cjs 没有从 electron/appOrigin.cjs 取入口');
}
if (!read('electron/main.cjs').includes("require('./localAppServer.cjs')")) {
    fail('electron/main.cjs 没有挂 electron/localAppServer.cjs');
}
if (!read('electron/main.cjs').includes("require('./dataVersion.cjs')")) {
    fail('electron/main.cjs 没有做数据版本检查（契约 I4 / D4）');
}

// I2·例外：局域网遥控页（2026-12-21）。独立端口 32110、默认关闭、只做入站；唯一允许非回环监听的文件。
if (!read('electron/main.cjs').includes("require('./lanRemoteServer.cjs')")) {
    fail('electron/main.cjs 没有挂 electron/lanRemoteServer.cjs（契约 I2·例外）');
}
const lanRemoteHub = read('electron/lanRemoteServer.cjs');
for (const pattern of [/\bdist\b/u, /distDir/u, /localAppServer/u, /appOrigin/u]) {
    if (pattern.test(lanRemoteHub)) {
        fail('electron/lanRemoteServer.cjs 引用了桌面页面服务（dist/localAppServer/appOrigin）：遥控页只能服务自己的静态三文件');
        break;
    }
}
const LAN_REMOTE_HUB = 'electron/lanRemoteServer.cjs';
function scanLanBindings(directory) {
    for (const entry of fs.readdirSync(path.join(REPO, directory), { withFileTypes: true })) {
        const relative = `${directory}/${entry.name}`.replace(/\\/gu, '/');
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'release') continue;
            scanLanBindings(relative);
            continue;
        }
        if (!/\.(cjs|mjs|js|ts|tsx|jsx)$/u.test(entry.name) || relative === LAN_REMOTE_HUB) continue;
        if (relative.startsWith('electron/lan-remote/')) continue;
        const text = read(relative);
        const wildcardBind = /\.listen\s*\([^)\n]*['"`](?:0\.0\.0\.0|::)['"`]/u.test(text)
            || /(?:host|HOST)\s*[:=]\s*['"`](?:0\.0\.0\.0|::)['"`]/u.test(text);
        if (wildcardBind || /os\.networkInterfaces\s*\(/u.test(text)) {
            fail(`${relative} 出现非回环监听绑定：只有 electron/lanRemoteServer.cjs 可以（契约 I2·例外）`);
        }
    }
}
scanLanBindings('electron');
scanLanBindings('src');

// R1：数据目录只由 portable.cjs 决定。
for (const relative of fs.readdirSync(path.join(REPO, 'electron'))) {
    if (!relative.endsWith('.cjs') || relative === 'portable.cjs') continue;
    // 只拦数据根的四个 setPath；crashDumps 由 crashLog 决定，落在 logs 旁边，属于同一棵树。
    const hits = relLines(path.join('electron', relative), /app\.setPath\(\s*[\x27"](userData|sessionData|logs|appData)[\x27"]/u);
    if (hits.length > 0) {
        fail(`electron/${relative}:${hits[0].line} 调了 app.setPath()：数据根只能由 electron/portable.cjs 决定（R1）`);
    }
}

// I4：打包白名单里不许出现 data。
const builder = JSON.parse(read('packaging/portable/electron-builder.json'));
const filesRule = JSON.stringify(builder.files || []);
if (filesRule.includes('data')) {
    fail('electron-builder.json 的 files 含 data：打包会把开发者的真实数据带进 zip');
}

// I4 配套：桌面构建必须关掉 Service Worker。
if (!read('vite.config.ts').includes('disable: !!process.env.ELECTRON')) {
    fail('vite.config.ts 的 VitePWA 没有 disable: !!process.env.ELECTRON');
}

// R4：任何地方都不许递归删数据根。
const risky = [];
function scanDeletes(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'release' || entry.name === 'dist') continue;
            scanDeletes(absolute);
        } else if (entry.isFile() && /\.(cjs|mjs|ts|js)$/u.test(entry.name)) {
            const text = fs.readFileSync(absolute, 'utf8');
            const pattern = /\.rm(?:Sync)?\(\s*(?:path\.)?(?:join\()?[^)\n]*\b(?:dataRoot|dataDir|userData)\b[^;\n]*recursive:\s*true/u;
            if (pattern.test(text)) risky.push(path.relative(REPO, absolute));
        }
    }
}
// 只扫运行时代码；dev/perf 的探针会删自己的一次性 profile，那是它们的职责。
scanDeletes(path.join(REPO, 'electron'));
if (risky.length > 0) {
    fail(`这些文件在递归删数据根（R4 事故级）：${risky.join(', ')}`);
}

// D5 / T6：发布脚本必须存在。
const scripts = JSON.parse(read('package.json')).scripts || {};
for (const name of ['pack:portable', 'verify:release', 'check:release']) {
    if (!scripts[name]) fail(`package.json 缺脚本 ${name}`);
}

if (problems.length > 0) {
    console.error(`\n[release-layout] ${problems.length} 个问题：`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
}
note('通过：单一 origin、单一数据根、data 不进包、PWA 在桌面构建关闭、发布脚本齐全');
