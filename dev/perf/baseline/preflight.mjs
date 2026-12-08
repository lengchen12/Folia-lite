#!/usr/bin/env node
// skills/perf-baseline/preflight.mjs
// 跑 dev/perf/app/run.mjs --baseline（整机性能基线）之前先跑这个：把机器信息一次问清楚，
// 再把「现在这台电脑能不能量基线」判断出来。
//
//   node skills/perf-baseline/preflight.mjs            # 人看的报告
//   node skills/perf-baseline/preflight.mjs --json     # 同一份数据，JSON
//   node skills/perf-baseline/preflight.mjs --out f.json
//   node skills/perf-baseline/preflight.mjs --no-plan  # 不问 run.mjs --plan（更快）
//
// 退出码：0 可以量；2 不可以量（有阻拦项，列在报告里）；1 脚本自己出错。
// 只有 --strict 时 2 才当失败用；平时 2 只是「先别跑」的意思，与 dev/perf/app 的 exit 2 一致。
//
// 它只读：不建目录、不写仓库、不启动 Electron、不跑任何测量。唯一的写操作是给
// machine.ps1 补一个 UTF-8 BOM（Windows PowerShell 5.1 会把没有 BOM 的中文注释按 GBK 读，
// 读坏之后报的错指向别的行）。已经有的就不动。

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const WIN = process.platform === 'win32';
const MACHINE_PS1 = path.join(HERE, 'machine.ps1');
const TOPOLOGY_PS1 = path.join(ROOT, 'dev', 'perf', 'win.ps1');
const RUNNER = path.join(ROOT, 'dev', 'perf', 'app', 'run.mjs');
const LOCK_FILE = path.join(os.tmpdir(), 'folia-perf-measuring.lock');

const PORTS = [
    { port: 3000, what: 'vite 开发服务器（npm run dev / dev:electron / run-desktop）' },
    { port: 4173, what: 'Playwright 的 webServer（test/ui / test:component）' },
    { port: 5173, what: 'vite 预览' },
    { port: 9230, what: 'skills/run-desktop 的驱动' },
];

const args = process.argv.slice(2);
const option = name => args.includes(`--${name}`);
const valueOf = (name, fallback = null) => {
    const at = args.indexOf(`--${name}`);
    return at >= 0 && args[at + 1] && !args[at + 1].startsWith('--') ? args[at + 1] : fallback;
};

const blockers = [];
const warnings = [];
const notes = [];

const block = text => blockers.push(text);
const warn = text => warnings.push(text);
const note = text => notes.push(text);

const fail = message => {
    console.error(`[perf 预检] ${message}`);
    process.exit(1);
};

const run = (command, commandArgs, options = {}) =>
    spawnSync(command, commandArgs, {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: options.timeout ?? 120_000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
    });

// Windows PowerShell 5.1 读 .ps1 按系统代码页（这台机器是 GBK），文件没有 BOM 时中文注释会把
// 行读错，报错指向别的行。这里补上，已经有的不动。
const ensureUtf8Bom = file => {
    const bytes = fs.readFileSync(file);
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
        return false;
    }
    fs.writeFileSync(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]));
    return true;
};

const powershell = (script, scriptArgs) =>
    run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...scriptArgs], { timeout: 90_000 });

const readJsonFile = file => {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return null;
    }
};

const portOpen = port => new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = answer => {
        socket.destroy();
        resolve(answer);
    };
    socket.setTimeout(300, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
});

const git = gitArgs => {
    const result = run('git', gitArgs, { timeout: 20_000 });
    return result.status === 0 ? result.stdout.trim() : '';
};

/** 这台机器上「不该在量基线时跑着」的东西，以及为什么。level 决定是拦住还是只提醒。 */
const DISTURBING = [
    { level: 'block', why: 'Electron 窗口（folia 自己或别的 Electron 应用，会占处理器与显卡）', test: p => p.name === 'electron.exe' },
    { level: 'block', why: 'OBS / 录屏（持续占用编码器与显存）', test: p => ['obs64.exe', 'obs32.exe', 'obs-browser.exe'].includes(p.name) },
    { level: 'block', why: '虚拟机 / Docker（持续占用处理器与内存）', test: p => ['vmware-vmx.exe', 'virtualboxvm.exe', 'vmmem', 'vmmemwsl', 'docker desktop.exe', 'com.docker.backend.exe', 'com.docker.build.exe'].includes(p.name) },
    { level: 'block', why: '转码 / 音频分离（会占满处理器）', test: p => p.name === 'ffmpeg.exe' },
    { level: 'block', why: '开发服务器 / 测试 / 另一个性能测量进程（都在同一批处理器上抢时间）', test: p => p.name === 'node.exe' && /(vite|vitest|playwright|webpack|rollup|esbuild|electron|run\.mjs)/i.test(p.commandLine) },
    { level: 'block', why: '编译（会占满处理器）', test: p => ['msbuild.exe', 'cl.exe', 'devenv.exe'].includes(p.name) },
    { level: 'warn', why: 'VS Code（索引与插件会周期性地用处理器和磁盘）', test: p => ['code.exe', 'code-insiders.exe', 'cursor.exe'].includes(p.name) },
    { level: 'warn', why: '浏览器（硬件加速会占显卡 3D 引擎）', test: p => ['chrome.exe', 'msedge.exe', 'firefox.exe', 'brave.exe', 'opera.exe', 'vivaldi.exe', 'arc.exe'].includes(p.name) },
    { level: 'warn', why: '音乐播放器（会抢音频设备，也可能抢处理器）', test: p => ['spotify.exe', 'foobar2000.exe', 'qqmusic.exe', 'cloudmusic.exe', 'musicbee.exe', 'aimp.exe'].includes(p.name) },
    { level: 'warn', why: '游戏平台（后台更新会占磁盘与网络）', test: p => ['steam.exe', 'steamwebhelper.exe', 'epicgameslauncher.exe', 'battle.net.exe', 'riotclientservices.exe'].includes(p.name) },
    { level: 'warn', why: '本地模型推理（会吃满处理器或显卡）', test: p => ['ollama.exe', 'ollama_llama_server.exe', 'lm studio.exe'].includes(p.name) },
];

const popcount = mask => {
    let value = BigInt(`0x${mask || '0'}`);
    let count = 0;
    while (value > 0n) {
        count += Number(value & 1n);
        value >>= 1n;
    }
    return count;
};

const main = async () => {
    if (!WIN) {
        fail('dev/perf 只在 Windows 上能量（dev/perf/app/README.md 第一节）。');
    }
    if (!fs.existsSync(RUNNER)) {
        fail(`找不到 ${path.relative(ROOT, RUNNER)}。请从 folia-lite 的仓库根目录运行。`);
    }
    if (ensureUtf8Bom(MACHINE_PS1)) {
        note('machine.ps1 原来没有 UTF-8 BOM，已补上（Windows PowerShell 5.1 需要它才读得对中文注释）。');
    }

    // -----------------------------------------------------------------------------------------
    // 机器：CPU/屏幕来自 dev/perf/win.ps1（与 _setup.json 同一个来源），其余来自 machine.ps1
    // -----------------------------------------------------------------------------------------
    const topologyRun = powershell(TOPOLOGY_PS1, ['-Action', 'topology']);
    if (topologyRun.status !== 0) {
        fail(`dev/perf/win.ps1 -Action topology 失败：${(topologyRun.stderr || topologyRun.stdout || '').trim()}`);
    }
    let topology;
    try {
        topology = JSON.parse(topologyRun.stdout);
    } catch {
        fail(`dev/perf/win.ps1 -Action topology 的输出不是 JSON：${topologyRun.stdout.slice(0, 200)}`);
    }

    const machineRun = powershell(MACHINE_PS1, []);
    if (machineRun.status !== 0) {
        fail(`skills/perf-baseline/machine.ps1 失败：${(machineRun.stderr || machineRun.stdout || '').trim().slice(0, 600)}`);
    }
    let machine;
    try {
        machine = JSON.parse(machineRun.stdout);
    } catch {
        fail(`machine.ps1 的输出不是 JSON：${machineRun.stdout.slice(0, 200)}`);
    }

    // -----------------------------------------------------------------------------------------
    // 仓库
    // -----------------------------------------------------------------------------------------
    const commit = git(['rev-parse', '--short', 'HEAD']);
    const subject = git(['log', '-1', '--pretty=%s']);
    const dirtyFiles = git(['status', '--porcelain']).split('\n').filter(Boolean);
    const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
    const repo = { root: ROOT, branch, commit, subject, dirty: dirtyFiles.length, dirtySample: dirtyFiles.slice(0, 5) };

    if (!commit) {
        warn('读不到 git 提交号（可能不在 git 仓库里）。结果里的 commit 会是空的。');
    }
    if (dirtyFiles.length > 0) {
        warn(`工作区有 ${dirtyFiles.length} 个未提交的改动，基线量的是这棵树（_run.json 会记 dirty，表里也会写）。要对着提交量，先让工作区干净。`);
    }

    // -----------------------------------------------------------------------------------------
    // 另一个测量在跑？
    // -----------------------------------------------------------------------------------------
    let lock = null;
    if (fs.existsSync(LOCK_FILE)) {
        const record = readJsonFile(LOCK_FILE);
        let alive = false;
        if (record && Number.isInteger(record.pid)) {
            try {
                process.kill(record.pid, 0);
                alive = true;
            } catch (error) {
                alive = error.code === 'EPERM';
            }
        }
        lock = { ...(record ?? {}), alive, ageSeconds: Math.round((Date.now() - fs.statSync(LOCK_FILE).mtimeMs) / 1000) };
        if (alive) {
            block(`已经在量了：${record.what ?? '(没写命令)'}，pid ${record.pid}，开始于 ${record.startedAt ?? '?'}。同一台电脑一次只能量一个（dev/perf/lock.mjs），等它跑完。`);
        } else {
            warn(`有一个没被清掉的锁文件（${record?.pid ?? '?'} 已经不在了，${lock.ageSeconds} 秒前写的）。下一次运行会自己接管它，不用管。`);
        }
    }

    // -----------------------------------------------------------------------------------------
    // 端口：开发服务器 / webServer
    // -----------------------------------------------------------------------------------------
    const ports = [];
    for (const entry of PORTS) {
        if (await portOpen(entry.port)) {
            ports.push(entry);
            warn(`127.0.0.1:${entry.port} 有人在听：${entry.what}。`);
        }
    }

    // -----------------------------------------------------------------------------------------
    // 进程与负载
    // -----------------------------------------------------------------------------------------
    const processes = machine.load?.processes ?? [];
    const byPid = new Map(processes.map(process => [process.pid, process]));
    const mine = new Set();
    for (let cursor = process.pid; cursor > 0 && byPid.has(cursor) && !mine.has(cursor);) {
        mine.add(cursor);
        cursor = byPid.get(cursor).parentPid;
    }

    const found = [];
    for (const process of processes) {
        if (mine.has(process.pid)) {
            continue;
        }
        const name = String(process.name ?? '').toLowerCase();
        const rule = DISTURBING.find(candidate => candidate.test({ name, commandLine: String(process.commandLine ?? '') }));
        if (!rule) {
            continue;
        }
        found.push({ name, pid: process.pid, cpuPercent: process.cpuPercent, why: rule.why, level: rule.level, commandLine: process.commandLine });
    }

    // 同一类东西只报一条，写清楚有几个、最占的是哪个。
    const grouped = new Map();
    for (const item of found) {
        const key = `${item.level}|${item.why}`;
        const entry = grouped.get(key) ?? { level: item.level, why: item.why, pids: [], top: null };
        entry.pids.push(item.pid);
        if (!entry.top || (item.cpuPercent ?? 0) > (entry.top.cpuPercent ?? 0)) {
            entry.top = item;
        }
        grouped.set(key, entry);
    }
    for (const entry of grouped.values()) {
        const text = `${entry.why}：${entry.top.name} pid ${entry.top.pid}${entry.pids.length > 1 ? `（同类共 ${entry.pids.length} 个）` : ''}`;
        if (entry.level === 'block') {
            block(text);
        } else {
            warn(text);
        }
    }

    const cpuPercent = machine.load?.cpuPercent ?? null;
    const gpu3dPercent = machine.load?.gpu3dPercent ?? null;
    if (typeof cpuPercent === 'number') {
        if (cpuPercent > 20) {
            block(`别的程序正占着 ${cpuPercent}% 的处理器（3 秒平均）。dev/perf/app 在超过 30% 时会直接拒绝开始，20% 以下量出来的数才干净。`);
        } else if (cpuPercent > 5) {
            warn(`处理器有 ${cpuPercent}% 的占用（3 秒平均）。基线要求空载；关掉还剩的东西再跑。`);
        }
    } else {
        warn('量不到这台机器的处理器占用（WMI 计数器没给出数），空载只能自己看任务管理器。');
    }
    if (typeof gpu3dPercent === 'number') {
        if (gpu3dPercent > 10) {
            block(`显卡 3D 引擎被占了 ${gpu3dPercent}%。dev/perf/app 在超过 10% 时会拒绝开始。`);
        } else if (gpu3dPercent > 3) {
            warn(`显卡 3D 引擎有 ${gpu3dPercent}% 的占用。窗口的帧率会受它影响，最好关掉。`);
        }
    }

    // -----------------------------------------------------------------------------------------
    // 电源与磁盘
    // -----------------------------------------------------------------------------------------
    const power = machine.power ?? {};
    if (power.onAc === false) {
        block(`在用电池跑（电量 ${power.batteryPercent ?? '?'}%）。插上电源，电源方案切到高性能或卓越性能。`);
    }
    const schemeName = String(power.activeScheme?.name ?? '');
    const fastScheme = /高性能|卓越|High performance|Ultimate/i.test(schemeName);
    if (!schemeName) {
        warn('读不到当前电源方案（powercfg 没给出来），自己确认一下是高性能。');
    } else if (!fastScheme) {
        warn(`电源方案是「${schemeName}」。基线建议切到高性能：powercfg /setactive 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c`);
    }

    const driveOfRepo = (ROOT.match(/^([A-Za-z]:)/) ?? [])[1]?.toUpperCase();
    const storage = (machine.storage ?? []).find(entry => String(entry.drive).toUpperCase() === driveOfRepo) ?? null;
    if (storage && typeof storage.freeGb === 'number') {
        if (storage.freeGb < 5) {
            block(`仓库所在的 ${storage.drive} 只剩 ${storage.freeGb} GB。一次基线在 dev/perf/.build/app/ 下要 ~400 MB（首次还要造 248 MB 曲库）。`);
        } else if (storage.freeGb < 20) {
            warn(`${storage.drive} 只剩 ${storage.freeGb} GB。够跑，但别同时干别的写盘的事。`);
        }
    }

    // -----------------------------------------------------------------------------------------
    // 屏幕：分辨率和刷新率从「报了分辨率的那个适配器」取（混合显卡的笔记本上屏幕挂在核显上，
    // topology 认的是另一块卡，报出来是空的）。刷新率决定「一帧多少毫秒」，缺了就只能按 60 Hz 猜。
    // -----------------------------------------------------------------------------------------
    const adapters = Array.isArray(machine.gpu) ? machine.gpu : [];
    const displayAdapter = adapters.find(entry => entry.resolution && entry.refreshHz) ?? adapters.find(entry => entry.resolution) ?? null;
    const screenWidth = displayAdapter ? Number(String(displayAdapter.resolution).split('x')[0]) : 0;
    const screenHeight = displayAdapter ? Number(String(displayAdapter.resolution).split('x')[1]) : 0;
    const refreshHz = displayAdapter?.refreshHz || topology.refreshRate || null;
    const screenText = displayAdapter?.resolution ? `${displayAdapter.resolution} @ ${refreshHz ?? '?'} Hz` : '(Windows 没报)';
    if (!displayAdapter?.resolution) {
        warn('Windows 没报出当前分辨率与刷新率（两块显卡都说没有，混合显卡上常见）。这两项要手抄在结果旁边，否则帧相关的结果没法比。');
    }
    if (!refreshHz) {
        warn('没有当前刷新率。屏幕刷新率决定「一帧多少毫秒」，缺了，帧相关的结果只能按 60 Hz 算。');
    } else if (refreshHz < 60) {
        warn(`屏幕是 ${refreshHz} Hz。基线建议用显示器的最高刷新率，并关掉动态刷新率切换（保持固定）。`);
    }
    if (screenWidth > 1920) {
        note(`屏幕是 ${screenWidth}x${screenHeight}。工装把窗口固定在 1920x1080、缩放 1、放在屏幕外面（dev/perf/app/report.mjs 的表头就这么写），所以屏幕更大不会让结果变差；但刷新率仍然是帧间隔的上限。`);
    }

    const scaling = machine.displayScalingPercent ?? null;
    if (scaling && scaling !== 100) {
        const logicalWidth = screenWidth ? Math.round(screenWidth * 100 / scaling) : 0;
        const logicalHeight = screenHeight ? Math.round(screenHeight * 100 / scaling) : 0;
        note(`显示缩放 ${scaling}%：窗口的逻辑尺寸约 ${logicalWidth}x${logicalHeight}，屏幕上实际渲染 ${screenWidth}x${screenHeight}。帧时与内存都按后者算。`);
    }

    // -----------------------------------------------------------------------------------------
    // 计划：run.mjs --plan 会说清这次跑什么、多久。它不建目录、不拿锁、不启动任何东西。
    // -----------------------------------------------------------------------------------------
    let plan = null;
    if (!option('no-plan')) {
        const planRun = run(process.execPath, [path.relative(ROOT, RUNNER), '--plan', '--baseline'], { timeout: 60_000 });
        const line = `${planRun.stdout ?? ''}${planRun.stderr ?? ''}`.trim().split('\n').filter(Boolean).pop() ?? '';
        if (planRun.status === 0 && line) {
            plan = line;
        } else {
            warn(`run.mjs --plan 没跑成（退出码 ${planRun.status}）：${line.slice(0, 300)}`);
        }
    }

    // -----------------------------------------------------------------------------------------
    // 报告的机器信息
    // -----------------------------------------------------------------------------------------
    const cores = Array.isArray(topology.cores) ? topology.cores : [topology.cores].filter(Boolean);
    const coresByClass = new Map();
    for (const core of cores) {
        const key = String(core.efficiencyClass);
        coresByClass.set(key, (coresByClass.get(key) ?? 0) + popcount(core.mask));
    }
    const physical = cores.length;
    const classes = [...coresByClass.entries()].sort((a, b) => Number(a[0]) - Number(b[0]));
    // efficiencyClass 小的是慢核（dev/perf 的 laptop 档就钉在这类核上）。
    const classText = classes.length > 1
        ? `，其中 ${classes[0][1]} 个慢核 + ${classes[classes.length - 1][1]} 个快核`
        : '';

    const gpuText = adapters.length
        ? adapters.map(entry => `${entry.name}${entry.driverVersion ? ` ${entry.driverVersion}` : ''}${entry === displayAdapter ? '（接屏幕）' : ''}`).join(' + ')
        : topology.videoCard ?? '(读不到)';

    const machineInfo = {
        collectedAt: machine.collectedAt ?? new Date().toISOString(),
        cpu: topology.name,
        physicalCores: physical,
        logicalProcessors: topology.logicalProcessors,
        efficiencyClasses: Object.fromEntries(coresByClass),
        memoryGb: machine.memory?.totalGb ?? topology.memoryGb,
        memoryModules: machine.memory?.modules ?? [],
        gpu: gpuText,
        displayAdapter: displayAdapter?.name ?? null,
        screen: screenText,
        refreshHz,
        displayScalingPercent: scaling,
        os: `${machine.os?.caption ?? '?'} ${machine.os?.build ?? ''}`.trim(),
        onAc: power.onAc ?? null,
        batteryPercent: power.batteryPercent ?? null,
        powerScheme: schemeName || null,
        storageGbFree: storage?.freeGb ?? null,
        cpuPercent,
        gpu3dPercent,
        sampledSeconds: machine.load?.sampledSeconds ?? null,
    };

    const verdict = { ready: blockers.length === 0, blockers, warnings, notes };
    const report = { machine: machineInfo, repo, lock, ports: ports.map(entry => entry.port), plan, verdict };

    if (args.includes('--out')) {
        const target = path.resolve(ROOT, valueOf('out', 'claude-notes/perf/preflight.json'));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
        notes.push(`已写入 ${path.relative(ROOT, target)}`);
    }

    if (option('json')) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        process.exit(verdict.ready ? 0 : 2);
    }

    // -----------------------------------------------------------------------------------------
    // 人看的报告
    // -----------------------------------------------------------------------------------------
    const out = [];
    out.push('');
    out.push(`[perf 预检] ${machineInfo.collectedAt}`);
    out.push('');
    out.push('| 项 | 值 |');
    out.push('|---|---|');
    out.push(`| CPU | ${machineInfo.cpu}（${physical} 个物理核${classText}，共 ${topology.logicalProcessors} 个线程） |`);
    out.push(`| 内存 | ${machineInfo.memoryGb} GB${machineInfo.memoryModules.length ? `（${machineInfo.memoryModules.map(entry => `${entry.capacityGb} GB @ ${entry.configuredMhz || entry.speedMhz} MHz`).join(' + ')}）` : ''} |`);
    out.push(`| 显卡 | ${machineInfo.gpu} |`);
    out.push(`| 屏幕 | ${machineInfo.screen}${machineInfo.displayScalingPercent ? `，缩放 ${machineInfo.displayScalingPercent}%` : ''} |`);
    out.push(`| 系统 | ${machineInfo.os} |`);
    out.push(`| 电源 | ${machineInfo.onAc === false ? `电池（${machineInfo.batteryPercent ?? '?'}%）` : '接着电源'}${machineInfo.powerScheme ? `，方案「${machineInfo.powerScheme}」` : ''} |`);
    out.push(`| 仓库 | ${path.basename(ROOT)} @ ${commit || '?'}（${branch || '?'}）${dirtyFiles.length ? `，${dirtyFiles.length} 个未提交改动` : '，干净'} |`);
    out.push('');
    out.push(`负载（${machineInfo.sampledSeconds ?? '?'} 秒平均）：处理器 ${cpuPercent ?? '?'}%，显卡 3D ${gpu3dPercent ?? 'n/a'}%，进程 ${processes.length} 个。`);
    if (plan) {
        out.push(`工装会跑：${plan}`);
    }
    out.push('');
    if (verdict.ready) {
        out.push(`结论：可以量（${warnings.length} 条提醒）。`);
        out.push('');
        out.push('下一步：');
        out.push('  1. node dev/perf/app/run.mjs --baseline                      # 约 117 分钟，这期间别动这台电脑');
        out.push('  2. 另找一段时间用 --label app-baseline-2 再跑一次（同样的条件：接电源、空载、同一刷新率）');
        out.push('  3. node skills/perf-baseline/compare.mjs claude-notes/perf/data/app-baseline claude-notes/perf/data/app-baseline-2');
    } else {
        out.push(`结论：先别量（${blockers.length} 项阻拦，${warnings.length} 条提醒）。关掉上面那些，再跑一次本脚本。`);
    }
    if (blockers.length) {
        out.push('');
        out.push('阻拦：');
        blockers.forEach((text, index) => out.push(`  ${index + 1}. ${text}`));
    }
    if (warnings.length) {
        out.push('');
        out.push('提醒：');
        warnings.forEach((text, index) => out.push(`  ${index + 1}. ${text}`));
    }
    if (notes.length) {
        out.push('');
        notes.forEach(text => out.push(`· ${text}`));
    }
    out.push('');
    console.log(out.join('\n'));

    process.exit(verdict.ready ? 0 : 2);
};

main().catch((error) => {
    console.error(`[perf 预检] 出错：${error.stack ?? error}`);
    process.exit(1);
});
