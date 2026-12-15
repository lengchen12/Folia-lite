#!/usr/bin/env node
// dev/perf/baseline/compare.mjs
// 比两次整机基线（dev/perf/results/data/app-baseline 与 app-baseline-2），逐项算差。
//
//   node dev/perf/baseline/compare.mjs <a> <b>            # 两个结果目录
//   node dev/perf/baseline/compare.mjs <a> <b> --threshold 3
//   node dev/perf/baseline/compare.mjs <a> <b> --json
//
// 用来看「机器干净不干净」：两次基线同一项差 <5%，说明噪声够小，这次的数可以当基线用。
// 差的不是「有没有变化」，而是「变化有没有超出这两个数自己的区间」——每格都带最小～最大，
// 区间互相盖住的时候，中位数差再多也不是差别（dev/perf/app/README.md「Comparing two runs」）。
//
// 退出码：0 全部在阈值内（或在噪声里）；1 有项超出；2 读不到输入。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');

const FILES = ['startup.json', 'songs.json', 'pages.json', 'memory.json'];

const args = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
const option = name => process.argv.includes(`--${name}`);
const valueOf = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at >= 0 && process.argv[at + 1] && !process.argv[at + 1].startsWith('--') ? process.argv[at + 1] : fallback;
};

const threshold = Number(valueOf('threshold', '5'));
if (!Number.isFinite(threshold) || threshold <= 0) {
    console.error('[perf 对照] --threshold 要是一个正数，单位是百分比。');
    process.exit(2);
}
if (args.length < 2) {
    console.error('用法：node dev/perf/baseline/compare.mjs <结果目录 A> <结果目录 B> [--threshold 5] [--json]');
    process.exit(2);
}

const readJson = file => {
    try {
        const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
        return JSON.parse(text);
    } catch {
        return null;
    }
};

/** `_run.json` 是 { runs: [...] }（跑过几次就有几条）；早先的是一份平铺对象。取最后一次。 */
const runOf = run => (Array.isArray(run?.runs) ? run.runs[run.runs.length - 1] ?? null : run ?? null);

const resolveFolder = (input) => {    const direct = path.resolve(input);
    if (fs.existsSync(direct)) {
        return direct;
    }
    return path.resolve(ROOT, 'dev', 'perf', 'results', 'data', input);
};

/**
 * 把一个结果文件压成 { 路径: {值, 最小, 最大, 次数} }。所有带 median 的对象算一个测量点，
 * 其余数字（idleFrameRate、ofEachLaunch 之类）直接算一个测量点。
 */
const collect = (node, prefix, into) => {
    if (node === null || node === undefined) {
        return;
    }
    if (typeof node === 'number') {
        into.set(prefix, { value: node, min: null, max: null, runs: null });
        return;
    }
    if (Array.isArray(node)) {
        node.forEach((item, index) => collect(item, `${prefix}[${index}]`, into));
        return;
    }
    if (typeof node !== 'object') {
        return;
    }
    if (typeof node.median === 'number') {
        into.set(prefix, {
            value: node.median,
            min: typeof node.min === 'number' ? node.min : null,
            max: typeof node.max === 'number' ? node.max : null,
            runs: typeof node.runs === 'number' ? node.runs : null,
        });
        return;
    }
    for (const [key, value] of Object.entries(node)) {
        // runs 是「这个数由几次支撑」，它自己不是被测的量；下面这些键是每一轮的原始值，
        // 中位数已经用它算过了，再拿原始值去比等于把抖动当差别（第一版就是这么比出 825 项「超出」，
        // 其中大半是 0.00 与 0.01 之间的差）。
        if (key === 'runs' || RAW_KEYS.has(key)) {
            continue;
        }
        collect(value, prefix ? `${prefix}.${key}` : key, into);
    }
};

/**
 * 每一轮的原始值挂在哪些键下面：memory 的 series、songs/pages 的 launchMedians、逐帧的 recorder、
 * 页面切过去的 outside/where。这些不是「这个数」，比它们只会把噪声当差别。
 */
const RAW_KEYS = new Set(['series', 'launchMedians', 'ofEachLaunch', 'recorder', 'pageLog', 'frameLog', 'outside', 'samples', 'tasks', 'where']);

/**
 * 绝对值低于这个数的两项都不算「有差别」：单位是毫秒/MB/个，低于 1 属于测量分辨率以内
 * （典型是「每轮涨了多少」这类派生量）。
 */
const NOISE_FLOOR = 1;

/**
 * 一次基线现在是「每个档位一个子目录」（host/ laptop/ old/，各放 startup/songs/pages/memory.json）；
 * 早先的目录是四个 JSON 平铺在根上。两种都认：前者给每个点加「档位.」前缀，这样两档的同名点不会撞。
 */
const profileFolders = folder => {
    const found = [];
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        if (!entry.isDirectory()) {
            continue;
        }
        const dir = path.join(folder, entry.name);
        if (FILES.some(file => fs.existsSync(path.join(dir, file)))) {
            found.push({ profile: entry.name, dir });
        }
    }
    if (found.length === 0) {
        return [{ profile: null, dir: folder }];
    }
    return found.sort((a, b) => a.profile.localeCompare(b.profile));
};

const loadFolder = folder => {
    const metrics = new Map();
    for (const { profile, dir } of profileFolders(folder)) {
        for (const file of FILES) {
            const data = readJson(path.join(dir, file));
            if (!data) {
                continue;
            }
            const base = file.replace('.json', '');
            collect(data, profile ? `${profile}.${base}` : base, metrics);
        }
    }
    return {
        folder,
        run: runOf(readJson(path.join(folder, '_run.json'))),
        setup: readJson(path.join(folder, '_setup.json')),
        metrics,
    };
};

const describeSetup = setup => {
    if (!setup) {
        return {};
    }
    const machine = setup.machine ?? {};
    return {
        machine: machine.cpuName ?? machine.cpu ?? machine.name ?? null,
        cpu: machine.cpuName ?? machine.cpu ?? null,
        screen: machine.screen ?? null,
        refreshHz: machine.screenRefreshRate ?? machine.refreshRate ?? machine.refreshHz ?? null,
        logicalProcessors: machine.logicalProcessors ?? null,
        memoryGb: machine.memoryGb ?? null,
        videoCard: machine.videoCard ?? null,
        // 每个档位锁哪些核（laptop 锁 4 个慢核、old 只留 2 个）：锁法变了，两档就不是同一台机器。
        heldProcessors: setup.profiles ? JSON.stringify(setup.profiles) : null,
        commit: setup.commit ?? setup.build?.commit ?? null,
    };
};

const a = loadFolder(resolveFolder(args[0]));
const b = loadFolder(resolveFolder(args[1]));

if (a.metrics.size === 0 || b.metrics.size === 0) {
    console.error(`[perf 对照] 读不到结果：${a.metrics.size === 0 ? a.folder : b.folder} 里没有 startup/songs/pages/memory 的 JSON。`);
    console.error('  结果目录应该是 dev/perf/results/data/app-baseline 这样的；--baseline 跑完才有。');
    process.exit(2);
}

// -----------------------------------------------------------------------------------------------
// 环境先比一遍：机器、分辨率、刷新率、提交，不一致的话下面的差就不是噪声，是两个环境。
// -----------------------------------------------------------------------------------------------
const setupA = describeSetup(a.setup);
const setupB = describeSetup(b.setup);
const environment = [];
for (const key of Object.keys(setupA)) {
    const left = setupA[key];
    const right = setupB[key];
    if (left === null && right === null) {
        continue;
    }
    if (String(left) !== String(right)) {
        environment.push({ field: key, a: left, b: right });
    }
}
const dirtyA = a.run?.dirty === true || (Array.isArray(a.run?.dirty) && a.run.dirty.length > 0);
const dirtyB = b.run?.dirty === true || (Array.isArray(b.run?.dirty) && b.run.dirty.length > 0);
const disturbedOf = run => (Array.isArray(run?.disturbed) ? run.disturbed : []);
const disturbedA = disturbedOf(a.run);
const disturbedB = disturbedOf(b.run);

// -----------------------------------------------------------------------------------------------
// 逐项比
// -----------------------------------------------------------------------------------------------
const rows = [];
for (const [key, left] of a.metrics) {
    const right = b.metrics.get(key);
    if (!right) {
        rows.push({ key, a: left.value, b: null, drift: null, verdict: '只在 A 里' });
        continue;
    }
    const base = left.value;
    const next = right.value;
    let drift;
    if (base !== 0) {
        drift = (next - base) / Math.abs(base) * 100;
    } else if (next !== 0) {
        drift = Infinity;
    } else {
        drift = 0;
    }

    // 区间互盖：中位数差多少都不算差。
    const overlaps = left.min !== null && left.max !== null && right.min !== null && right.max !== null
        && left.min <= right.max && right.min <= left.max;

    let verdict;
    if (drift === 0) {
        verdict = '一样';
    } else if (Math.max(Math.abs(base), Math.abs(next)) < NOISE_FLOOR) {
        // 毫秒/兆字节都不到 1：这是「每轮涨了多少」这类派生量，测量本身的分辨率就到这里，
        // 拿它算百分比会出现「从 0.00 到 0.01 = +∞」这种假差别。
        verdict = '在噪声里';
    } else if (overlaps) {
        verdict = '在噪声里';
    } else if (Math.abs(drift) <= threshold) {
        verdict = '在阈值内';
    } else {
        verdict = '超出';
    }
    rows.push({ key, a: base, b: next, drift, verdict, rangeA: [left.min, left.max], rangeB: [right.min, right.max], runsA: left.runs, runsB: right.runs });
}

const onlyInB = [...b.metrics.keys()].filter(key => !a.metrics.has(key));
const accepted = rows.filter(row => row.verdict === '在阈值内' || row.verdict === '一样' || row.verdict === '在噪声里');
const beyond = rows.filter(row => row.verdict === '超出');
const singleRun = rows.filter(row => row.runsA !== null && row.runsA < 2);

const format = (value, reference) => {
    if (value === null || value === undefined) {
        return '—';
    }
    if (!Number.isFinite(value)) {
        return String(value);
    }
    const magnitude = Math.max(Math.abs(reference ?? value), 1);
    if (magnitude >= 1000) {
        return value.toFixed(0);
    }
    if (magnitude >= 10) {
        return value.toFixed(1);
    }
    return value.toFixed(magnitude >= 1 ? 2 : 3);
};

const formatDrift = (drift) => {
    if (drift === null) {
        return '—';
    }
    if (!Number.isFinite(drift)) {
        return '从 0 变成非 0';
    }
    const sign = drift > 0 ? '+' : '';
    return `${sign}${drift.toFixed(1)}%`;
};

const report = {
    a: { folder: a.folder, startedAt: a.run?.startedAt ?? null, commit: a.run?.commit ?? null, dirty: dirtyA, trial: a.run?.trial === true, disturbed: disturbedA },
    b: { folder: b.folder, startedAt: b.run?.startedAt ?? null, commit: b.run?.commit ?? null, dirty: dirtyB, trial: b.run?.trial === true, disturbed: disturbedB },
    threshold,
    environment,
    counts: { compared: rows.length, accepted: accepted.length, beyond: beyond.length, onlyInB: onlyInB.length, singleRun: singleRun.length },
    beyond,
    rows,
};

if (option('json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exit(beyond.length === 0 ? 0 : 1);
}

const out = [];
out.push('');
out.push(`[perf 对照] A ${path.basename(a.folder)}（${a.run?.startedAt ?? '?'}） ↔ B ${path.basename(b.folder)}（${b.run?.startedAt ?? '?'}）`);
out.push(`阈值 ${threshold}%\u3000比了 ${rows.length} 项\u3000在阈值内 ${accepted.length}\u3000超出 ${beyond.length}${onlyInB.length ? `\u3000只在 B 里 ${onlyInB.length}` : ''}`);
if (a.run?.trial || b.run?.trial) {
    out.push('注意：其中一个不是基线（_run.json 里 trial: true），只有 --baseline 的数能用来说「机器干净」。');
}
if (dirtyA || dirtyB) {
    out.push(`注意：${[dirtyA ? 'A' : null, dirtyB ? 'B' : null].filter(Boolean).join(' 与 ')} 是在有未提交改动的工作树上量的（_run.json 的 dirty）。`);
}
if (disturbedA.length || disturbedB.length) {
    out.push('注意：有一份不是在干净的机器上量的（_run.json 的 disturbed 非空），那份不能用来证明「噪声够小」：');
    if (disturbedA.length) {
        out.push(`  A：${disturbedA.join('；')}`);
    }
    if (disturbedB.length) {
        out.push(`  B：${disturbedB.join('；')}`);
    }
}
out.push('');

if (environment.length) {
    out.push('环境不一样，下面的差先当两个环境看，不是噪声：');
    for (const entry of environment) {
        out.push(`  ${entry.field}: A=${entry.a ?? '—'}\u3000B=${entry.b ?? '—'}`);
    }
    out.push('');
}

if (beyond.length) {
    out.push(`超出 ${threshold}% 的项（按差排）：`);
    out.push('');
    out.push('| 项 | A | B | 差 | A 的区间 | B 的区间 |');
    out.push('|---|---|---|---|---|---|');
    for (const row of beyond.sort((x, y) => Math.abs(y.drift ?? 0) - Math.abs(x.drift ?? 0))) {
        out.push(`| ${row.key} | ${format(row.a, row.a)} | ${format(row.b, row.a)} | ${formatDrift(row.drift)} | ${row.rangeA?.[0] ?? '—'}～${row.rangeA?.[1] ?? '—'} | ${row.rangeB?.[0] ?? '—'}～${row.rangeB?.[1] ?? '—'} |`);
    }
    out.push('');
} else {
    out.push(`没有超出 ${threshold}% 的项。`);
    out.push('');
}

const noisy = rows.filter(row => row.verdict === '在噪声里');
if (noisy.length) {
    out.push(`${noisy.length} 项的中位数差了但区间互盖，按 dev/perf/app/README.md 的说法不算差别：`);
    out.push('');
    for (const row of noisy.slice(0, 12)) {
        out.push(`  ${row.key}\u3000${formatDrift(row.drift)}（A ${row.rangeA[0]}～${row.rangeA[1]}，B ${row.rangeB[0]}～${row.rangeB[1]}）`);
    }
    if (noisy.length > 12) {
        out.push(`  ……还有 ${noisy.length - 12} 项`);
    }
    out.push('');
}

if (singleRun.length) {
    out.push(`其中 ${singleRun.length} 项只靠 1 次测量（runs: 1），这种数不可比，看的时候按「没有」处理。`);
    out.push('');
}

if (disturbedA.length || disturbedB.length) {
    out.push('结论：有一份是在有外部负载（或电源/刷新率不对）的机器上量的，先把它当废数，换一段时间重跑那一份再说噪声。');
} else if (beyond.length === 0) {
    out.push('结论：两次基线在阈值内，这台机器当时的噪声够小，可以拿它当基线。');
} else {
    out.push(`结论：有 ${beyond.length} 项超出 ${threshold}%。先看环境一栏与控制条件（电源、刷新率、有没有别的程序），再决定要不要重跑。`);
}
out.push('');
console.log(out.join('\n'));

process.exit(beyond.length === 0 ? 0 : 1);
