#!/usr/bin/env node
// 离线检查器：项目目标是"纯本地播放器，无需联网"。
// 任何源码里出现出网能力都算违规，必须删掉或写进 ALLOW 并给出理由。
//
// 用法：
//   node tools/check-offline.mjs            # 列出违规，有违规退出码 1
//   node tools/check-offline.mjs --summary  # 只打分组统计
//
// 判定分两类：
//   1. 模块级：import/require 了出网模块（node:net、node:https、axios、electron-updater…）
//   2. 调用级：直接调用 fetch(、net.request(、new WebSocket( 等
// 注释与字符串里的 URL 不算违规——我们禁的是能力，不是文字。

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOTS = ['src', 'electron', 'shared'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-electron', '.runtime', 'dev-dist', 'models', 'data']);

// 模块级禁运清单（import/require 的裸模块名）
const FORBIDDEN_MODULES = [
    'node:http', 'node:https', 'node:net', 'node:dgram', 'node:tls', 'node:dns',
    'http', 'https', 'net', 'dgram', 'tls', 'dns',
    'axios', 'undici', 'node-fetch', 'cross-fetch', 'got', 'superagent',
    'electron-updater', '@xhayper/discord-rpc', 'discord-rpc',
    'ws', 'socket.io', 'socket.io-client', 'mqtt',
    '@neteasecloudmusicapienhanced/api', '@yakult-green-tea/qq-music-api',
    'kugoumusicapi', 'bodian-music-api', 'qishui-music-api', 'youtubei.js',
    'googlevideo', 'bgutils-js',
];

// 调用级禁运清单（正则，直接命中能力）
const FORBIDDEN_CALLS = [
    [/\bfetch\s*\(/, 'fetch('],
    [/\bnet\.request\s*\(/, 'net.request('],
    [/\bnet\.connect\s*\(/, 'net.connect('],
    [/\bnew\s+WebSocket\s*\(/, 'new WebSocket('],
    [/\bnew\s+EventSource\s*\(/, 'new EventSource('],
    [/\bnavigator\.sendBeacon\s*\(/, 'sendBeacon('],
    [/\bhttps?\.(get|request)\s*\(/, 'https.get/request('],
    [/\bdns\.(lookup|resolve)\s*\(/, 'dns.lookup('],
];

// 允许的例外：[文件, 命中标签, 理由, 允许条数]。
// 条数是上限而不是免死金牌：以后同一个文件里再多出一处，仍会被报出来。
// 判据只有一条——它会不会把包发到本机之外。回环、本机管道、file://、自家自定义协议都不算。
const ALLOW = [
    ['electron/hifi/mpris/dbusConnection.cjs', 'net', 'MPRIS 走本机 D-Bus 的 unix socket', 1],
    ['electron/hifi/mpvIpcClient.cjs', 'net', 'mpv 的 JSON IPC 走本机命名管道 / unix socket', 1],
    ['electron/hifi/sourceBridge.cjs', 'http', '给 mpv 供本地音频的 127.0.0.1 回环服务', 1],
    ['electron/hifi/sourceBridge.cjs', 'fetch(', '只读本机文件与自家回环供源', 1],
    ['electron/localCoverAssets.cjs', 'fetch(', 'net.fetch(file://) 读本机封面与歌手照片文件', 2],
    ['electron/localAppServer.cjs', 'http', '打包版的页面服务：只绑 127.0.0.1:3000，不出回环（release-contract I2）', 1],
    ['electron/lanRemoteServer.cjs', 'http', '局域网遥控页入口：默认关闭、只做入站监听（0.0.0.0:32110，独立端口、不监听 3000、不提供 dist），手机页与 API 同源 token 鉴权（I2·例外，2026-12-21）', 1],
    ['electron/lan-remote/app.js', 'fetch(', '手机遥控页同源 API 请求（只发往托管本页的局域网 hub，无跨域/无出网）', 1],
    ['electron/lan-remote/app.js', 'new EventSource(', '手机遥控页对同源 SSE 的连接（回退轮询），无出网', 1],
    ['electron/lyricApi.cjs', 'http', '歌词接口只在 127.0.0.1 上监听', 1],
    ['electron/main.cjs', 'http', '回环：mpv 供源与歌词接口都只绑 127.0.0.1', 1],
    ['electron/main.cjs', 'fetch(', '出网只三处：AI 主题与分词（C-15）、组件页按 modelManifest 的镜像下载用户自备模型（M3-22）、AMLL 在线歌词源（固定 https://api.amll.dev，I2·例外 2026-12-25）；都由主进程发起', 4],
    ['electron/safeNetFetch.cjs', 'fetch(', '主进程出网兜底：http(s) 以外的协议仍交给 Electron 自己的 fetch，代用户访问既有出网面', 2],
    ['electron/safeNetFetch.cjs', 'net.request(', '主进程出网兜底：用 net.request 重建 fetch，状态码越界只让这一次请求失败而不崩主进程', 1],
    ['src/components/obs/ObsBrowserSourceApp.tsx', 'new EventSource(', '连本机回环的 OBS 源', 1],
    ['src/components/visualizer/nebbia/nebbiaStrokes.ts', 'fetch(', '读同源静态资源 nebbia-strokes.json.gz', 1],
    ['src/components/visualizer/tempera/VisualizerTempera.tsx', 'fetch(', '只取 OBS 内联注入的 blob/data 资产', 1],
    ['src/components/visualizer/tune/runtime.ts', 'fetch(', '读同源静态资源：tune 自带的位图字体 fusion-pixel-10px.fpx（?url 打包，不出网）', 1],
    ['src/hooks/useLocalCoverPreloader.ts', 'fetch(', '只预取 folia-cover:// 封面（先过 isLocalCoverAssetUrl）', 1],
    ['src/hooks/useLanRemoteCoverResponder.ts', 'fetch(', '只读本机封面（folia-cover://、blob/data、127.0.0.1）答复局域网遥控 hub（主进程发起、只给同源手机页）', 1],
    ['src/hooks/useMediaSessionBridge.ts', 'fetch(', '把 folia-cover:// 封面读成 blob 交给系统媒体面板', 1],
    ['src/services/aiText.ts', 'fetch(', 'AI 主题与分词：只在 Web 部署（无主进程）走这里，桌面端经 IPC 交主进程（C-15）', 3],
    ['src/services/analysis/trackAudio.ts', 'fetch(', '只读本机 blob/file 音频字节，离线版没有 http 源', 3],
    ['src/services/automix/profileService.ts', 'fetch(', '只读本机音频字节，同上', 3],
    ['src/services/localCollectionCoverSources.ts', 'fetch(', '只取 folia-cover:// 封面（先校验 isLocalCoverAssetUrl）', 1],
    ['src/services/obs/obsCustomCss.ts', 'fetch(', '读用户上传的资产（blob/data），不出网', 1],
];

// 资源级禁运清单：只对 .html / .css 生效。这两类文件不会写 fetch，但一个 url() 或 <script src>
// 就能让页面在启动时去外网取东西——2026-11-16 复盘时 `src/index.css` 的两个 @font-face 与
// `index.html` 的 importmap 正是这么漏过去的（原来的 walk 只收 JS/TS 扩展名）。
const FORBIDDEN_REMOTE_ASSETS = [
    [/\burl\(\s*['"]?https?:\/\//, 'url(https://'],
    [/@import\s+(?:url\(\s*)?['"]?https?:\/\//, '@import https://'],
    [/<(?:script|link|img|iframe|source|video|audio|embed)[^>]*\b(?:src|href)\s*=\s*['"]https?:\/\//i, '<tag src=https://'],
];

const moduleImport = /(?:from\s+|require\(\s*|import\(\s*)['"]([^'"]+)['"]/g;


function walk(dir, out, pattern) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            if (SKIP_DIRS.has(entry.name)) continue;
            walk(join(dir, entry.name), out, pattern);
            continue;
        }
        if (pattern.test(entry.name)) out.push(join(dir, entry.name));
    }
}

const CODE_FILES = /\.(ts|tsx|cjs|mjs|js|jsx)$/;
const ASSET_FILES = /\.(css|html)$/;

const files = [];
for (const root of ROOTS) {
    try {
        if (statSync(root).isDirectory()) walk(root, files, CODE_FILES);
    } catch {
        // 这个根不存在就算了
    }
}

// 资源面单独收一遍：源码里的 css/html、public/ 下的静态 html，加上根目录的 index.html。
const assetFiles = [];
for (const root of [...ROOTS, 'public']) {
    try {
        if (statSync(root).isDirectory()) walk(root, assetFiles, ASSET_FILES);
    } catch {
        // 同上
    }
}
try {
    if (statSync('index.html').isFile()) assetFiles.push('index.html');
} catch {
    // 没有就算了
}

// --dist：顺手扫打包产物里的 html/css（只想确认没有远程资源，不扫 JS：bundle 里合法地存在
// 文档链接与错误文案里的 URL）。
if (process.argv.includes('--dist')) {
    try {
        if (statSync('dist').isDirectory()) walk('dist', assetFiles, ASSET_FILES);
    } catch {
        // 没构建过就算了
    }
}

const violations = [];
const allowed = [];
const allowanceUsed = new Map();
const allowanceLeft = (rel, label) => {
    const cap = ALLOW
        .filter(([f, what]) => f === rel && what === label)
        .reduce((sum, entry) => sum + entry[3], 0);
    if (cap === 0) return false;
    const key = `${rel}\u0000${label}`;
    const used = allowanceUsed.get(key) ?? 0;
    if (used >= cap) return false;
    allowanceUsed.set(key, used + 1);
    return true;
};
for (const file of files) {
    const rel = relative('.', file).split(sep).join('/');
    const text = readFileSync(file, 'utf8');
    const lines = text.split('\n');

    for (const [regex, label] of FORBIDDEN_CALLS) {
        lines.forEach((line, index) => {
            if (!regex.test(line)) return;
            if (line.trimStart().startsWith('//') || line.trimStart().startsWith('*')) return;
            if (allowanceLeft(rel, label)) {
                allowed.push({ rel, line: index + 1, hit: label });
                return;
            }
            violations.push({ rel, line: index + 1, kind: 'call', hit: label, text: line.trim().slice(0, 140) });
        });
    }

    for (const match of text.matchAll(moduleImport)) {
        const spec = match[1];
        const bare = spec.replace(/^node:/, 'node:');
        const hit = FORBIDDEN_MODULES.find((m) => bare === m || bare === `node:${m}`);
        if (!hit) continue;
        const line = text.slice(0, match.index).split('\n').length;
        if (allowanceLeft(rel, hit)) {
            allowed.push({ rel, line, hit });
            continue;
        }
        violations.push({ rel, line, kind: 'module', hit, text: lines[line - 1].trim().slice(0, 140) });
    }
}

for (const file of assetFiles) {
    const rel = relative('.', file).split(sep).join('/');
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
        const trimmed = line.trimStart();
        // 注释里的 URL 不算（CSS 的 /* */、HTML 的 <!--）。
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('<!--')) return;
        for (const [regex, label] of FORBIDDEN_REMOTE_ASSETS) {
            if (!regex.test(line)) continue;
            if (allowanceLeft(rel, label)) {
                allowed.push({ rel, line: index + 1, hit: label });
                return;
            }
            violations.push({ rel, line: index + 1, kind: 'asset', hit: label, text: line.trim().slice(0, 140) });
        }
    });
}

const summaryOnly = process.argv.includes('--summary');
const byDir = new Map();
for (const v of violations) {
    const parts = v.rel.split('/');
    const key = parts.length > 2 ? `${parts[0]}/${parts[1]}` : v.rel;
    byDir.set(key, (byDir.get(key) ?? 0) + 1);
}

if (summaryOnly) {
    const sorted = [...byDir.entries()].sort((a, b) => b[1] - a[1]);
    console.log(`出网能力命中 ${violations.length} 处，分布在 ${byDir.size} 个目录（另有 ${allowed.length} 处本机能力，见 ALLOW）：`);
    for (const [dir, count] of sorted) console.log(`${String(count).padStart(5)}  ${dir}`);
} else {
    const byFile = new Map();
    for (const v of violations) {
        if (!byFile.has(v.rel)) byFile.set(v.rel, []);
        byFile.get(v.rel).push(v);
    }
    for (const [rel, list] of [...byFile.entries()].sort()) {
        console.log(`\n${rel}`);
        for (const v of list) console.log(`  ${String(v.line).padStart(5)}  ${v.hit.padEnd(28)} ${v.text}`);
    }
    console.log(`\n合计 ${violations.length} 处，${byFile.size} 个文件。目标：0。`);
    if (allowed.length > 0) {
        console.log(`另有 ${allowed.length} 处已声明为本机能力（ALLOW）。`);
    }
}

process.exit(violations.length === 0 ? 0 : 1);
