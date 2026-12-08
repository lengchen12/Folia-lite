#!/usr/bin/env node
/**
 * 生成 `test/fixtures/data-v1` 夹具：用**打包好的应用**导入一个小型假曲库，把它的
 * `config.json` / `session/IndexedDB` / `session/Local Storage` 原样留下来。
 *
 * 为什么不用开发服务器：夹具要的是「一个旧版本写出来的 data 目录」，而 data 目录的形状由
 * `electron/portable.cjs` 与 Chromium 的 session 存储决定，和渲染层是不是 dev server 无关；
 * 用打包版生成的好处是不依赖 vite，也不会碰仓库自己的 `data/`。
 *
 * 用法：
 *   node dev/packaging/makeDataFixture.mjs                 # 默认读 release/win-unpacked
 *   node dev/packaging/makeDataFixture.mjs --songs 6 --out test/fixtures/data-v1 --fresh
 *
 * 依赖：playwright-core（devDependencies 里已有），系统里要有 Edge 或 Chromium —— 这里用
 * `channel: 'msedge'` 连接，因为 Playwright 自带的浏览器不一定装了。
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const readArg = (flag, fallback) => {
    const index = args.indexOf(flag);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const exePath = path.resolve(readArg('--exe', path.join(REPO, 'release', 'win-unpacked', 'Folia.exe')));
const outDir = path.resolve(readArg('--out', path.join(REPO, 'test', 'fixtures', 'data-v1')));
const songCount = Number(readArg('--songs', '2'));
const port = Number(readArg('--port', '9334'));
const workDir = path.join(REPO, '.tmp', 'fixture-app');

const log = message => console.log(`[fixture] ${message}`);

if (!fs.existsSync(exePath)) {
    console.error(`[fixture] 找不到 ${exePath}；先跑 node dev/packaging/buildPortable.mjs`);
    process.exit(2);
}

// 应用目录必须在仓库内：本机沙箱会杀掉仓库外启动的 Electron。
if (args.includes('--fresh') || !fs.existsSync(workDir)) {
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.cpSync(path.dirname(exePath), workDir, { recursive: true });
    log(`已复制应用：${workDir}`);
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.FOLIA_SMOKE;
const child = spawn(path.join(workDir, path.basename(exePath)), [`--remote-debugging-port=${port}`], {
    cwd: workDir,
    env,
    stdio: 'ignore',
    windowsHide: false,
});

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitForDebugger() {
    for (let i = 0; i < 120; i += 1) {
        try {
            const response = await fetch(`http://127.0.0.1:${port}/json/version`);
            if (response.ok) return;
        } catch {
            // 调试端口还没开：继续等。
        }
        await sleep(250);
    }
    throw new Error('调试端口一直没起来');
}

const { chromium } = await import('playwright-core');

try {
    await waitForDebugger();
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const context = browser.contexts()[0];
    const page = context.pages()[0] ?? (await context.waitForEvent('page'));

    await page.waitForSelector('.mb-root', { timeout: 30_000 });

    // 关掉会盖住墙的东西：用户指引、资料库选择提示。与 e2e 的 installBaseState 同一组键。
    await page.evaluate(() => {
        localStorage.setItem('folia_last_seen_ponder_onboarding_version', '0.1.0');
        localStorage.setItem('library_suite_prompt_seen', 'true');
        localStorage.setItem('last_app_view', 'home');
        localStorage.setItem('last_home_view_tab', 'local');
        localStorage.setItem('static_mode', 'true');
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.mb-root', { timeout: 30_000 });

    // 导入入口需要 showDirectoryPicker；用与 e2e 相同的假句柄，只为把文件喂进产品自己的导入链。
    await page.evaluate(count => {
        const files = Array.from({ length: count }, (_, index) => ({
            name: `Fixture Artist ${index + 1} - Fixture Song ${index + 1}.mp3`,
            type: 'audio/mpeg',
            content: 'fixture-audio-data',
            lastModified: 1_710_000_000_000 + index,
        }));
        files.push({
            name: 'Fixture Artist 1 - Fixture Song 1.lrc',
            type: 'text/plain',
            content: '[00:00.00]Fixture Song 1\n[00:10.00]second line',
            lastModified: 1_710_000_000_000,
        });

        class FileHandle {
            kind = 'file';
            name;
            constructor(entry) {
                this.name = entry.name;
                this._entry = entry;
            }
            async getFile() {
                return new File([this._entry.content], this._entry.name, {
                    type: this._entry.type,
                    lastModified: this._entry.lastModified,
                });
            }
        }
        class DirectoryHandle {
            kind = 'directory';
            name = 'Fixture Library';
            files = files.map(entry => new FileHandle(entry));
            async *values() {
                for (const handle of this.files) yield handle;
            }
            async getFileHandle(name) {
                const handle = this.files.find(item => item.name === name);
                if (!handle) throw new DOMException(`Missing file: ${name}`, 'NotFoundError');
                return handle;
            }
            async getDirectoryHandle() {
                throw new DOMException('No nested directories in this fixture', 'NotFoundError');
            }
            async queryPermission() {
                return 'granted';
            }
            async requestPermission() {
                return 'granted';
            }
        }
        Object.defineProperty(window, 'showDirectoryPicker', {
            configurable: true,
            value: async () => new DirectoryHandle(),
        });
    }, songCount);

    await page.locator('.mb-root .mb-c4__icons .mb-icon').nth(1).click();
    await page.locator('[data-bravais-seam-action="home-import-folder"]').filter({ visible: true }).first().click();

    // 等库落盘：导入是异步的，直接查产品自己的 Dexie 表最可靠。
    const countInDb = () => page.evaluate(
        () => new Promise(resolve => {
            const request = indexedDB.open('KineticPlayerDB');
            request.onsuccess = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains('local_music')) { resolve(-1); return; }
                const count = db.transaction('local_music', 'readonly').objectStore('local_music').count();
                count.onsuccess = () => resolve(count.result);
                count.onerror = () => resolve(-1);
            };
            request.onerror = () => resolve(-1);
        }),
    );

    let songs = 0;
    for (let i = 0; i < 120; i += 1) {
        songs = await countInDb();
        if (songs >= songCount) break;
        await sleep(500);
    }
    log(`库里有 ${songs} 首`);
    if (songs < songCount) throw new Error(`只导入 ${songs} 首，没到 ${songCount}`);

    await page.screenshot({ path: path.join(REPO, '.tmp', 'fixture-app.png') });
    await browser.close().catch(() => {});
} finally {
    // 优雅关闭：让 Chromium 把 session 里的 leveldb 刷完再走。
    try {
        execFileSync('taskkill', ['/PID', String(child.pid), '/T'], { stdio: 'ignore' });
    } catch {
        // 进程可能已经自己退了，taskkill 失败不算错。
    }
    await sleep(3000);
    try {
        execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
        // 进程可能已经自己退了，taskkill 失败不算错。
    }
}

const packageData = path.join(workDir, 'data');
const produced = [
    ['config.json', 'config.json'],
    ['session/IndexedDB', 'session/IndexedDB'],
    ['session/Local Storage', 'session/Local Storage'],
].filter(([from]) => fs.existsSync(path.join(packageData, from)));
if (produced.length === 0) {
    console.error('[fixture] 包里的 data 一个可留的东西都没有，导入没落盘');
    process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
for (const [from, to] of produced) {
    fs.cpSync(path.join(packageData, from), path.join(outDir, to), { recursive: true });
}
const bytes = fs.readdirSync(outDir, { recursive: true })
    .map(name => { try { return fs.statSync(path.join(outDir, String(name))).size; } catch { return 0; } })
    .reduce((sum, size) => sum + size, 0);
log(`夹具写到 ${outDir}（${(bytes / 1024).toFixed(0)} KB，${produced.map(([from]) => from).join('、')}）`);
