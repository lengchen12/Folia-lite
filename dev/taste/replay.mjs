#!/usr/bin/env node
// S3 的离线回放工装：把一段收听历史压回去重算分数，再看分数在之后那段时间里说不说得通。
//
// 用法（Node 用仓库自带的 `.runtime\node\node.exe`，它会直接跑 `.ts` 里的模型）：
//   node dev/taste/replay.mjs --dump "C:\Users\你\Downloads\taste-dump-20261122.json"
//   node dev/taste/replay.mjs --synthetic
//   node dev/taste/replay.mjs --synthetic --songs 200 --days 120 --seed 7 --json out.json
//
// 数据从哪来：`dev/taste/export-events.js` 那段粘进 DevTools console，会下载一个 JSON。
// 没有 dump 时用 `--synthetic`（确定性 fixture），先验证工装本身，不等真数据。
//
// 它只读文件、只打印，不碰数据库、不写产品代码。

import fs from 'node:fs';
import path from 'node:path';

import { SYNTHETIC_PROFILES, buildSyntheticHistory } from './synthetic.mjs';
import { DEFAULT_AFFINITY_OPTIONS } from '../../src/services/taste/affinityModel.ts';
import {
    evaluateReplay,
    sliceWindow,
    splitPointAt,
} from '../../src/services/taste/replayEvaluation.ts';

const USAGE = `用法：
  node dev/taste/replay.mjs --dump <events.json> [选项]
  node dev/taste/replay.mjs --synthetic [--songs N] [--days N] [--seed N] [--profile NAME] [选项]

选项：
  --profile <NAME>         --synthetic 的听歌方式：normal | mixed | sampler（默认 normal）
                           sampler 按真实调试数据校准：完成率 ~20%、中位听到 12%、多数 replaced
  --holdout <0..1>         holdout 占事件的比例（默认 0.2）
  --window-days <N>        只回放最近 N 天（默认 90，0 = 全部）
  --familiar-limit <N>     「熟悉池」取前 N 首（默认 200）
  --taste-basis <0..1>     采样期把近期/长期各算多少（默认 0.5）
  --half-life <N>          近期分数的半衰期，天（默认 14）
  --drift <N>              历史分每天漂移（默认 0.03）
  --exploration <0..1>     只在报告里标注用，不影响回放（默认 0.15）
  --json <path>            把完整报告写成 JSON
  --no-color               关掉颜色（重定向到文件时自动关）`;

const readFlag = (argv, name) => {
    const index = argv.indexOf(name);
    if (index === -1) return undefined;
    const value = argv[index + 1];
    return value === undefined || value.startsWith('--') ? true : value;
};

const numberFlag = (argv, name, fallback) => {
    const raw = readFlag(argv, name);
    if (raw === undefined || raw === true) return fallback;
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
};

const percent = (value) => `${(value * 100).toFixed(1)}%`;

/** 少于这个事件数的桶只印数字，不下结论：30 条以下的比例抖动比信号大。 */
const MIN_BUCKET_EVENTS = 30;

const pad = (value, width) => String(value).padEnd(width);
const padStart = (value, width) => String(value).padStart(width);

const colorEnabled = () => process.stdout.isTTY && !process.argv.includes('--no-color');
const paint = (text, code) => (colorEnabled() ? `\u001b[${code}m${text}\u001b[0m` : text);
const green = (text) => paint(text, 32);
const red = (text) => paint(text, 31);
const dim = (text) => paint(text, 2);

const delta = (value, base) => {
    const difference = value - base;
    const sign = difference >= 0 ? '+' : '';
    const text = `${sign}${(difference * 100).toFixed(1)}pt`;
    if (Math.abs(difference) < 0.005) return dim(text);
    return difference > 0 ? green(text) : red(text);
};

const row = (label, bucket, base, note) => {
    const completion = bucket.events === 0 ? '—' : percent(bucket.completionRate);
    const quick = bucket.events === 0 ? '—' : percent(bucket.quickSkipRate);
    const diff = bucket.events === 0 ? '—' : delta(bucket.completionRate, base.completionRate);
    // 样本不足的桶照样印出来（看清它有多小），但不给结论：30 条以下的比例抖动比信号大。
    const thin = bucket.events > 0 && bucket.events < MIN_BUCKET_EVENTS ? dim('样本不足') : (note ?? '');
    console.log(
        `  ${pad(label, 22)} ${padStart(bucket.events, 6)} ${padStart(bucket.songs, 5)} `
        + `${padStart(completion, 8)} ${padStart(diff, 9)} ${padStart(quick, 8)}  ${thin}`,
    );
};

const loadDump = (file) => {
    const full = path.resolve(process.cwd(), file);
    const raw = fs.readFileSync(full, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.events)) {
        throw new Error(`${full} 里没有 events 数组`);
    }
    return parsed;
};

const main = () => {
    const argv = process.argv.slice(2);
    if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
        console.log(USAGE);
        return;
    }

    const dumpFile = readFlag(argv, '--dump');
    const wantsSynthetic = argv.includes('--synthetic');
    const profileFlag = readFlag(argv, '--profile');
    const profileName = typeof profileFlag === 'string' ? profileFlag : 'normal';
    if (typeof profileFlag === 'string' && !SYNTHETIC_PROFILES[profileFlag]) {
        console.error(`不认识的 --profile：${profileFlag}（可选 ${Object.keys(SYNTHETIC_PROFILES).join(' / ')}）\n`);
        process.exitCode = 2;
        return;
    }
    let dump;
    if (typeof dumpFile === 'string') {
        dump = loadDump(dumpFile);
    } else if (wantsSynthetic) {
        dump = buildSyntheticHistory({
            songs: numberFlag(argv, '--songs', 140),
            days: numberFlag(argv, '--days', 90),
            seed: numberFlag(argv, '--seed', 20261122),
            profile: profileName,
        });
    } else {
        console.error('要么给 --dump <file>，要么给 --synthetic。\n');
        console.log(USAGE);
        process.exitCode = 2;
        return;
    }

    const opts = {
        ...DEFAULT_AFFINITY_OPTIONS,
        halfLifeDays: numberFlag(argv, '--half-life', DEFAULT_AFFINITY_OPTIONS.halfLifeDays),
        historyDailyDrift: numberFlag(argv, '--drift', DEFAULT_AFFINITY_OPTIONS.historyDailyDrift),
    };
    const holdoutShare = Math.min(0.9, Math.max(0.05, numberFlag(argv, '--holdout', 0.2)));
    const windowDays = numberFlag(argv, '--window-days', 90);
    const familiarLimit = numberFlag(argv, '--familiar-limit', 200);
    const tasteBasis = Math.min(1, Math.max(0, numberFlag(argv, '--taste-basis', 0.5)));
    const exploration = Math.min(1, Math.max(0, numberFlag(argv, '--exploration', 0.15)));

    const allEvents = dump.events.map(event => ({
        songId: String(event.songId),
        startedAt: Number(event.startedAt),
        endedAt: Number(event.endedAt ?? event.startedAt + Number(event.heardMs ?? 0)),
        heardMs: Number(event.heardMs ?? 0),
        durationMs: Number(event.durationMs ?? 0),
        completed: event.completed === 1 || event.completed === true ? 1 : 0,
        endReason: String(event.endReason ?? 'ended'),
        seekCount: Number(event.seekCount ?? 0),
        day: Number(event.day ?? 0),
    }));

    const windowed = sliceWindow(allEvents, windowDays);
    const splitAt = splitPointAt(windowed, holdoutShare);
    const report = evaluateReplay({
        events: windowed,
        splitAt,
        opts,
        tasteBasis,
        familiarLimit,
    });

    const source = dump.source === 'synthetic' ? '合成 fixture' : '真实历史';
    console.log('');
    console.log(`喜爱度离线回放 · ${source}`);
    if (dump.source === 'synthetic') {
        const generator = dump.generator ?? {};
        const profile = SYNTHETIC_PROFILES[generator.profile ?? 'normal'] ?? SYNTHETIC_PROFILES.normal;
        console.log(dim(`  seed ${generator.seed} · ${generator.songs} 首 · ${generator.days} 天 · 每会话探索 ${percent(generator.exploreShare ?? exploration)}`));
        console.log(dim(`  听歌方式 ${generator.profile ?? 'normal'}（${profile.label}）— 这是 fixture 的假设，不是真实分布`));
    } else {
        console.log(dim(`  ${dump.exportedAt ? new Date(dump.exportedAt).toLocaleString() : '无导出时间'} 导出`));
    }
    console.log(dim(`  窗口 ${windowDays > 0 ? `${windowDays} 天` : '全部'} · 回放 ${report.replayed} 条 · holdout ${report.holdout} 条 · 跨 ${report.spanDays} 天`));
    console.log(dim(`  半衰期 ${opts.halfLifeDays} 天 · 历史漂移 ${opts.historyDailyDrift}/天 · 口味基准 ${tasteBasis} · 熟悉池取前 ${report.familiarSize} 首`));
    const diagnostics = report.diagnostics;
    console.log(dim(`  体检：${diagnostics.events} 条 / ${diagnostics.songs} 首 / 跨 ${diagnostics.spanDays} 天 · 完成率 ${percent(diagnostics.completedShare)} · 中位听到 ${percent(diagnostics.medianHeardShare)}`));
    console.log(dim(`  结束原因：${diagnostics.endReasons.map(entry => `${entry.reason} ${entry.events}（${percent(entry.share)}）`).join(' · ')}`));
    console.log('');
    console.log(`  ${pad('桶', 22)} ${padStart('事件', 6)} ${padStart('歌曲', 5)} ${padStart('听完率', 8)} ${padStart('较整体', 9)} ${padStart('秒切率', 8)}`);
    console.log(dim(`  ${'—'.repeat(62)}`));

    row('整体（基线）', report.overall, report.overall, '');
    console.log('');
    row('history ≥ 60', report.historyHigh, report.overall, '问题 1：长期分数高的歌还在被听完吗');
    // history 有 50 分地板，所谓「低」是「没被抬过」：< 55。
    row('history < 55', report.historyLow, report.overall, '对照组');
    console.log('');
    row('recent ≥ 65', report.recentHigh, report.overall, '问题 2：近期维度没被历史吞掉吗');
    row('  …且 history < 60', report.recentHighHistoryLow, report.overall, '诊断：promote 让它几乎为空');
    row('recent ≤ 55', report.recentLow, report.overall, '对照组');
    console.log('');
    row('熟悉池（前 N 首）', report.familiar, report.overall, '问题 3：熟悉队列的秒切率应低于整体');
    row('池外', report.unfamiliar, report.overall, '对照组');
    console.log('');
    row('首次播放', report.firstPlay, report.overall, '问题 4：探索池的听完率');
    row('第 3 次及以后', report.repeatPlay, report.overall, '对照组');
    console.log('');

    // 每个结论都要求它依赖的桶至少 30 条：12 条事件上的 ±15pt 只是抖动的另一种写法。
    const enough = bucket => bucket.events >= MIN_BUCKET_EVENTS;
    const verdicts = [];
    const thinBuckets = [];
    if (enough(report.historyHigh)) {
        const lift = report.historyHigh.completionRate - report.overall.completionRate;
        verdicts.push(lift > 0.02
            ? green(`✓ history ≥ 60 的听完率高出整体 ${(lift * 100).toFixed(1)}pt`)
            : red(`✗ history ≥ 60 没有明显更好（${(lift * 100).toFixed(1)}pt），模型可能把分数撒平了`));
    } else {
        thinBuckets.push('history ≥ 60');
    }
    if (enough(report.recentHigh)) {
        const lift = report.recentHigh.completionRate - report.overall.completionRate;
        verdicts.push(lift > 0.02
            ? green(`✓ recent ≥ 65 的听完率高出整体 ${(lift * 100).toFixed(1)}pt`)
            : red(`✗ recent ≥ 65 没有明显更好（${(lift * 100).toFixed(1)}pt），近期维度可能被历史压平了`));
    } else {
        thinBuckets.push('recent ≥ 65');
    }
    if (report.recentHighHistoryLow.events === 0 && report.recentHigh.events > 0) {
        verdicts.push(dim('· 「近期高、历史低」为 0 条是预期的：promoteFloor=60 会在同一证据步内把 history 抬平'));
    }
    if (enough(report.familiar) && enough(report.overall)) {
        const drop = report.overall.quickSkipRate - report.familiar.quickSkipRate;
        verdicts.push(drop > 0
            ? green(`✓ 熟悉池的秒切率低 ${(drop * 100).toFixed(1)}pt`)
            : red(`✗ 熟悉池的秒切率没有更低（${(-drop * 100).toFixed(1)}pt）`));
    } else {
        thinBuckets.push('熟悉池');
    }
    if (enough(report.firstPlay) && enough(report.repeatPlay)) {
        const drop = report.repeatPlay.completionRate - report.firstPlay.completionRate;
        verdicts.push(drop > 0.05
            ? green(`✓ 第 3 次以后的听完率仍高于首次播放（+${(drop * 100).toFixed(1)}pt）`)
            : dimensionLine(report, drop));
    } else {
        thinBuckets.push('首次播放 / 第 3 次及以后');
    }
    if (verdicts.length > 0) {
        console.log('  结论');
        for (const verdict of verdicts) {
            console.log(`    ${verdict}`);
        }
        console.log('');
    }
    if (thinBuckets.length > 0) {
        console.log(dim(`  不足以做结论：${thinBuckets.join('、')} 的事件数不到 ${MIN_BUCKET_EVENTS} 条。`));
        console.log(dim('  这不是模型变差，是样本太薄；等一段正常听歌的历史再回放。'));
        console.log('');
    }
    if (report.holdout < 50) {
        console.log(dim('  注意：holdout 少于 50 条，比率抖动会很大，先多听几天再回放。'));
        console.log('');
    }

    const jsonFile = readFlag(argv, '--json');
    if (typeof jsonFile === 'string') {
        const full = path.resolve(process.cwd(), jsonFile);
        fs.writeFileSync(full, JSON.stringify({ source: dump.source, generator: dump.generator, options: { holdoutShare, windowDays, familiarLimit, tasteBasis, exploration, opts }, report }, null, 2));
        console.log(`  报告已写入 ${full}`);
        console.log('');
    }
};

const dimensionLine = (report, drop) => {
    if (report.firstPlay.events === 0 || report.repeatPlay.events === 0) {
        return dim('· 首次播放与重复播放的样本不足，暂时看不出口味');
    }
    return red(`✗ 首次播放的听完率只比重复播放低 ${(drop * 100).toFixed(1)}pt，探索池可能选错了`);
};

main();
