// dev/align/key-bpm-probe.mjs
//
// 离线探针：对指定文件夹里的前 N 首歌跑 BPM + 调性（Camelot），打印表格并把结果写成 JSON。
//
//   node dev/align/key-bpm-probe.mjs                       # D:\音乐\歌曲 前 20 首
//   node dev/align/key-bpm-probe.mjs --dir D:\音乐\歌曲 --limit 5
//   node dev/align/key-bpm-probe.mjs --force               # 开发实例在跑也继续（用独立 profile）
//   node dev/align/key-bpm-probe.mjs --from-json pcm.json  # 不启动 Electron，只跑已导出的 PCM
//   node dev/align/key-bpm-probe.mjs --limit 1 --debug     # 打印第一首的包络/自相关诊断值
//
// 为什么不是纯 Node 脚本：BPM/调性检测器吃 16 kHz 单声道 PCM，而本仓没有音频解码器，
// 解码只能借 Chromium 的 decodeAudioData。所以真跑版自己起一个 vite dev 服务（探针专用端口）
// 和一个 Electron 实例（探针专用 userData，在 data/artifacts/key-bpm/app/profile），
// 用 CDP 在渲染层 import src/utils/analysis/*.ts，把音频字节从探针自己的本地 HTTP 服务喂进去。
// 它不共享用户的 data/dev，不碰用户正在跑的实例：先探测 9222 与 data/dev，被占用就退出。
//
// 产物只有 data/artifacts/key-bpm/**（.gitignore 已忽略 /data/）。
//
// --from-json 的格式（version 1）：
//   { "version": 1, "sampleRate": 16000,
//     "songs": [ { "name": "song.mp3", "pcmFloat32Base64": "<16 kHz 单声道 Float32 小端字节的 base64>" } ] }
// 这条路线用 tsc 把两个检测器编成 ESM，在 Node 里直接 import 跑，不需要 Electron；适合手上已有一份 PCM 时验证算法。

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve, dirname, extname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import http from 'node:http';
import net from 'node:net';
import { chromium } from 'playwright';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const NODE = process.execPath;
const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const VITE_BIN = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const TSC_BIN = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const ARTIFACT_DIR = join(ROOT, 'data', 'artifacts', 'key-bpm');
const PROBE_APP_DIR = join(ARTIFACT_DIR, 'app');
const COMPILED_DIR = join(ARTIFACT_DIR, 'compiled');
const PROBE_LOCK = join(ARTIFACT_DIR, '.probe.pid');

const SAMPLE_RATE = 16000;
const DEFAULT_DIR = 'D:\\音乐\\歌曲';
const DEFAULT_LIMIT = 20;
const AUDIO_EXTENSIONS = new Set(['.mp3', '.flac', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.wma', '.ape', '.aiff', '.aif', '.alac']);
const CONTENT_TYPES = {
    '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.wav': 'audio/wav', '.m4a': 'audio/mp4',
    '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wma': 'audio/x-ms-wma',
    '.ape': 'audio/x-ape', '.aiff': 'audio/aiff', '.aif': 'audio/aiff', '.alac': 'audio/mp4',
};

const argv = process.argv.slice(2);
const argValue = (name, fallback) => {
    const index = argv.indexOf(`--${name}`);
    return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith('--') ? argv[index + 1] : fallback;
};
const argFlag = (name) => argv.includes(`--${name}`);

const log = (message) => { console.log(message); };
const fail = (message) => { console.error(`[key-bpm] ${message}`); process.exit(1); };
const round1 = (value) => (typeof value === 'number' ? Math.round(value * 10) / 10 : null);
const round3 = (value) => (typeof value === 'number' ? Math.round(value * 1000) / 1000 : null);
const sleep = (ms) => new Promise((resolvePromise) => { setTimeout(resolvePromise, ms); });

const main = async () => {
    if (!existsSync(ELECTRON) && !argValue('from-json', null)) fail('找不到 node_modules/electron/dist/electron.exe，先 npm install。');
    if (!existsSync(VITE_BIN) && !argValue('from-json', null)) fail('找不到 node_modules/vite/bin/vite.js，先 npm install。');

    const fromJson = argValue('from-json', null);
    if (fromJson) {
        await runFromJson(resolve(fromJson));
        return;
    }
    await runWithElectron();
};

// ── 真跑版：vite + Electron + CDP ─────────────────────────────────────────

const runWithElectron = async () => {
    const dir = resolve(argValue('dir', DEFAULT_DIR));
    const limit = Math.max(1, Number(argValue('limit', String(DEFAULT_LIMIT))) || DEFAULT_LIMIT);
    const outPath = resolve(argValue('out', join(ARTIFACT_DIR, 'report.json')));
    const force = argFlag('force');
    const cdpPort = Number(argValue('cdp', '9222')) || 9222;

    if (!existsSync(dir) || !statSync(dir).isDirectory()) fail(`文件夹不存在：${dir}`);

    // 1) 不抢用户的实例：9222 有东西在听，或者 data/dev 刚被开发实例写过，就退出。
    const occupied = await isPortServing(cdpPort);
    if (occupied) {
        fail(`127.0.0.1:${cdpPort} 上已经有调试实例（可能是你正在跑的开发窗）。探针不抢实例，先关掉它，或用 --cdp <端口> 换一个。`);
    }
    const devDataAge = recentDevDataAge();
    if (devDataAge !== null && devDataAge < 120_000 && !force) {
        fail(`data/dev 刚被写过（${Math.round(devDataAge / 1000)} 秒前），开发实例可能正在跑。探针不抢实例；确定要用独立 profile 继续就加 --force。`);
    }
    if (devDataAge !== null && force) log(`[key-bpm] data/dev 最近写过（${Math.round(devDataAge / 1000)} 秒前），--force 继续；探针只用独立 profile。`);
    ensureNoOtherProbe();

    const songs = scanSongs(dir, limit);
    if (songs.length === 0) fail(`文件夹里没有可分析的音频文件：${dir}`);
    log(`[key-bpm] ${dir} 共取 ${songs.length} 首（上限 ${limit}），采样率 ${SAMPLE_RATE} Hz`);
    log(`[key-bpm] 9222 空闲，开始起 vite 与探针专用 Electron …`);

    mkdirSync(ARTIFACT_DIR, { recursive: true });
    writeFileSync(PROBE_LOCK, String(process.pid));

    let viteProcess = null;
    let electronProcess = null;
    let browser = null;
    let fileServer = null;
    const results = [];
    try {
        const vitePort = await pickFreePort(3301);
        fileServer = await startFileServer(songs);
        viteProcess = spawnVite(vitePort);
        await waitForUrl(`http://127.0.0.1:${vitePort}/`, 60_000, 'vite dev server');
        log(`[key-bpm] vite 就绪：http://127.0.0.1:${vitePort}/`);

        electronProcess = spawnProbeElectron(vitePort, cdpPort);
        await waitForUrl(`http://127.0.0.1:${cdpPort}/json/version`, 60_000, 'Electron 调试端口');
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
        const page = await waitForProbePage(browser, vitePort);
        page.setDefaultTimeout(180_000);

        await page.evaluate(async ({ port, sampleRate }) => {
            const base = `http://127.0.0.1:${port}`;
            const tempoModule = await import(`${base}/src/utils/analysis/tempoDetect.ts`);
            const keyModule = await import(`${base}/src/utils/analysis/keyDetect.ts`);
            const toMono = (buffer) => {
                if (buffer.numberOfChannels === 1) return buffer.getChannelData(0);
                const mono = new Float32Array(buffer.length);
                for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
                    const data = buffer.getChannelData(channel);
                    for (let index = 0; index < buffer.length; index += 1) mono[index] += data[index] / buffer.numberOfChannels;
                }
                return mono;
            };
            const decode = async (url) => {
                const response = await fetch(url);
                if (!response.ok) throw new Error(`audio fetch responded ${response.status}`);
                const bytes = await response.arrayBuffer();
                const context = new OfflineAudioContext(1, 1, sampleRate);
                const buffer = await context.decodeAudioData(bytes);
                return { buffer, samples: toMono(buffer) };
            };
            // 诊断用：把 tempoDetect 内部几道门的输入量算出来，判断 null 是「静音/样本太短」还是门槛。
            const envelopeStats = (samples) => {
                const frameSize = Math.round(sampleRate * 0.04);
                const hopSize = Math.round(sampleRate * 0.01);
                const count = Math.floor((samples.length - frameSize) / hopSize) + 1;
                const rms = new Float64Array(count);
                for (let frame = 0; frame < count; frame += 1) {
                    let sum = 0;
                    for (let index = frame * hopSize; index < frame * hopSize + frameSize; index += 1) sum += samples[index] * samples[index];
                    rms[frame] = Math.sqrt(sum / frameSize);
                }
                const level = new Float64Array(count);
                for (let index = 0; index < count; index += 1) level[index] = Math.log(rms[index] + 1e-7);
                const novelty = new Float64Array(count);
                for (let index = 1; index < count; index += 1) novelty[index] = Math.max(0, level[index] - level[index - 1]);
                const prefix = new Float64Array(count + 1);
                for (let index = 0; index < count; index += 1) prefix[index + 1] = prefix[index] + novelty[index];
                const envelope = new Float64Array(count);
                for (let index = 0; index < count; index += 1) {
                    const low = Math.max(0, index - 25);
                    const high = Math.min(count - 1, index + 25);
                    envelope[index] = novelty[index] - (prefix[high + 1] - prefix[low]) / (high - low + 1);
                }
                const maxLag = Math.round(60 / 60 / 0.01);
                const ac = new Float64Array(maxLag + 1);
                for (let lag = 0; lag <= maxLag; lag += 1) {
                    let sum = 0;
                    for (let index = 0; index + lag < count; index += 1) sum += envelope[index] * envelope[index + lag];
                    ac[lag] = count > lag ? sum / (count - lag) : 0;
                }
                const zero = ac[0];
                for (let lag = 0; lag <= maxLag; lag += 1) ac[lag] = zero > 0 ? ac[lag] / zero : 0;
                let bestLag = Math.round(60 / 200 / 0.01);
                for (let lag = bestLag; lag <= maxLag; lag += 1) if (ac[lag] > ac[bestLag]) bestLag = lag;
                return { bestBpm: Math.round(6000 / bestLag) / 10, bestAc: ac[bestLag], acZero: zero, frames: count };
            };
            window.__keyBpmProbe = {
                async analyze(url) {
                    const { buffer, samples } = await decode(url);
                    return {
                        durationSeconds: buffer.duration,
                        tempo: tempoModule.detectTempo(samples, sampleRate),
                        key: keyModule.detectKey(samples, sampleRate),
                    };
                },
                async debugStats(url) {
                    const { samples } = await decode(url);
                    return envelopeStats(samples);
                },
            };
        }, { port: vitePort, sampleRate: SAMPLE_RATE });

        if (argFlag('debug') && songs.length > 0) {
            const stats = await page.evaluate(async ({ url }) => window.__keyBpmProbe.debugStats(url), { url: songs[0].url });
            log(`[key-bpm] 诊断（第一首）：${JSON.stringify(stats)}`);
        }
        for (let index = 0; index < songs.length; index += 1) {
            const song = songs[index];
            const label = relative(dir, song.path);
            const startedAt = Date.now();
            let measured = null;
            let error = null;
            try {
                measured = await page.evaluate(async ({ url }) => {
                    try {
                        return await window.__keyBpmProbe.analyze(url);
                    } catch (failure) {
                        return { error: String(failure && failure.message ? failure.message : failure) };
                    }
                }, { url: song.url });
                if (measured && measured.error) { error = measured.error; measured = null; }
            } catch (failure) {
                error = String(failure && failure.message ? failure.message : failure);
            }
            const item = {
                file: song.path,
                relativePath: label,
                durationSeconds: measured ? round1(measured.durationSeconds) : null,
                bpm: measured && measured.tempo ? measured.tempo.bpm : null,
                bpmConfidence: measured && measured.tempo ? round3(measured.tempo.confidence) : null,
                key: measured && measured.key ? measured.key.key : null,
                camelot: measured && measured.key ? measured.key.camelot : null,
                keyConfidence: measured && measured.key ? round3(measured.key.confidence) : null,
                error,
            };
            results.push(item);
            printRow(index + 1, songs.length, item, Date.now() - startedAt);
        }
    } finally {
        if (browser) await browser.close().catch(() => {});
        killTree(electronProcess);
        killTree(viteProcess);
        if (fileServer) fileServer.close();
        try { rmSync(PROBE_LOCK, { force: true }); } catch { /* ignore */ }
    }

    writeReport({ source: 'audio', dir, outPath, results });
};

const scanSongs = (dir, limit) => {
    const found = [];
    const walk = (current) => {
        let entries;
        try {
            entries = readdirSync(current, { withFileTypes: true });
        } catch (error) {
            console.warn(`[key-bpm] 跳过读不了的目录 ${current}: ${error.message}`);
            return;
        }
        for (const entry of entries) {
            if (entry.name.startsWith('.')) continue;
            const path = join(current, entry.name);
            if (entry.isDirectory()) {
                walk(path);
            } else if (entry.isFile() && AUDIO_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
                found.push(path);
            }
        }
    };
    walk(dir);
    found.sort((left, right) => left.localeCompare(right, 'zh-Hans-CN'));
    return found.slice(0, limit).map((path, index) => ({ path, url: null, index }));
};

const startFileServer = async (songs) => {
    const server = http.createServer((request, response) => {
        const match = /^\/audio\/(\d+)$/.exec(request.url || '');
        const song = match ? songs[Number(match[1])] : null;
        if (!song) {
            response.writeHead(404, { 'access-control-allow-origin': '*' });
            response.end('not found');
            return;
        }
        try {
            const bytes = readFileSync(song.path);
            response.writeHead(200, {
                'content-type': CONTENT_TYPES[extname(song.path).toLowerCase()] || 'application/octet-stream',
                'content-length': bytes.length,
                'access-control-allow-origin': '*',
            });
            response.end(bytes);
        } catch (error) {
            response.writeHead(500, { 'access-control-allow-origin': '*' });
            response.end(String(error.message));
        }
    });
    await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
    const port = server.address().port;
    for (let index = 0; index < songs.length; index += 1) {
        songs[index].url = `http://127.0.0.1:${port}/audio/${index}`;
    }
    log(`[key-bpm] 本地音频服务：http://127.0.0.1:${port}/（只读，只服务本次选的歌）`);
    return server;
};

const spawnVite = (port) => {
    const child = spawn(NODE, [VITE_BIN, '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
        cwd: ROOT,
        env: childEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk) => { lastViteOutput = String(chunk).trim() || lastViteOutput; });
    child.stderr.on('data', (chunk) => { lastViteOutput = String(chunk).trim() || lastViteOutput; });
    return child;
};

let lastViteOutput = '';
let lastElectronOutput = '';

const spawnProbeElectron = (vitePort, cdpPort) => {
    mkdirSync(PROBE_APP_DIR, { recursive: true });
    const entry = join(PROBE_APP_DIR, 'main.cjs');
    writeFileSync(entry, `// 探针专用 Electron 入口：独立 userData，不碰 data/dev，只开一个隐藏窗口给 CDP 用。
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
app.setPath('userData', path.join(__dirname, 'profile'));
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.whenReady().then(() => {
    const win = new BrowserWindow({
        show: false,
        width: 640,
        height: 480,
        webPreferences: { backgroundThrottling: false },
    });
    win.loadURL(process.env.KEY_BPM_PROBE_PAGE_URL);
});
`);
    const child = spawn(ELECTRON, [entry, `--remote-debugging-port=${cdpPort}`], {
        cwd: ROOT,
        env: { ...childEnv(), KEY_BPM_PROBE_PAGE_URL: `http://127.0.0.1:${vitePort}/` },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk) => { lastElectronOutput = String(chunk).trim() || lastElectronOutput; });
    child.stderr.on('data', (chunk) => { lastElectronOutput = String(chunk).trim() || lastElectronOutput; });
    return child;
};

const waitForProbePage = async (browser, vitePort) => {
    const deadline = Date.now() + 60_000;
    for (;;) {
        const pages = browser.contexts().flatMap((context) => context.pages());
        const page = pages.find((candidate) => candidate.url().includes(`:${vitePort}`));
        if (page) return page;
        if (Date.now() > deadline) {
            const urls = pages.map((candidate) => candidate.url()).join(', ');
            throw new Error(`等不到探针窗口加载 vite 页面（现有页面：${urls || '无'}）。electron 输出：${lastElectronOutput.slice(-500)}`);
        }
        await sleep(300);
    }
};

// ── --from-json：不启动 Electron，用 tsc 编出的 CJS 检测器跑已导出的 PCM ──

const runFromJson = async (jsonPath) => {
    if (!existsSync(jsonPath)) fail(`--from-json 文件不存在：${jsonPath}`);
    let payload;
    try {
        payload = JSON.parse(readFileSync(jsonPath, 'utf8'));
    } catch (error) {
        fail(`--from-json 不是合法 JSON：${error.message}`);
    }
    const songs = Array.isArray(payload && payload.songs) ? payload.songs : null;
    if (!songs || songs.length === 0) fail('--from-json 需要 { "version": 1, "sampleRate": 16000, "songs": [...] }');
    const sampleRate = Number(payload.sampleRate) || SAMPLE_RATE;
    const outPath = resolve(argValue('out', join(ARTIFACT_DIR, 'report-from-json.json')));

    log(`[key-bpm] --from-json：${songs.length} 首，采样率 ${sampleRate} Hz；编译检测器 …`);
    const detectors = await compileDetectors();
    const results = [];
    for (let index = 0; index < songs.length; index += 1) {
        const song = songs[index];
        const name = String(song.name || `song-${index + 1}`);
        let item = {
            file: name,
            relativePath: name,
            durationSeconds: null,
            bpm: null,
            bpmConfidence: null,
            key: null,
            camelot: null,
            keyConfidence: null,
            error: null,
        };
        try {
            const samples = decodePcmBase64(song.pcmFloat32Base64, sampleRate);
            item.durationSeconds = round1(samples.length / sampleRate);
            const tempo = detectors.detectTempo(samples, sampleRate);
            const key = detectors.detectKey(samples, sampleRate);
            item.bpm = tempo ? tempo.bpm : null;
            item.bpmConfidence = tempo ? round3(tempo.confidence) : null;
            item.key = key ? key.key : null;
            item.camelot = key ? key.camelot : null;
            item.keyConfidence = key ? round3(key.confidence) : null;
        } catch (error) {
            item.error = String(error && error.message ? error.message : error);
        }
        results.push(item);
        printRow(index + 1, songs.length, item, 0);
    }
    writeReport({ source: 'from-json', dir: jsonPath, outPath, results });
};

const compileDetectors = async () => {
    rmSync(COMPILED_DIR, { recursive: true, force: true });
    mkdirSync(COMPILED_DIR, { recursive: true });
    try {
        // 两个检测器都是自包含的纯函数（没有相对 import），所以编成 ESM 直接动态 import 即可。
        execFileSync(NODE, [
            TSC_BIN,
            join(ROOT, 'src', 'utils', 'analysis', 'tempoDetect.ts'),
            join(ROOT, 'src', 'utils', 'analysis', 'keyDetect.ts'),
            '--outDir', COMPILED_DIR,
            '--ignoreConfig',
            '--module', 'esnext',
            '--moduleResolution', 'bundler',
            '--target', 'es2022',
            '--skipLibCheck',
        ], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
    } catch (error) {
        fail(`tsc 编译检测器失败：${error.stdout || error.stderr || error.message}`);
    }
    const tempoModule = await import(pathToFileURL(join(COMPILED_DIR, 'tempoDetect.js')).href);
    const keyModule = await import(pathToFileURL(join(COMPILED_DIR, 'keyDetect.js')).href);
    return { detectTempo: tempoModule.detectTempo, detectKey: keyModule.detectKey };
};

const decodePcmBase64 = (base64, sampleRate) => {
    if (typeof base64 !== 'string' || base64.length === 0) throw new Error('缺少 pcmFloat32Base64');
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length % 4 !== 0) throw new Error('pcmFloat32Base64 字节数不是 Float32 的整数倍');
    const copy = new Uint8Array(buffer.length);
    copy.set(buffer);
    const samples = new Float32Array(copy.buffer);
    if (samples.length / sampleRate < 1) throw new Error('PCM 不足 1 秒');
    return samples;
};

// ── 共用：输出、报告、进程与端口 ─────────────────────────────────────────

const printRow = (index, total, item, elapsedMs) => {
    const bpm = item.bpm === null ? '  --  ' : `${item.bpm.toFixed(1).padStart(6)}`;
    const keyName = (item.key || '--').padEnd(10);
    const camelot = (item.camelot || '--').padEnd(6);
    const confidence = item.bpmConfidence === null ? ' -- ' : item.bpmConfidence.toFixed(2);
    const keyConfidence = item.keyConfidence === null ? ' -- ' : item.keyConfidence.toFixed(2);
    const seconds = elapsedMs > 0 ? ` ${(elapsedMs / 1000).toFixed(1)}s` : '';
    const name = item.relativePath || item.file;
    const suffix = item.error ? `  ERROR: ${item.error}` : '';
    log(`[${String(index).padStart(2)}/${total}] ${bpm} BPM  ${keyName} ${camelot}  bpmConf ${confidence}  keyConf ${keyConfidence}${seconds}  ${name}${suffix}`);
};

const writeReport = ({ source, dir, outPath, results }) => {
    mkdirSync(dirname(outPath), { recursive: true });
    const report = {
        generatedAt: new Date().toISOString(),
        tool: 'dev/align/key-bpm-probe.mjs',
        source,
        dir,
        sampleRate: SAMPLE_RATE,
        count: results.length,
        failed: results.filter((item) => item.error).length,
        results,
    };
    writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
    log(`[key-bpm] 报告已写入 ${outPath}`);
    const usable = results.filter((item) => item.bpm !== null || item.key !== null).length;
    log(`[key-bpm] 完成：${usable}/${results.length} 首出了结果，${report.failed} 首失败。`);
};

const childEnv = () => {
    // 本会话跑在 Electron 里：这些变量会把子进程变成「Node 模式」，拿不到 app/BrowserWindow。
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_NO_ATTACH_CONSOLE;
    delete env.NODE_OPTIONS;
    return env;
};

const killTree = (child) => {
    if (!child || child.killed) return;
    try {
        if (process.platform === 'win32') {
            spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
        } else {
            child.kill('SIGKILL');
        }
    } catch { /* ignore */ }
};

const isPortServing = async (port) => {
    try {
        const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(900) });
        return response.ok;
    } catch {
        return false;
    }
};

/** data/dev（开发实例的 userData）最近被写过多久，毫秒；没写过或目录不存在返回 null。 */
const recentDevDataAge = () => {
    const candidates = [
        join(ROOT, 'data', 'dev', 'config.json'),
        join(ROOT, 'data', 'dev', 'session', 'Preferences'),
    ];
    let newest = null;
    for (const path of candidates) {
        try {
            const age = Date.now() - statSync(path).mtimeMs;
            if (newest === null || age < newest) newest = age;
        } catch { /* missing */ }
    }
    return newest;
};

const ensureNoOtherProbe = () => {
    try {
        const pid = Number(readFileSync(PROBE_LOCK, 'utf8').trim());
        if (!Number.isFinite(pid) || pid === process.pid) return;
        process.kill(pid, 0);
        fail(`已经有一个探针在跑（pid ${pid}）。等它结束，或删掉 ${PROBE_LOCK} 再跑。`);
    } catch (error) {
        if (error && error.code === 'EPERM') fail('已经有一个探针在跑（没有权限确认，但锁文件在）。');
    }
};

const waitForUrl = async (url, timeoutMs, what) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
            if (response.ok) return;
        } catch { /* not yet */ }
        if (Date.now() > deadline) {
            const detail = what.includes('Electron') ? lastElectronOutput.slice(-500) : lastViteOutput.slice(-500);
            throw new Error(`等不到 ${what}（${url}）${detail ? `：${detail}` : ''}`);
        }
        await sleep(300);
    }
};

const pickFreePort = async (start) => {
    for (let port = start; port < start + 40; port += 1) {
        if (await isPortFree(port)) return port;
    }
    fail(`找不到空闲端口（${start}–${start + 39} 都被占用）`);
    return start;
};

const isPortFree = (port) => new Promise((resolvePromise) => {
    const probe = net.createServer();
    probe.once('error', () => resolvePromise(false));
    probe.once('listening', () => probe.close(() => resolvePromise(true)));
    probe.listen(port, '127.0.0.1');
});

main().catch((error) => {
    console.error('[key-bpm] 失败：', error && error.stack ? error.stack : error);
    process.exitCode = 1;
});
