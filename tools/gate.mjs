#!/usr/bin/env node
/**
 * 每日门 / 全量门。
 *
 *   node tools/gate.mjs --check            现在这台机器、这棵树能不能跑
 *   node tools/gate.mjs --check --clean    顺手清掉上一轮的残留（dev server、Electron、旧产物）
 *   node tools/gate.mjs --daily            每天收工后跑的一轮，约 15 分钟
 *   node tools/gate.mjs --full             交付/发布前的一轮，约 30 分钟
 *   node tools/gate.mjs --full --twice     e2e 连跑两遍，看有没有偶发
 *   node tools/gate.mjs --plan             只打印会跑什么，不碰任何东西
 *
 * 退出码：0 全绿 / 1 有门红了 / 2 环境不干净，没有开跑 / 3 脚本自己出错。
 *
 * 为什么要有这个脚本，而不是背一串 npm run：
 *   - 干净。playwright.config.ts 的 webServer 是 reuseExistingServer: true，4173 上如果还挂着
 *     上一轮（或另一个会话）的 dev server，Playwright 会直接复用它，而 webServer.command 里那几个
 *     环境变量（VITE_LIBRARY_INITIAL_SUITE=bravais、VITE_SKIP_STARTUP_EXPERIENCE=false、
 *     FOLIA_DEV_BUILD_KIND=official）根本不会生效。测试就悄悄地跑在另一套环境里。
 *   - 有顺序。先花 40 秒的 tsc，再花 1 分半的单元，再花 6 分钟的组件，最后才是 6 分钟的整窗。
 *   - 有记录。每一门退出码、耗时、日志尾部落盘，跑完一张表，git 状态一起记下来。
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
// 日志放在仓库外面：写进 .tmp/ 也在 vite 的监视线里，跑测试时往里写文件会让页面整页重载，
// 正在跑的用例当场失去 DOM（2026-11-16 就有一次 .tmp/capsule-css-preview.html 被改，探针页被刷掉）。
const RUNS = path.join(os.tmpdir(), 'folia-test-gates');
const LOCK = path.join(RUNS, 'running.lock');
const PERF_LOCK = path.join(os.tmpdir(), 'folia-perf-measuring.lock');

const args = process.argv.slice(2);
const has = name => args.includes(name);
const valueOf = (name, fallback) => {
    const eq = args.find(a => a.startsWith(`${name}=`));
    if (eq) return eq.slice(name.length + 1);
    const index = args.indexOf(name);
    if (index >= 0 && args[index + 1] && !args[index + 1].startsWith('--')) return args[index + 1];
    return fallback;
};

const MODE = has('--daily') ? 'daily' : has('--full') ? 'full' : 'check';
const CLEAN = has('--clean');
const DRY = has('--dry-run');
const TWICE = has('--twice');
const KEEP = Number(valueOf('--keep', '10'));
// --only typecheck,offline：只跑其中几门（红了单跑用）。--force：环境不干净也开跑，只用于查工具本身。
const ONLY = valueOf('--only', '')
    .split(',')
    .map(id => id.trim())
    .filter(Boolean);
const FORCE = has('--force');
// 静默看门狗：测试跑完但 runner 不肯退出时（Playwright 的 dev server 常这么干），
// 多久没有新输出就认定它卡住了。默认 5 分钟，--idle <分钟> 可调。
const IDLE_MIN = Number(valueOf('--idle', '5')) || 5;
const IDLE_MS = IDLE_MIN * 60_000;

/** 当前正在跑的那一门（Ctrl+C 时要结束它）。 */
let RUNNING = null;
/** 起 dev server 之前就在跑的 vite/esbuild pid，跑完只收这之后新冒出来的（见 startDevServer）。 */
let BEFORE_SERVER = null;

const C = process.stdout.isTTY
    ? { gray: '\x1b[90m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', bold: '\x1b[1m', off: '\x1b[0m' }
    : { gray: '', red: '', green: '', yellow: '', bold: '', off: '' };

const say = line => process.stdout.write(`${line}\n`);
const rule = title => say(`\n${C.bold}── ${title}${C.off}`);

// ---------------------------------------------------------------- 机器上的事实

function run(file, argv, options = {}) {
    const result = spawnSync(file, argv, {
        cwd: REPO,
        encoding: 'utf8',
        windowsHide: true,
        ...options,
    });
    return {
        code: result.status ?? (result.error ? -1 : 0),
        out: (result.stdout || '').trim(),
        err: (result.stderr || '').trim(),
        error: result.error,
    };
}

function powershell(script) {
    return run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script]);
}

function machineProcesses() {
    const script =
        "Get-CimInstance Win32_Process -Filter \"Name='electron.exe' OR Name='node.exe' OR Name='chrome.exe' " +
        "OR Name='esbuild.exe' OR Name='vite.exe'\" | " +
        'Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress -Depth 2';
    const r = powershell(script);
    if (r.code !== 0) return { ok: false, list: [], why: r.err || r.out || 'powershell failed' };
    const raw = r.out.trim();
    if (!raw) return { ok: true, list: [], why: '' };
    try {
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        return { ok: true, list: list.filter(Boolean), why: '' };
    } catch (error) {
        return { ok: false, list: [], why: `powershell returned something not JSON: ${error.message}` };
    }
}

/** 进程的命令行里出现本仓库路径，才算「我们这棵树的」。别去杀别人的项目。 */
function belongsToRepo(text, repo = REPO) {
    if (!text) return false;
    const haystack = text.toLowerCase().replace(/\\/g, '/');
    const needle = repo.toLowerCase().replace(/\\/g, '/');
    return haystack.includes(needle);
}

function ancestorsOf(pid, list) {
    const byPid = new Map(list.map(p => [p.ProcessId, p]));
    const chain = new Set([pid]);
    let cursor = byPid.get(pid);
    for (let depth = 0; cursor && depth < 40; depth += 1) {
        const parent = byPid.get(cursor.ParentProcessId);
        if (!parent) break;
        chain.add(parent.ProcessId);
        cursor = parent;
    }
    return chain;
}

/** 本仓库的 dev server / Electron / 测试进程。排除自己与自己的祖先（否则会把自己挂掉）。 */
function strayProcesses() {
    const { ok, list, why } = machineProcesses();
    if (!ok) return { ok: false, strays: [], why };
    const mine = ancestorsOf(process.pid, list);
    const strays = list.filter(p => {
        if (!p || mine.has(p.ProcessId)) return false;
        if (!belongsToRepo(p.CommandLine)) return false;
        const name = String(p.Name || '').toLowerCase();
        const cmd = String(p.CommandLine || '');
        if (name === 'electron.exe') return true;
        if (name === 'esbuild.exe' || name === 'vite.exe') return true;
        if (name === 'node.exe') return /vite|vitest|playwright|webpack|rollup|esbuild|run\.mjs|run-desktop/i.test(cmd);
        return false;
    });
    return { ok: true, strays, why: '' };
}

function portFree(port) {
    return new Promise(resolve => {
        const server = net.createServer();
        server.once('error', error => resolve({ free: false, code: error.code }));
        server.once('listening', () => server.close(() => resolve({ free: true })));
        server.listen(port, '127.0.0.1');
    });
}

function portOwner(port) {
    const r = powershell(
        `$c = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ` +
        'Select-Object -First 1; if ($c) { $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue; ' +
        'if ($p) { "{0}|{1}" -f $p.Id, $p.ProcessName } }'
    );
    return r.code === 0 && r.out.trim() ? r.out.trim() : '';
}

function browserPath() {
    const candidates = [
        process.env.PLAYWRIGHT_BROWSERS_PATH,
        path.join(REPO, '.runtime', 'pw-browsers'),
        path.join(REPO, '.runtime', 'ms-playwright'),
        path.join(process.env.LOCALAPPDATA || '', 'ms-playwright'),
    ].filter(Boolean);
    for (const dir of candidates) {
        if (!fs.existsSync(dir)) continue;
        const entries = fs.readdirSync(dir).filter(name => /^(chromium|chromium_headless_shell)-\d+$/.test(name));
        if (entries.length) return { dir, entries };
    }
    return null;
}

function runtimeNode() {
    const candidate = path.join(REPO, '.runtime', 'node', 'node.exe');
    return fs.existsSync(candidate) ? path.dirname(candidate) : '';
}

function gitState() {
    const commit = run('git', ['rev-parse', '--short', 'HEAD']);
    const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
    const status = run('git', ['status', '--porcelain']);
    const lines = status.out ? status.out.split(/\r?\n/).filter(Boolean) : [];
    return {
        commit: commit.out || '?',
        branch: branch.out || '?',
        dirty: lines.length,
        changed: lines.slice(0, 12),
    };
}

function perfRunning() {
    try {
        const raw = fs.readFileSync(PERF_LOCK, 'utf8');
        const lock = JSON.parse(raw);
        if (!lock || !lock.pid) return null;
        try {
            process.kill(lock.pid, 0);
            return lock;
        } catch (error) {
            return error.code === 'EPERM' ? lock : null;
        }
    } catch {
        return null;
    }
}

// ---------------------------------------------------------------- 清理

function killPid(pid) {
    if (DRY) return true;
    const r = powershell(`Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue`);
    return r.code === 0;
}

/**
 * 连同子孙一起结束。cmd.exe 接到 SIGTERM 只死自己，Playwright 和它起的 dev server 会留在那儿，
 * 这不是「跑完了」该有的样子：端口占着、下一次门就得先清理。
 */
function killTree(pid) {
    if (DRY || !pid) return;
    spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `taskkill /pid ${pid} /T /F`], {
        windowsHide: true,
        stdio: 'ignore',
    });
}

/** 测试门跑完把自己起的 dev server 收掉。4173 是这个仓库的约定端口，门一结束就该空着。 */
async function releasePort(port) {
    const state = await portFree(port);
    if (state.free) return;
    const owner = portOwner(port);
    const pid = Number(owner.split('|')[0]);
    const name = owner.split('|')[1] || '?';
    if (!pid) return;
    say(`  ${C.gray}收掉 ${port} 上残留的 ${name} pid ${pid}${C.off}`);
    killTree(pid);
    await sleep(800);
}

/**
 * 由门自己先起 dev server，Playwright 那边就只会「复用」它。
 *
 * 2026-11-16 三次干净起跑都吊在最后一条用例之后：用例全过了、截图也写了，runner 就是不退出、
 * 也不再输出。同一批用例把输出重定向到文件、4173 上已经有一个 dev server 时，4.4 分钟就跑完了。
 * 差别就在 webServer：让 Playwright 自己拉起 cross-env → vite 这串子进程之后，它在收尾时等不到
 * 整个进程树退出。所以先由门起服务（进程树归门管），跑完由 releasePort 收掉。
 */
const DEV_SERVER_ARGV = [
    'cross-env',
    'VITE_LIBRARY_INITIAL_SUITE=bravais',
    'VITE_SKIP_STARTUP_EXPERIENCE=false',
    'FOLIA_DEV_BUILD_KIND=official',
    'npm',
    'run',
    'dev',
    '--',
    '--host',
    '127.0.0.1',
    '--port',
    '4173',
    '--strictPort',
];

async function startDevServer(logDir) {
    const already = await portFree(4173);
    if (!already.free) {
        say(`  ${C.gray}4173 上已经有 dev server，直接复用${C.off}`);
        return null;
    }
    // 2026-11-18 实测：`killTree(serverPid)` 只杀到 cmd.exe 那一层时，vite 这个孙进程会被重新挂到
    // 别的父进程下继续活着（门结束后它还在，下一次 --check 就报「还有本仓库的进程在跑」）。所以先记下
    // 起服务之前就在跑的 vite/esbuild，跑完只收「这之后冒出来的」那些，别人的 dev server 不碰。
    BEFORE_SERVER = new Set(viteProcessIds());
    const logFile = path.join(logDir, 'dev-server.log');
    const logFd = fs.openSync(logFile, 'a');
    say(`  ${C.gray}起 dev server（日志 dev-server.log）${C.off}`);
    const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', DEV_SERVER_ARGV.join(' ')], {
        cwd: REPO,
        env: gateEnvironment(),
        windowsHide: true,
        stdio: ['ignore', logFd, logFd],
    });
    try {
        fs.closeSync(logFd);
    } catch {
        /* 已经关了 */
    }
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
        const state = await portFree(4173);
        if (!state.free) return child.pid;
        if (child.exitCode !== null) break;
        await sleep(500);
    }
    say(`  ${C.red}dev server 没起来，看 ${path.relative(REPO, logFile)}${C.off}`);
    killTree(child.pid);
    return -1;
}

/** 本仓库里所有 vite/esbuild 进程的 pid（含被重新挂到别人名下的孤儿）。 */
function viteProcessIds() {
    const { ok, list } = machineProcesses();
    if (!ok) return [];
    return list
        .filter(p => p && belongsToRepo(p.CommandLine))
        .filter(p => /vite|esbuild/i.test(`${p.CommandLine}`))
        .map(p => Number(p.ProcessId))
        .filter(Boolean);
}

/** 收掉门自己起的 dev server 遗留：跑完之后才出现的 vite/esbuild 都是这一轮留下的。 */
async function sweepOwnServer() {
    if (DRY || !BEFORE_SERVER) return;
    const leftovers = viteProcessIds().filter(pid => !BEFORE_SERVER.has(pid));
    if (!leftovers.length) return;
    say(`  ${C.gray}收掉 dev server 留下的 ${leftovers.length} 个进程${C.off}`);
    for (const pid of leftovers) killTree(pid);
    await sleep(600);
}


function removeArtifacts() {
    const targets = ['test-results', 'playwright-report'];
    for (const name of targets) {
        const full = path.join(REPO, name);
        if (!fs.existsSync(full)) continue;
        if (DRY) {
            say(`  ${C.gray}（dry run）会删 ${name}/${C.off}`);
            continue;
        }
        fs.rmSync(full, { recursive: true, force: true });
        say(`  删掉 ${name}/`);
    }
}

async function clean(check) {
    rule('清理');
    let changed = false;

    const { ok, strays, why } = strayProcesses();
    if (!ok) {
        say(`  ${C.yellow}读不到进程列表：${why}${C.off}`);
    } else if (!strays.length) {
        say('  没有本仓库的 dev server / Electron / 测试进程在跑');
    } else {
        for (const p of strays) {
            const cmd = String(p.CommandLine || '').replace(/\s+/g, ' ').slice(0, 110);
            say(`  ${DRY ? '会结束' : '结束'} ${p.Name} pid ${p.ProcessId}  ${C.gray}${cmd}${C.off}`);
            killPid(p.ProcessId, p.Name);
            changed = true;
        }
        if (!DRY) await sleep(1200);
    }

    for (const port of check.ports.filter(p => !p.free)) {
        const owner = portOwner(port.port);
        const pid = Number(owner.split('|')[0]);
        const name = owner.split('|')[1] || '?';
        if (pid && !(DRY === false && pid === process.pid)) {
            say(`  ${port.port} 被 ${name} pid ${pid} 占着 —— ${DRY ? '会' : ''}结束它`);
            killPid(pid, name);
            changed = true;
        }
    }
    if (!DRY) await sleep(600);

    removeArtifacts();
    return changed;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---------------------------------------------------------------- 预检

async function inspect() {
    const report = { problems: [], warnings: [], facts: {} };

    const nodeVersion = run(process.execPath, ['--version']).out;
    report.facts.node = nodeVersion || '?';
    report.facts.repo = REPO;

    if (process.platform !== 'win32') {
        report.problems.push('这套门是 Windows 专用的（Playwright 与 dev/perf 都只在 Windows 上跑过）。');
    }
    if (!fs.existsSync(path.join(REPO, 'node_modules'))) {
        report.problems.push('没有 node_modules，先 npm ci。');
    }
    if (!fs.existsSync(path.join(REPO, 'dev-probe.html'))) {
        report.problems.push('缺少 dev-probe.html：组件测试要把 baseURL 指到它（playwright.config.ts 的 components project）。');
    }

    const browsers = browserPath();
    report.facts.browsers = browsers ? `${browsers.dir}（${browsers.entries.join(', ')}）` : '没找到';
    if (!browsers) {
        report.problems.push(
            '没找到 Playwright 浏览器。跑 npx playwright install chromium，或把 PLAYWRIGHT_BROWSERS_PATH 指到 .runtime/pw-browsers。'
        );
    }

    const git = gitState();
    report.facts.git = `${git.commit}（${git.branch}），${git.dirty} 个未提交改动`;
    if (git.dirty) {
        report.warnings.push(
            `工作区有 ${git.dirty} 个未提交改动：门量的是这棵树，不是提交。收工跑门可以，交付报告里要写清楚。`
        );
    }

    const perf = perfRunning();
    if (perf) report.problems.push(`另一个性能测量正在跑（pid ${perf.pid}，${perf.what || '?'}）。等它结束。`);

    if (fs.existsSync(LOCK)) {
        try {
            const other = JSON.parse(fs.readFileSync(LOCK, 'utf8'));
            if (other.pid && other.pid !== process.pid) {
                try {
                    process.kill(other.pid, 0);
                    report.problems.push(`另一个门正在跑（pid ${other.pid}）。等它结束。`);
                } catch {
                    /* 死锁，忽略 */
                }
            }
        } catch {
            /* 坏文件，忽略 */
        }
    }

    const ports = [];
    for (const port of [4173, 3000, 5173, 9230]) {
        const state = await portFree(port);
        ports.push({ port, ...state, owner: state.free ? '' : portOwner(port) });
    }
    report.facts.ports = ports;
    for (const entry of ports) {
        if (entry.free) continue;
        const why = {
            4173: 'Playwright 的 webServer 在这儿，它会复用现成的服务，而 webServer.command 里的环境变量不会生效',
            3000: 'npm run dev / dev:electron 的 vite',
            5173: '另一个 vite 的默认端口',
            9230: '调试端口',
        }[entry.port] || '被占用';
        report.problems.push(`127.0.0.1:${entry.port} 有人听着（${entry.owner || '未知'}）—— ${why}。--clean 会清掉。`);
    }

    const { ok, strays, why } = strayProcesses();
    report.facts.strays = ok ? strays.length : '读不到';
    if (!ok) {
        report.warnings.push(`读不到进程列表（${why}），--clean 帮不上忙。`);
    } else if (strays.length) {
        report.problems.push(
            `还有 ${strays.length} 个本仓库的进程在跑（dev server / Electron / 测试）。--clean 会结束它们。`
        );
    }

    const disk = run('powershell.exe', [
        '-NoProfile',
        '-Command',
        `$d = Get-PSDrive -Name ([System.IO.Path]::GetPathRoot('${REPO.replace(/'/g, "''")}').TrimEnd('\\').TrimEnd(':')); [math]::Round($d.Free/1GB,1)`,
    ]);
    report.facts.diskFreeGb = disk.out || '?';
    if (Number(disk.out) > 0 && Number(disk.out) < 5) {
        report.problems.push(`仓库所在盘只剩 ${disk.out} GB。`);
    }

    report.ready = report.problems.length === 0;
    return report;
}

function printInspection(report) {
    say(`${C.bold}环境${C.off}`);
    say(`  node        ${report.facts.node}`);
    say(`  仓库        ${report.facts.repo}`);
    say(`  提交        ${report.facts.git}`);
    say(`  浏览器      ${report.facts.browsers}`);
    say(`  剩余空间    ${report.facts.diskFreeGb} GB`);
    say(`  端口        ${report.facts.ports.map(p => `${p.port}${p.free ? '空' : '占'}`).join('  ')}`);
    say(`  自仓库进程  ${report.facts.strays}`);

    if (report.problems.length) {
        say(`\n${C.red}还不能跑（${report.problems.length} 条）${C.off}`);
        for (const line of report.problems) say(`  · ${line}`);
    }
    if (report.warnings.length) {
        say(`\n${C.yellow}提醒（${report.warnings.length} 条）${C.off}`);
        for (const line of report.warnings) say(`  · ${line}`);
    }
    say('');
    if (report.ready) say(`${C.green}可以跑。${C.off}`);
}

// ---------------------------------------------------------------- 门

const GATES = {
    typecheck: { args: ['run', 'typecheck'], what: '全仓 tsc', minutes: 0.8, timeout: 8 * 60_000 },
    unit: { args: ['run', 'test:unit'], what: '单元（vitest）', minutes: 1.8, timeout: 12 * 60_000 },
    dedicatus: { args: ['run', 'dedicatus'], what: '架构不变量', minutes: 0.5, timeout: 5 * 60_000 },
    offline: { cmd: 'node', args: ['tools/check-offline.mjs', '--summary'], what: '出网契约', minutes: 0.2, timeout: 5 * 60_000 },
    glass: { cmd: 'node', args: ['tools/check-glass.mjs'], what: '玻璃材质的写法（只拦新增）', minutes: 0.1, timeout: 2 * 60_000 },
    release: { cmd: 'node', args: ['tools/check-release-layout.mjs'], what: '发布契约（单一 origin / 单一数据根 / data 不进包）', minutes: 0.2, timeout: 2 * 60_000 },
    component: { args: ['run', 'test:component'], what: '组件（Playwright mount）', minutes: 6, timeout: 20 * 60_000 },
    e2e: { args: ['run', 'test:ui', '--', '--project=e2e'], what: '整窗 e2e', minutes: 6.5, timeout: 25 * 60_000 },
    // 全量才有
    build: { args: ['run', 'build'], what: '生产构建（渲染层能不能打包）', minutes: 2, timeout: 15 * 60_000 },
    boundary: { cmd: 'node', args: ['tools/check-core-boundary.mjs'], what: 'core 层边界', minutes: 0.2, timeout: 5 * 60_000 },
    codemap: { args: ['run', 'codemap:check'], what: '代码地图与源码是否对得上', minutes: 0.3, timeout: 5 * 60_000 },
    lint: { args: ['run', 'lint'], what: 'eslint', minutes: 1.5, timeout: 12 * 60_000 },
};

/** 每日门：从便宜到贵。全量门在它前后各加几门。 */
const ORDER = {
    daily: ['typecheck', 'unit', 'dedicatus', 'offline', 'glass', 'component', 'e2e'],
    full: ['typecheck', 'unit', 'dedicatus', 'offline', 'release', 'boundary', 'codemap', 'glass', 'component', 'e2e', 'build', 'lint'],
};

function plan(mode) {
    const ids = ORDER[mode] || ORDER.daily;
    const chosen = ONLY.length ? ONLY : ids;
    const list = chosen.map(id => {
        const gate = GATES[id];
        if (!gate) {
            throw new Error(`不认识的门：${id}（可选：${Object.keys(GATES).join(', ')}）`);
        }
        return { id, ...gate };
    });
    if (mode === 'full' && TWICE) list.push({ id: 'e2e (第二遍)', args: GATES.e2e.args, what: '整窗 e2e，看偶发', minutes: GATES.e2e.minutes, timeout: GATES.e2e.timeout });
    const minutes = list.reduce((sum, gate) => sum + gate.minutes, 0);
    return { list, minutes };
}

function gateEnvironment() {
    const env = { ...process.env };
    // Windows 的环境变量名大小写不固定（通常是 Path）：写成 env.PATH 会另起一个键，
    // 真的那个原封不动传下去，于是子进程的 PATH 变成 "<node>;<.bin>;undefined"，
    // git 之类的工具全找不到（2026-11-16 dedicatus 的单测因此报 spawnSync git ENOENT）。
    const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH') || 'PATH';
    const dir = runtimeNode();
    if (dir) env[pathKey] = `${dir};${path.join(REPO, 'node_modules', '.bin')};${env[pathKey] || ''}`;
    const browsersKey = Object.keys(env).find(key => key.toUpperCase() === 'PLAYWRIGHT_BROWSERS_PATH');
    const browsers = browserPath();
    if (browsers && !(browsersKey && env[browsersKey])) env[browsersKey || 'PLAYWRIGHT_BROWSERS_PATH'] = browsers.dir;
    return env;
}

/**
 * npm 是个 .cmd，Node 20 之后不能直接 spawn（EINVAL），只能交给 cmd.exe。
 * 交给 cmd 时不要再自己加引号：Node 会把整个参数包一层引号，里面的引号就成了字面量。
 * 所以走 PATH 里的 npm（gateEnvironment 已经把 .runtime/node 放到最前面），
 * 代价是门的参数里不能有空格——真有就早点报错，别拼出一条看着对其实不对的命令行。
 */
function commandOf(spec) {
    if (spec.cmd) return { file: spec.cmd, argv: spec.args };
    const spaced = spec.args.find(token => /\s/.test(token));
    if (spaced) throw new Error(`门的参数不能带空格（${spaced}）`);
    return { file: process.env.ComSpec || 'cmd.exe', argv: ['/d', '/s', '/c', ['npm', ...spec.args].join(' ')] };
}

function runGate(spec, logDir) {
    const started = Date.now();
    const { file, argv } = commandOf(spec);
    const logFile = path.join(logDir, `${spec.id.replace(/[^a-z0-9-]+/gi, '-')}.log`);

    return new Promise(resolve => {
        let tail = '';
        // 子进程直接写日志文件，不再经过管道。管道会让「谁在等谁」变成一个谜：
        // 2026-11-16 两次干净起跑的组件层都吊在最后一条用例之后，把输出改成写文件就 4.4 分钟跑完了。
        // 所以：子进程拿到的是文件句柄，主机这边再按大小增量读出来打印——被 Ctrl+C 或超时强杀时，
        // 已经写下的部分也还在盘上。
        const logFd = fs.openSync(logFile, 'a');
        let readFrom = 0;
        const child = spawn(file, argv, {
            cwd: REPO,
            env: gateEnvironment(),
            windowsHide: true,
            stdio: ['inherit', logFd, logFd],
        });
        RUNNING = child;
        let lastOutput = Date.now();
        const pump = () => {
            let stat;
            try {
                stat = fs.statSync(logFile);
            } catch {
                return;
            }
            if (stat.size <= readFrom) return;
            const fd = fs.openSync(logFile, 'r');
            const length = stat.size - readFrom;
            const buffer = Buffer.alloc(length);
            fs.readSync(fd, buffer, 0, length, readFrom);
            fs.closeSync(fd);
            readFrom = stat.size;
            lastOutput = Date.now();
            const text = buffer.toString();
            process.stdout.write(text);
            tail = (tail + text).slice(-8000);
        };
        const pumpTimer = setInterval(pump, 400);

        // 'close' 要等所有 stdio 关掉，而 Playwright 的 webServer 会把管道继承下去：
        // 只要那个 dev server 还活着，'close' 就永远不来，门就吊死在这儿（2026-11-16 卡了 25 分钟）。
        // 所以以 'exit' 为准，给 4 秒让管道自己收尾，然后就走；剩下的进程交给 releasePort。
        let settled = false;
        let exitCode = null;
        let graceTimer = null;
        let timer = null;
        const finish = code => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            if (graceTimer) clearTimeout(graceTimer);
            clearInterval(watchdog);
            clearInterval(pumpTimer);
            pump();
            try {
                fs.closeSync(logFd);
            } catch {
                /* 已经关了 */
            }
            RUNNING = null;
            const seconds = Math.round((Date.now() - started) / 1000);
            resolve({ id: spec.id, code: code ?? -1, seconds, log: logFile, tail });
        };

        // 2026-11-16 两次干净起跑的组件层都吊在最后一条用例之后：用例全过了，runner 就是不退出，
        // 输出也停了。这种情况按红处理，并写明「跑完了但没退出」，别让人以为是测试挂了。
        const watchdog = setInterval(() => {
            if (settled) return;
            if (Date.now() - lastOutput < IDLE_MS) return;
            const note = `[gate] 已经 ${IDLE_MIN} 分钟没有任何输出：用例多半跑完了，但 runner 没有退出（Playwright 的 dev server 还活着）。连同它一起结束，这一门按红处理。`;
            tail = (tail + `\n${note}\n`).slice(-8000);
            say(`\n${C.red}${note}${C.off}`);
            killTree(child.pid);
            setTimeout(() => finish(-1), 3000);
        }, 15_000);

        timer = setTimeout(() => {
            say(`\n${C.red}超过 ${Math.round(spec.timeout / 60000)} 分钟，连同它起的 dev server 一起结束${C.off}`);
            killTree(child.pid);
            setTimeout(() => finish(-1), 3000);
        }, spec.timeout);

        child.on('exit', code => {
            exitCode = code;
            graceTimer = setTimeout(() => finish(exitCode), 4000);
        });
        child.on('close', code => finish(code ?? exitCode));
        child.on('error', error => {
            tail = (tail + `\n起不来：${error.message}\n`).slice(-8000);
            say(`\n${C.red}起不来：${error.message}${C.off}`);
            finish(-1);
        });
    });
}

/** 只留最近 KEEP 轮。.tmp 不进 git，但一轮 e2e 的日志也有几百 KB，堆着没意义。 */
function prune() {
    if (!Number.isFinite(KEEP) || KEEP <= 0) return;
    let runs;
    try {
        runs = fs
            .readdirSync(RUNS, { withFileTypes: true })
            .filter(entry => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}T/.test(entry.name))
            .map(entry => entry.name)
            .sort();
    } catch {
        return;
    }
    for (const name of runs.slice(0, Math.max(0, runs.length - KEEP))) {
        try {
            fs.rmSync(path.join(RUNS, name), { recursive: true, force: true });
        } catch {
            /* 删不掉就算了，不影响结果 */
        }
    }
}

/** 从输出里抠一句「多少过多少失败」，用于最后的表。 */
function verdictOf(text) {
    const patterns = [
        /Tests\s+(\d+) passed(?:\s*\|\s*(\d+) skipped)?(?:\s*\|\s*(\d+) failed)?/i,
        /(\d+) passed\s*\(([^)]+)\)[^\n]*?(?:(\d+) failed)?/i,
        /(\d+) passed(?:\s*\((\d+(?:\.\d+)?m)\))?/i,
        /新问题\s*(\d+)\s*条/,
        /出网能力命中\s*(\d+)\s*处/,
    ];
    for (const re of patterns) {
        const hit = text.match(re);
        if (hit) return hit.slice(0, 4).filter(Boolean).join(' / ');
    }
    return '';
}

function tailOf(text, lines = 12) {
    const kept = text.split(/\r?\n/).filter(line => line.trim()).slice(-lines);
    return kept.join('\n');
}

// ---------------------------------------------------------------- 主流程

async function main() {
    const { list, minutes } = plan(MODE === 'check' ? 'daily' : MODE);

    if (has('--plan')) {
        say(`${C.bold}${MODE === 'check' ? '每日门' : MODE === 'full' ? '全量门' : '门'}${C.off}：${list.length} 步，约 ${Math.round(minutes)} 分钟`);
        for (const gate of list) say(`  · ${gate.id.padEnd(10)} ${gate.what}`);
        say('\n先跑 --check 看环境；跑之前 --check --clean 把上一轮清干净。');
        return 0;
    }

    say(`${C.bold}测试门${C.off} ${new Date().toLocaleString()}  ${C.gray}${REPO}${C.off}`);

    // 清理要拿端口占用者，所以先看一眼，再清，再正式看一眼。
    if (CLEAN) {
        const before = await inspect();
        await clean({ ports: before.facts.ports });
    }

    const report = await inspect();
    printInspection(report);

    if (has('--json')) {
        say(JSON.stringify({ mode: MODE, ...report }, null, 2));
    }

    if (!report.ready) {
        if (!FORCE) {
            say(`\n${C.red}没有开跑${C.off}。先把上面几条处理掉${CLEAN ? '' : '，或者加 --clean 让脚本清'}。`);
            return 2;
        }
        say(`\n${C.yellow}--force：环境不干净，照跑。这个结果不能当每日/全量的结论。${C.off}`);
    }
    if (MODE === 'check') {
        if (has('--plan-soon')) say('');
        return 0;
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const logDir = path.join(RUNS, stamp);
    fs.mkdirSync(logDir, { recursive: true });
    fs.writeFileSync(LOCK, JSON.stringify({ pid: process.pid, mode: MODE, startedAt: new Date().toISOString() }));
    // Ctrl+C 的时候别把 Playwright 与它的 dev server 留在后台：结束当前门、拆锁、退出 130。
    const interrupt = () => {
        say(`\n${C.yellow}收到中断，结束正在跑的门……${C.off}`);
        if (RUNNING) killTree(RUNNING.pid);
        try {
            fs.unlinkSync(LOCK);
        } catch {
            /* 已经没了 */
        }
        setTimeout(() => process.exit(130), 3000).unref();
    };
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);

    const results = [];
    const gitBefore = gitState();
    try {
        for (const gate of list) {
            rule(`${gate.id} —— ${gate.what}`);
            const needsServer = /^(component|e2e)/.test(gate.id);
            // 由门自己起 dev server：Playwright 只复用，收尾就不会吊在它拉起的进程树上。
            const serverPid = needsServer ? await startDevServer(logDir) : null;
            if (needsServer && serverPid === -1) {
                results.push({ id: gate.id, code: -1, seconds: 0, log: '', tail: 'dev server 没能起来' });
                say(`${C.red}红${C.off}  ${gate.id}  0s  dev server 没能起来`);
                continue;
            }
            const result = await runGate(gate, logDir);
            // 跑完把 dev server 收掉，否则下一次门和别的会话都要先清理。
            if (needsServer) {
                if (serverPid) killTree(serverPid);
                await releasePort(4173);
                await sweepOwnServer();
            }
            results.push(result);
            const mark = result.code === 0 ? `${C.green}绿` : `${C.red}红`;
            say(`${mark}${C.off}  ${result.id}  ${result.seconds}s  退出码 ${result.code}`);
            if (result.code !== 0) {
                say(`${C.gray}最后几行：${C.off}`);
                say(tailOf(result.tail, 14).split('\n').map(line => `    ${line}`).join('\n'));
            }
        }
    } finally {
        try {
            fs.unlinkSync(LOCK);
        } catch {
            /* 已经没了 */
        }
    }

    const failed = results.filter(r => r.code !== 0);
    const gitAfter = gitState();
    const summary = {
        mode: MODE,
        startedAt: stamp,
        repo: REPO,
        git: gitAfter,
        gitBefore,
        durationSeconds: results.reduce((sum, r) => sum + r.seconds, 0),
        gates: results.map(r => ({
            id: r.id,
            code: r.code,
            seconds: r.seconds,
            verdict: verdictOf(r.tail),
            log: path.relative(REPO, r.log),
        })),
    };
    fs.writeFileSync(path.join(logDir, 'summary.json'), JSON.stringify(summary, null, 2));
    fs.writeFileSync(path.join(RUNS, 'latest.json'), JSON.stringify(summary, null, 2));
    prune();

    // 门跑着的时候别人还在改 src（vite 会整页重载，用例当场失去 DOM），这份结果就只说「中间那一刻」。
    if (gitBefore.changed.join('|') !== gitAfter.changed.join('|')) {
        say(`\n${C.yellow}工作树在门跑的过程中变了${C.off}：开始 ${gitBefore.dirty} 个未提交改动，结束 ${gitAfter.dirty} 个。`);
        say('  这份结果只代表中间那一刻；要当日志/交接的结论，等没人动了再跑一次。');
    }

    rule('结果');
    for (const row of summary.gates) {
        const mark = row.code === 0 ? `${C.green}绿` : `${C.red}红`;
        say(`${mark}${C.off}  ${row.id.padEnd(14)} ${String(row.seconds).padStart(4)}s  ${row.verdict}`);
    }
    say(`\n共 ${results.length} 门，${failed.length} 红，用时 ${Math.round(summary.durationSeconds / 60)} 分钟。`);
    say(`${C.gray}日志：${logDir}${C.off}`);

    if (failed.length) {
        say(`\n${C.red}红的是：${failed.map(r => r.id).join(', ')}${C.off}`);
        say('一条一条来：先看日志尾部，再看是不是残留进程/端口造成的假红（--check 会告诉你）。');
        return 1;
    }
    say(`\n${C.green}全绿。${C.off}`);
    return 0;
}

main()
    .then(code => process.exit(code))
    .catch(error => {
        console.error(`${C.red}脚本自己出错：${error && error.stack ? error.stack : error}${C.off}`);
        process.exit(3);
    });
