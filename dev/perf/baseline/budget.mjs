#!/usr/bin/env node
// dev/perf/baseline/budget.mjs
// 把一次基线（dev/perf/results/data/app-baseline）的四个区，对着 docs/plans/perf-budget.md
// 第四节的预算逐行比一遍。只标注，不改预算——预算由控制会话在基线跑完后统一回调。
//
//   node dev/perf/baseline/budget.mjs dev/perf/results/data/app-baseline
//   node dev/perf/baseline/budget.mjs dev/perf/results/data/app-baseline --json
//   node dev/perf/baseline/budget.mjs dev/perf/results/data/app-baseline --profile laptop
//
// 退出码：0 没有超预算的项；1 有；2 读不到输入。
//
// 预算表在这里抄了一份（docs/plans/perf-budget.md:74-86）。抄它是因为工具里读 Markdown 表格
// 比读 JSON 脆；改了预算表就回来改 BUDGET 里的数字，两边对不上时以文档为准。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');

const FILES = ['startup.json', 'songs.json', 'pages.json', 'memory.json'];

const option = name => process.argv.includes(`--${name}`);
const valueOf = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at >= 0 && process.argv[at + 1] && !process.argv[at + 1].startsWith('--') ? process.argv[at + 1] : fallback;
};

const input = process.argv.slice(2).find(arg => !arg.startsWith('--') && arg !== valueOf('profile', null));
if (!input) {
    console.error('用法：node dev/perf/baseline/budget.mjs <结果目录> [--profile laptop] [--json]');
    process.exit(2);
}

const folder = fs.existsSync(path.resolve(input)) ? path.resolve(input) : path.resolve(ROOT, 'dev', 'perf', 'results', 'data', input);
const readJson = file => {
    try {
        const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
        return JSON.parse(text);
    } catch {
        return null;
    }
};

/** `_run.json` 现在是 { runs: [...] }；取最后一次。 */
const runOf = run => (Array.isArray(run?.runs) ? run.runs[run.runs.length - 1] ?? null : run ?? null);

/** 每个档位一个子目录（host/ laptop/ old/）；平铺的旧目录也认。 */
const profileFolders = () => {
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

/**
 * 每个预算维度怎么从四个 JSON 里取数。`pick` 是路径正则，匹配到的每个点都被当作一个候选；
 * `reduce` 说明怎么把这些候选合成一个数（同一个维度在三个档位、多个场景里都量过）。
 * 单位：时间是毫秒，内存是 MB（report.mjs 的表头：时间是毫秒，内存是 MB）。
 */
const BUDGET = [
    {
        dimension: '空闲内存',
        // 2026-11-20 修订过：400 MB 在单窗口 Chromium 下不现实，改成 600 MB，另加「20 轮换页后不再抬升」。
        budget: '≤ 600 MB（且不自行增长）',
        limit: 600,
        unit: 'MB',
        source: 'memory.json 的 point1（启动后停在首页 30 秒，进程树私有内存）；第二半句看 growthPerPageRound',
        pick: /\.point1\.processes\.total\.private$/,
        reduce: 'max',
    },
    {
        dimension: '播放内存',
        budget: '≤ 800 MB',
        limit: 800,
        unit: 'MB',
        source: 'memory.json 的 point2（播 60 秒后）',
        pick: /\.point2\.processes\.total\.private$/,
        reduce: 'max',
    },
    {
        dimension: '分离内存',
        budget: '≤ 1.2 GB',
        limit: 1200,
        unit: 'MB',
        source: 'htdemucs 分离一首 4 分钟歌的峰值',
        pick: null,
        notMeasured: 'dev/perf/app 不跑分离（那是另一条路径，要真的调 htdemucs）。',
    },
    {
        dimension: '主线程 CPU（播放）',
        budget: '≤ 20% 单核',
        limit: 20,
        unit: '%',
        source: '播放稳态 60 秒平均',
        pick: null,
        notMeasured: '这次基线没有「播放中主线程 CPU」这一格；要量得另开工装（dev/perf 的 playing 场景）。',
    },
    {
        dimension: '分析 CPU',
        budget: '可占满，但可中断、可退让',
        limit: null,
        unit: '',
        source: '播放中启动分离，音频不 crackle、UI 不冻结超过 100 ms',
        pick: null,
        notMeasured: '定性项，靠手动听与看；不在自动基线里。',
    },
    {
        dimension: '帧时',
        budget: 'p95 ≤ 20 ms',
        limit: 20,
        unit: 'ms',
        source: 'pages.json / songs.json 的 frames.p95Ms（页面切换、换歌期间的帧间隔 p95）',
        pick: /\.frames\.p95Ms$/,
        reduce: 'max',
        caveat: '预算说的是「dev/perf 逐样式场景 + 实际播放」的帧时；这四段里只量到切换与换歌期间的帧。真正逐样式的每帧成本要跑 node dev/perf/run.mjs --baseline（约 83 分钟）。',
    },
    {
        dimension: '冷启动',
        budget: '≤ 2.5 s',
        limit: 2500,
        unit: 'ms',
        source: 'startup.json 的 cold 档 milestones.homeUsable',
        pick: /^startup\..*cold.*\.milestones\.homeUsable$/,
        reduce: 'max',
    },
    {
        dimension: '换歌',
        budget: '≤ 150 ms',
        limit: 150,
        unit: 'ms',
        source: 'songs.json 各换歌场景的 soundMs（到第一声）',
        pick: /\.soundMs$/,
        reduce: 'max',
        // firstPlay 是「本次会话第一次出声」，音频管线还没热；预算说的换歌是切歌，不并进来。
        exclude: /(firstPlay|launchMedians)/,
        caveat: '只算切歌（nextOnPlayer / nextOnHome / playFromHome）。冷启动后第一次出声单独看：laptop 749 ms，含音频管线冷启动，不并进这一行。',
    },
    {
        dimension: '换页',
        budget: '≤ 100 ms',
        limit: 100,
        unit: 'ms',
        source: 'pages.json 墙上四步翻页的 firstFrameMs（到第一帧）',
        pick: /^pages\.(?:homeToCollection|collectionToHome|collectionToPlayer|playerToHome)\.summary\.firstFrameMs$/,
        reduce: 'max',
        caveat: '只算墙上的四步翻页。设置/搜索浮层的第一帧另计（见表后）。',
    },
    {
        dimension: '导入写入',
        budget: '≤ 曲库字节数的 8%',
        limit: null,
        unit: '',
        source: '200 首新歌导入前后目录增量',
        pick: null,
        notMeasured: '导入不在这次基线里（要在真曲库上导 200 首）。',
    },
    {
        dimension: '数据目录稳态',
        budget: '≤ 7 GB',
        limit: null,
        unit: 'GB',
        source: 'Cache 512 MB + 音频缓存 5 GB 上限 + 封面/索引',
        pick: null,
        notMeasured: '要量用户数据目录（%APPDATA% 的 folia），基线工装不写那里。',
    },
];

const collect = (node, prefix, into) => {
    if (node === null || node === undefined) {
        return;
    }
    if (typeof node === 'number') {
        into.push({ path: prefix, value: node });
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
        into.push({
            path: prefix,
            value: node.median,
            min: typeof node.min === 'number' ? node.min : null,
            max: typeof node.max === 'number' ? node.max : null,
            runs: typeof node.runs === 'number' ? node.runs : null,
        });
        return;
    }
    for (const [key, value] of Object.entries(node)) {
        // `runs` 是每一轮的原始值（不是中位数）：拿它来对预算，会把一次抖动当成常态。
        if (key === 'runs') {
            continue;
        }
        collect(value, prefix ? `${prefix}.${key}` : key, into);
    }
};

const points = [];
for (const { profile, dir } of profileFolders()) {
    for (const file of FILES) {
        const data = readJson(path.join(dir, file));
        if (!data) {
            continue;
        }
        const into = [];
        if (file === 'pages.json' && Array.isArray(data.switches)) {
            // 页面切换带着 id 收进来（pages.<id>.summary...），这样「换页」能只算翻页、不算打开设置/搜索。
            for (const entry of data.switches) {
                collect(entry, `pages.${entry.id}`, into);
            }
        } else {
            collect(data, file.replace('.json', ''), into);
        }
        for (const point of into) {
            points.push({ ...point, profile });
        }
    }
}

if (points.length === 0) {
    console.error(`[perf 预算] ${folder} 里没有 startup/songs/pages/memory 的 JSON（也没有 host/laptop/old 这样的子目录）。--baseline 跑完才有。`);
    process.exit(2);
}

const profile = valueOf('profile', null);
const profiles = [...new Set(points.map(point => point.profile).filter(Boolean))];
if (profile && !profiles.includes(profile)) {
    console.error(`[perf 预算] ${folder} 里没有 ${profile} 这一档。有：${profiles.join('、') || '（平铺目录，没有档位）'}`);
    process.exit(2);
}
// 第四节的预算写的是 laptop 档：有这一档就默认比它，别的档要看就显式 --profile。
const wanted = profile ?? (profiles.includes('laptop') ? 'laptop' : null);
const filtered = wanted ? points.filter(point => point.profile === wanted) : points;

const run = runOf(readJson(path.join(folder, '_run.json')));
const setup = readJson(path.join(folder, '_setup.json'));
const machine = setup?.machine ?? {};

const summarize = (candidates, reduce) => {
    if (candidates.length === 0) {
        return null;
    }
    const sorted = [...candidates].sort((a, b) => reduce === 'max' ? b.value - a.value : a.value - b.value);
    return sorted[0];
};

const rows = BUDGET.map((entry) => {
    if (!entry.pick) {
        return { ...entry, measured: null, verdict: '未测', note: entry.notMeasured };
    }
    const candidates = filtered.filter((point) => {
        if (!entry.pick.test(point.path)) {
            return false;
        }
        if (entry.exclude && entry.exclude.test(point.path)) {
            return false;
        }
        return true;
    });
    const best = summarize(candidates, entry.reduce ?? 'max');
    if (!best) {
        return { ...entry, measured: null, verdict: '未测', note: '这次结果里没有这一格。' };
    }
    const within = best.value <= entry.limit;
    return {
        ...entry,
        measured: best.value,
        profile: best.profile ?? null,
        path: best.path,
        runs: best.runs ?? null,
        range: best.min !== null && best.max !== null ? [best.min, best.max] : null,
        over: within ? 0 : (best.value - entry.limit) / entry.limit * 100,
        verdict: within ? '在预算内' : '超预算',
    };
});

const over = rows.filter(row => row.verdict === '超预算');
const untested = rows.filter(row => row.verdict === '未测');

const report = {
    folder,
    startedAt: run?.startedAt ?? null,
    commit: run?.commit ?? null,
    dirty: run?.dirty ?? null,
    profile: wanted ?? '全部',
    machine: {
        cpu: machine.cpuName ?? null,
        logicalProcessors: machine.logicalProcessors ?? null,
        memoryGb: machine.memoryGb ?? null,
        videoCard: machine.videoCard ?? null,
        screen: machine.screen ?? null,
    },
    rows,
    counts: { passed: rows.length - over.length - untested.length, over: over.length, untested: untested.length },
};

if (option('json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exit(over.length === 0 ? 0 : 1);
}

const show = (value) => {
    if (value === null || value === undefined) {
        return '—';
    }
    if (Math.abs(value) >= 100) {
        return value.toFixed(0);
    }
    return value.toFixed(value >= 10 ? 1 : 2);
};

const out = [];
out.push('');
out.push(`[perf 预算] ${path.basename(folder)}${report.startedAt ? `（${report.startedAt}）` : ''}${wanted ? `，只看 ${wanted} 档` : ''}`);
if (report.machine.cpu) {
    out.push(`机器：${report.machine.cpu}，${report.machine.logicalProcessors} 个逻辑处理器，${report.machine.memoryGb} GB 内存，${report.machine.videoCard}，屏幕 ${report.machine.screen}`);
}
if (run?.trial === true) {
    out.push('注意：这不是基线（_run.json 里 trial: true），只有 --baseline 的数能对着预算说事。');
}
if (run?.dirty) {
    out.push('注意：工作区当时有未提交改动，量的是那棵树。');
}
if (Array.isArray(run?.disturbed) && run.disturbed.length) {
    out.push(`注意：这份不是在干净的机器上量的（disturbed：${run.disturbed.join('；')}），下面的数只能当参考，不能当基线。`);
}
out.push('预算来自 docs/plans/perf-budget.md 第四节的 laptop 档。这里只标注，不改预算。');
out.push('');
out.push('| 维度 | 预算 | 实测 | 出处 | 判定 |');
out.push('|---|---|---|---|---|');
for (const row of rows) {
    const measured = row.measured === null ? '—' : `${show(row.measured)} ${row.unit}${row.range ? `（${show(row.range[0])}～${show(row.range[1])}）` : ''}`;
    const verdict = row.verdict === '超预算' ? `**超 ${row.over.toFixed(0)}%**` : row.verdict;
    out.push(`| ${row.dimension} | ${row.budget} | ${measured} | ${row.verdict === '未测' ? row.source : `\`${row.profile ? `${row.profile} · ` : ''}${row.path}\``} | ${verdict} |`);
}
out.push('');

const caveats = rows.filter(row => row.caveat);
if (caveats.length) {
    out.push('口径不同，看的时候记着：');
    for (const row of caveats) {
        out.push(`  · ${row.dimension}：${row.caveat}`);
    }
    out.push('');
}

// 表里放不下的几格：冷启动后第一次出声、设置/搜索浮层的打开。量到了就写出来，只作参考，不参与判定。
const profileDir = wanted ? path.join(folder, wanted) : folder;
const pagesRaw = readJson(path.join(profileDir, 'pages.json'));
const songsRaw = readJson(path.join(profileDir, 'songs.json'));
const aside = [];
const overlayIds = ['openSettings', 'closeSettings', 'openSearch', 'closeSearch'];
for (const entry of pagesRaw?.switches ?? []) {
    if (!overlayIds.includes(entry.id)) {
        continue;
    }
    const first = entry.summary?.firstFrameMs?.median;
    const settled = entry.summary?.settledMs?.median;
    if (typeof first === 'number') {
        aside.push(`${entry.id}：第一帧 ${show(first)} ms${typeof settled === 'number' ? `，落定 ${show(settled)} ms` : ''}`);
    }
}
const firstSound = songsRaw?.summary?.firstPlay?.soundMs;
if (typeof firstSound?.median === 'number') {
    aside.push(`firstPlay（冷启动后第一次出声）：${show(firstSound.median)} ms`);
}
if (aside.length) {
    out.push(`另计（${wanted ?? '全部档位'}，不进上面的判定）：`);
    for (const line of aside) {
        out.push(`  · ${line}`);
    }
    out.push('');
}

if (over.length) {
    out.push(`超预算 ${over.length} 项：${over.map(row => `${row.dimension}（${show(row.measured)} ${row.unit} 对 ${row.budget}）`).join('；')}`);
    out.push('按任务的要求：标注，不改预算。要不要回调，由控制会话在看完这一份之后再定。');
} else {
    out.push('四段里能量到的维度都在预算内。');
}
if (untested.length) {
    out.push('');
    out.push(`${untested.length} 项这次基线量不到（不是通过，是没测）：`);
    for (const row of untested) {
        out.push(`  · ${row.dimension}：${row.note || row.source}`);
    }
}
out.push('');
console.log(out.join('\n'));

process.exit(over.length === 0 ? 0 : 1);
