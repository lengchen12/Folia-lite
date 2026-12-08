#!/usr/bin/env node
// dev/align/ab-probe.mjs
// A vs R 对拍探针：把「产品对齐器 A」和「按字数比例切分 R」的分歧点做成 24 道盲听题，让你用耳朵投票。
//
// 为什么不是人工金标准：绝对金标准（逐词手标 20-30 行）成本高、且只能回答「谁更接近真相」，
// 而眼下的决策是二选一——A 与 R 谁更贴真实发声。对拍只在两法分歧最大的点上问人，成本低一个量级。
//
// 三个动作：
//   1) 出题（默认，不需要 app）：读 word-timings 的 A 臂，按同一行窗、按字数比例重算 R 的词时间，
//      取 |A − R| ≥ 150 ms 且非行首的词；跨 8 首、跨行均匀抽 24 个；左右随机后写
//      data/artifacts/ab/round1.json（真实对应只落盘、不在屏幕显示）。
//   2) 作答 --start（需要 app 开着 FOLIA_DEBUG_PORT=9222）：逐题播候选 1 的 [t-0.6, t+1.2]、
//      再播候选 2；按键 1/2/=/s/u 作答，r 重播。答案边答边存 round1-answers.json，Ctrl+C 可随时停。
//   3) 汇总 --report：还原左右随机，按方法统计胜/负/平，按歌统计，做符号检验与 95% CI，
//      写 data/artifacts/ab/round1-report.md + .json。
//
// 用法：
//   node dev/align/ab-probe.mjs                    # 出题（--count 12 可出更少）
//   node dev/align/ab-probe.mjs --start            # 作答（先开 app，见下）
//   node dev/align/ab-probe.mjs --report           # 汇总
//   node dev/align/ab-probe.mjs --help
//
// 开 app（PowerShell，仓库根目录）：
//   $env:FOLIA_DEBUG_PORT=9222; npm run dev:electron
// 或手动：先 `node node_modules/vite/bin/vite.js`，再 `node_modules/electron/dist/electron.exe .`
// 并保证主进程带 --remote-debugging-port=9222。
//
// 零依赖（只用仓库已有的 playwright 连 CDP）、零出网；产物都在 data/artifacts/ab/（git 忽略）。
//
// 判读口径：一道题里「1」= 候选 1 更贴，「2」= 候选 2 更贴，「=」= 两个一样贴/一样差，
// 「s」= 这题没法判（词太短、被伴奏盖住、不是我熟悉的口音），「u」= 两个都不对（人声不在附近）。
// 平局与跳过不计入胜负，但都打印出来；「u」单独计——若 u 很多，多半是选题窗口有问题，先看报告里的 u 数。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REFERENCE_SONGS, normalizeText } from './wordref-common.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const TIMING_DIR = join(ROOT, 'data', 'artifacts', 'wordref', 'word-timings');
const OUT_DIR = join(ROOT, 'data', 'artifacts', 'ab');
const ROUND_FILE = join(OUT_DIR, 'round1.json');
const ANSWERS_FILE = join(OUT_DIR, 'round1-answers.json');
const REPORT_MD = join(OUT_DIR, 'round1-report.md');
const REPORT_JSON = join(OUT_DIR, 'round1-report.json');

const DEFAULT_COUNT = 24;
const DEFAULT_SEED = 20261203;
const THRESHOLD_MS = 150;
// 每段听的窗口：从候选时刻前 0.6 s 播到后 1.2 s。0.6 s 足够听出「字还没出来/已经出来了」。
const WINDOW_BEFORE_SEC = 0.6;
const WINDOW_AFTER_SEC = 1.2;
// 单题里两个候选之间的静默，避免两段糊在一起。
const GAP_BETWEEN_CANDIDATES_MS = 400;
// 太远的差（> 1.5 s）多半是行窗尾巴/占位行造成的假分歧，听感上更像「人声根本不在附近」，
// 会把题变成 u，浪费判点；这里只留「一个词起音先后」范围内最大的分歧。
const MAX_DELTA_MS = 1500;

const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms));

function fail(message, hint) {
    console.error(`[ab] ${message}`);
    if (hint) console.error(`[ab] ${hint}`);
    process.exit(1);
}

function say(message = '') {
    console.log(message);
}

function pad(value, width) {
    return String(value).padStart(width, ' ');
}

function round(value, digits = 3) {
    const scale = 10 ** digits;
    return Math.round(value * scale) / scale;
}

// ---------------------------------------------------------------------------------------------------
// 参数
// ---------------------------------------------------------------------------------------------------

function parseArgs(argv) {
    const options = {
        action: 'generate',
        count: DEFAULT_COUNT,
        seed: DEFAULT_SEED,
        cdp: process.env.FOLIA_DEBUG_PORT ? `http://127.0.0.1:${process.env.FOLIA_DEBUG_PORT}` : 'http://127.0.0.1:9222',
        force: false,
    };
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === '--start') options.action = 'start';
        else if (arg === '--report') options.action = 'report';
        else if (arg === '--help' || arg === '-h') options.action = 'help';
        else if (arg === '--force') options.force = true;
        else if (arg === '--count') options.count = Number(argv[++index]);
        else if (arg === '--seed') options.seed = Number(argv[++index]);
        else if (arg === '--cdp') options.cdp = String(argv[++index] ?? options.cdp);
        else if (arg.startsWith('--count=')) options.count = Number(arg.slice('--count='.length));
        else if (arg.startsWith('--seed=')) options.seed = Number(arg.slice('--seed='.length));
        else if (arg.startsWith('--cdp=')) options.cdp = arg.slice('--cdp='.length);
        else fail(`未知参数：${arg}`, '用 --help 看用法。');
    }
    if (!Number.isFinite(options.count) || options.count < 4 || options.count > 60) fail('--count 必须是 4–60 的整数');
    if (!Number.isFinite(options.seed)) fail('--seed 必须是数字');
    return options;
}

function printHelp() {
    say('ab-probe.mjs — A（产品对齐器）vs R（按字数比例切分）盲听对拍');
    say('');
    say('三个动作：');
    say('  node dev/align/ab-probe.mjs                  出题，写 data/artifacts/ab/round1.json');
    say('  node dev/align/ab-probe.mjs --start          作答（需要 app 开在 9222，见下）');
    say('  node dev/align/ab-probe.mjs --report         汇总，写 round1-report.md + .json');
    say('');
    say('参数：');
    say('  --count <n>     题量，默认 24（8 首 × 3；n 不是 8 的倍数时就近分配）');
    say('  --seed <n>     抽样随机种子，默认 20261203；报告里会带上，便于复现');
    say('  --cdp <url>    CDP 地址，默认 http://127.0.0.1:9222（或读 FOLIA_DEBUG_PORT）');
    say('  --force        重出题时覆盖已有作答（默认拒绝，避免作废进度）');
    say('  --help, -h     这份说明');
    say('');
    say('作答按键：1 = 候选1更贴，2 = 候选2更贴，= = 一样，s = 跳过，u = 两个都不对，r = 重播，q = 退出（进度已存）');
    say('');
    say('先开 app（PowerShell，仓库根目录）：');
    say('  $env:FOLIA_DEBUG_PORT=9222; npm run dev:electron');
    say('然后另开一个终端跑 --start。脚本只连 CDP、不启动/不关闭 app。');
    say('');
    say('选题口径：两法在同一行内同一词上的起点差 |A − R| ≥ 150 ms；避开行首词（行首被钉在行起点，无信息）；');
    say(`只留 ≤ ${MAX_DELTA_MS} ms 的分歧（更远的差多是行窗尾部假分歧）；同一行最多 1 题，跨 8 首、按时间轴均匀分布。`);
}

// ---------------------------------------------------------------------------------------------------
// 出题：A 臂词时间 vs 行窗内按字数比例切分
// ---------------------------------------------------------------------------------------------------

function mulberry32(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function shuffled(list, random) {
    const copy = [...list];
    for (let index = copy.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(random() * (index + 1));
        [copy[index], copy[swap]] = [copy[swap], copy[index]];
    }
    return copy;
}

function loadTimingSongs() {
    if (!existsSync(TIMING_DIR)) {
        fail(`找不到 ${TIMING_DIR}`, '先跑逐字稿实验（dev/align/wordref-cdp.mjs）生成各臂时间；出题只读这个目录，不需要 app。');
    }
    const songs = [];
    for (const meta of REFERENCE_SONGS) {
        const path = join(TIMING_DIR, `${meta.key}.json`);
        if (!existsSync(path)) {
            console.warn(`[ab] 跳过 ${meta.key}：缺少 ${path}`);
            continue;
        }
        const timing = JSON.parse(readFileSync(path, 'utf8'));
        const armA = timing.arms?.A;
        if (!Array.isArray(armA) || armA.length === 0) {
            console.warn(`[ab] 跳过 ${meta.key}：没有 A 臂时间`);
            continue;
        }
        songs.push({
            key: meta.key,
            title: timing.title ?? meta.title,
            durationSec: Number(timing.durationSec) || 0,
            lines: armA,
        });
    }
    if (songs.length === 0) fail('没有任何可用的 A 臂时间');
    return songs;
}

// 与 dev/align/wordref-ratio.mjs 的 char 变体同口径：行窗取 A 臂 start/end，权重 = 词文本 trim 后长度，
// 最后一个词的 end 钉在行尾；token 文本沿用 A 臂的（含标点，标点也吃时长）。
function allocateRatioLine(line) {
    const words = line.words ?? [];
    const weights = words.map(word => Math.max(0, String(word.text ?? '').trim().length));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const duration = line.end - line.start;
    const allocated = [];
    let cursor = line.start;
    for (let index = 0; index < words.length; index += 1) {
        const share = total > 0 ? weights[index] / total : 1 / words.length;
        const start = cursor;
        const end = index === words.length - 1 ? line.end : cursor + share * duration;
        cursor = end;
        allocated.push({ startSec: round(start, 6), endSec: round(end, 6) });
    }
    return allocated;
}

function isCreditLike(text) {
    return /(作词|作曲|编曲|制作|监制|出品|发行|混音|母带|录音|和声|弦乐|吉他|贝斯|鼓|词[:：]|曲[:：]|produced|written|composed|arranged|mixed|mastered|lyrics|music)/i.test(text);
}

function collectCandidates(song) {
    const candidates = [];
    for (let lineIndex = 0; lineIndex < song.lines.length; lineIndex += 1) {
        const line = song.lines[lineIndex];
        const words = line.words ?? [];
        const lineText = String(line.text ?? '');
        const lineStart = Number(line.start);
        const lineEnd = Number(line.end);
        if (!Number.isFinite(lineStart) || !Number.isFinite(lineEnd) || lineEnd <= lineStart) continue;
        if (words.length < 3) continue;
        if (lineEnd - lineStart < 1.2 || lineEnd - lineStart > 20) continue;
        if (normalizeText(lineText).length < 2) continue;
        if (isCreditLike(lineText)) continue;
        const allocated = allocateRatioLine(line);
        for (let wordIndex = 1; wordIndex < words.length; wordIndex += 1) {
            const word = words[wordIndex];
            const wordText = String(word.text ?? '').trim();
            const normalized = normalizeText(wordText);
            if (!normalized) continue; // 纯标点
            if (/^[a-z]/.test(normalized) && normalized.length < 2) continue; // 单字母（I / a）听感太难判
            const aStart = Number(word.startTime);
            const wordEnd = Number(word.endTime);
            const ratioStart = allocated[wordIndex]?.startSec;
            if (!Number.isFinite(aStart) || !Number.isFinite(wordEnd) || !Number.isFinite(ratioStart)) continue;
            if (!(wordEnd > aStart)) continue;
            if (wordEnd - aStart < 0.08 || wordEnd - aStart > 1.8) continue; // 太短/拖太长都不好判起音
            const deltaMs = (aStart - ratioStart) * 1000;
            if (Math.abs(deltaMs) < THRESHOLD_MS) continue;
            if (Math.abs(deltaMs) > MAX_DELTA_MS) continue;
            if (aStart < 1.5 || aStart > song.durationSec - 2.5) continue;
            candidates.push({
                lineIndex,
                lineStartSec: round(lineStart, 3),
                lineText,
                wordIndex,
                wordText,
                aStartSec: round(aStart, 3),
                rStartSec: round(ratioStart, 3),
                deltaMs: Math.round(deltaMs),
            });
        }
    }
    return candidates;
}

// 每首按时间轴切成 quota 段，每段随机挑一行，每行随机挑一个候选：跨行、跨时间段都匀。
function pickSpread(byLine, lineOrder, quota, random) {
    const picked = [];
    const bucketCount = Math.min(quota, lineOrder.length);
    for (let bucket = 0; bucket < bucketCount; bucket += 1) {
        const from = Math.floor((bucket * lineOrder.length) / bucketCount);
        const to = Math.floor(((bucket + 1) * lineOrder.length) / bucketCount);
        const lines = lineOrder.slice(from, Math.max(from + 1, to));
        const lineIndex = lines[Math.floor(random() * lines.length)];
        const pool = byLine.get(lineIndex) ?? [];
        picked.push(pool[Math.floor(random() * pool.length)]);
    }
    return picked;
}

function planQuestions(songs, count, seed) {
    const random = mulberry32(seed);
    const perSong = songs.map(song => {
        const byLine = new Map();
        for (const candidate of collectCandidates(song)) {
            if (!byLine.has(candidate.lineIndex)) byLine.set(candidate.lineIndex, []);
            byLine.get(candidate.lineIndex).push(candidate);
        }
        const lineOrder = [...byLine.keys()].sort((left, right) => {
            const startLeft = song.lines[left]?.start ?? 0;
            const startRight = song.lines[right]?.start ?? 0;
            return startLeft - startRight;
        });
        return { song, byLine, lineOrder, capacity: lineOrder.length, quota: 0 };
    }).filter(entry => entry.capacity > 0);

    if (perSong.length === 0) fail('没有满足条件的候选（|A−R| ≥ 150 ms 的非行首词）', '数据可能不对：先确认 word-timings 里的 A 臂有 words，再检查阈值。');

    // 平均分配，余数按随机顺序补给还有容量的歌；某首容量不够时把名额让给别的歌。
    const quotaSum = perSong.reduce((sum, entry) => sum + entry.capacity, 0);
    const target = Math.min(count, quotaSum);
    if (target < count) console.warn(`[ab] 候选行只有 ${quotaSum} 条，题量从 ${count} 降到 ${target}`);
    let remaining = target;
    const base = Math.floor(target / perSong.length);
    for (const entry of perSong) {
        entry.quota = Math.min(entry.capacity, base);
        remaining -= entry.quota;
    }
    const fillOrder = shuffled(perSong, random);
    let progressed = true;
    while (remaining > 0 && progressed) {
        progressed = false;
        for (const entry of fillOrder) {
            if (remaining <= 0) break;
            if (entry.quota >= entry.capacity) continue;
            entry.quota += 1;
            remaining -= 1;
            progressed = true;
        }
    }
    if (remaining > 0) console.warn(`[ab] 还有 ${remaining} 个名额没分配出去（容量不够）`);

    const items = [];
    for (const entry of perSong) {
        if (entry.quota <= 0) continue;
        const picked = pickSpread(entry.byLine, entry.lineOrder, entry.quota, random);
        // 同一首内按时间顺序出题，减少切歌次数
        picked.sort((left, right) => left.lineStartSec - right.lineStartSec);
        for (const candidate of picked) {
            const aFirst = random() < 0.5;
            items.push({
                id: `q${String(items.length + 1).padStart(2, '0')}`,
                songKey: entry.song.key,
                title: entry.song.title,
                lineIndex: candidate.lineIndex,
                lineStartSec: candidate.lineStartSec,
                lineText: candidate.lineText,
                wordIndex: candidate.wordIndex,
                wordText: candidate.wordText,
                deltaMs: candidate.deltaMs,
                candidates: {
                    // 真实对应只落盘；屏幕与提示里只说「候选 1 / 候选 2」。
                    left: { method: aFirst ? 'A' : 'R', startSec: aFirst ? candidate.aStartSec : candidate.rStartSec },
                    right: { method: aFirst ? 'R' : 'A', startSec: aFirst ? candidate.rStartSec : candidate.aStartSec },
                },
            });
        }
    }

    const perSongCounts = {};
    for (const item of items) perSongCounts[item.songKey] = (perSongCounts[item.songKey] ?? 0) + 1;
    return { items, perSongCounts, candidatesBeforeQuota: perSong.map(entry => ({ key: entry.song.key, candidates: [...entry.byLine.values()].reduce((sum, list) => sum + list.length, 0), lines: entry.capacity })) };
}

function generateRound(options) {
    const songs = loadTimingSongs();
    const plan = planQuestions(songs, options.count, options.seed);
    if (plan.items.length === 0) fail('一道题都没抽出来');

    const previousAnswers = readAnswers();
    if (previousAnswers.length > 0 && !options.force) {
        fail(`已有 ${previousAnswers.length} 条作答，重新出题会作废进度`, '确认要换题就加 --force（旧答案会被移到 round1-answers.bak.json）。');
    }
    if (previousAnswers.length > 0) {
        mkdirSync(OUT_DIR, { recursive: true });
        writeFileSync(join(OUT_DIR, 'round1-answers.bak.json'), `${JSON.stringify({ version: 1, answers: previousAnswers }, null, 2)}\n`, 'utf8');
        console.log(`[ab] 旧作答已备份到 ${join(OUT_DIR, 'round1-answers.bak.json')}`);
    }

    const round = {
        version: 1,
        generatedAt: new Date().toISOString(),
        seed: options.seed,
        thresholdMs: THRESHOLD_MS,
        maxDeltaMs: MAX_DELTA_MS,
        count: plan.items.length,
        window: { beforeSec: WINDOW_BEFORE_SEC, afterSec: WINDOW_AFTER_SEC },
        selection: {
            perSong: plan.perSongCounts,
            candidatePool: plan.candidatesBeforeQuota,
        },
        items: plan.items,
    };
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(ROUND_FILE, `${JSON.stringify(round, null, 2)}\n`, 'utf8');
    // 新题 = 新答案表，避免上一轮的作答串到这一轮。
    writeAnswers([]);

    say('');
    say(`[ab] 出题完成：${plan.items.length} 题，seed=${options.seed}，阈值 |A−R| ≥ ${THRESHOLD_MS} ms，上限 ${MAX_DELTA_MS} ms`);
    for (const entry of plan.candidatesBeforeQuota) {
        const picked = plan.perSongCounts[entry.key] ?? 0;
        say(`  ${entry.key.padEnd(18)} 候选 ${pad(entry.candidates, 4)} 条 / ${pad(entry.lines, 3)} 行  → 抽 ${picked} 题`);
    }
    say('');
    say(`题目已写入 ${ROUND_FILE}`);
    say('左右对应关系只在这个文件里，屏幕上不会显示——别打开它，否则盲听就白做了。');
    say('');
    say('下一步：照着下面的命令开 app，再跑 --start 作答：');
    say('  $env:FOLIA_DEBUG_PORT=9222; npm run dev:electron    # 一个终端');
    say('  node dev/align/ab-probe.mjs --start                # 另一个终端');
    say('');
    say(`预计作答时间：${Math.round((plan.items.length * (WINDOW_BEFORE_SEC + WINDOW_AFTER_SEC) * 2) / 60 * 10) / 10} 分钟试听 + 每题几秒判断，通常 ${Math.max(4, Math.round(plan.items.length * 0.25))}–${Math.max(6, Math.round(plan.items.length * 0.4))} 分钟。`);
}

// ---------------------------------------------------------------------------------------------------
// 作答：CDP 控制播放（不启动、不关闭 app）
// ---------------------------------------------------------------------------------------------------

async function connectPage(cdpUrl) {
    let chromium;
    try {
        ({ chromium } = await import('playwright'));
    } catch (error) {
        fail(`加载 playwright 失败：${error?.message ?? error}`, '仓库应有 devDependency playwright；不要在别的目录跑。');
    }
    let browser;
    try {
        browser = await chromium.connectOverCDP(cdpUrl);
    } catch (error) {
        fail(
            `连不上 CDP（${cdpUrl}）：${error?.message ?? error}`,
            '先在仓库根目录开 app：\n  $env:FOLIA_DEBUG_PORT=9222; npm run dev:electron\n再另开终端跑 --start。',
        );
    }
    const pages = browser.contexts().flatMap(context => context.pages());
    const page = pages.find(candidate => candidate.url().includes('localhost:3000') || candidate.url().includes('127.0.0.1:3000'));
    if (!page) {
        fail('CDP 连上了，但没有 localhost:3000 的页面', '确认 app 的渲染层 dev server 已起来（vite 在 3000）；若端口不同，用 --cdp 指定。');
    }
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    await page.waitForTimeout(1000);
    return { browser, page };
}

// 在渲染层里播一段：先确保这首歌在播，seek 到 center−before，播 (before+after) 秒后暂停。
// 只调用产品自己的命令通道（playerCommands / playerSeekCommands），不碰音频实现。
const PLAY_WINDOW_SOURCE = async ({ title, centerSec, beforeSec, afterSec }) => {
    const wait = ms => new Promise(resolveWait => setTimeout(resolveWait, ms));
    const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase();
    const db = await import('/src/services/db.ts');
    const { buildUnifiedLocalSong } = await import('/src/services/playbackAdapters.ts');
    const { playSongNow, togglePlayback } = await import('/src/player/playerCommands.ts');
    const { seekPlaybackNow } = await import('/src/player/playerSeekCommands.ts');
    const { usePlaybackStore } = await import('/src/stores/usePlaybackStore.ts');

    const library = await db.getLocalSongs();
    const wanted = normalize(title);
    const song = library.find(candidate => normalize(candidate.title) === wanted)
        ?? library.find(candidate => {
            const have = normalize(candidate.title);
            return have.includes(wanted) || wanted.includes(have);
        });
    if (!song) return { ok: false, failure: 'song-not-found', detail: title };

    const state = () => usePlaybackStore.getState();

    if (state().currentSong?.id !== song.id) {
        const unified = buildUnifiedLocalSong({ localSong: song, matchedSong: null, coverUrl: null, preferOnlineMetadata: false });
        if (!playSongNow(unified, [unified])) return { ok: false, failure: 'player-commands-unavailable' };
        let ready = false;
        for (let tick = 0; tick < 120; tick += 1) {
            await wait(100);
            const now = state();
            if (now.currentSong?.id === song.id && now.duration > 0 && now.playerState !== 'IDLE') {
                ready = true;
                break;
            }
        }
        if (!ready) return { ok: false, failure: 'song-load-timeout', detail: title };
    }

    for (let tick = 0; tick < 40 && state().playerState !== 'PLAYING'; tick += 1) {
        if (state().playerState === 'PAUSED' || state().playerState === 'IDLE') togglePlayback();
        await wait(150);
    }
    if (state().playerState !== 'PLAYING') return { ok: false, failure: 'not-playing', detail: state().playerState };

    const startAt = Math.max(0.02, centerSec - beforeSec);
    if (!seekPlaybackNow(startAt)) return { ok: false, failure: 'seek-unavailable' };
    await wait(Math.round((beforeSec + afterSec) * 1000));
    if (state().playerState === 'PLAYING') togglePlayback();
    return { ok: true, startAt };
};

const PAUSE_SOURCE = async () => {
    const { togglePlayback } = await import('/src/player/playerCommands.ts');
    const { usePlaybackStore } = await import('/src/stores/usePlaybackStore.ts');
    if (usePlaybackStore.getState().playerState === 'PLAYING') togglePlayback();
    return true;
};

function createKeyReader() {
    if (!process.stdin.isTTY) fail('--start 需要在交互式终端里跑（要按键作答）', '在普通终端（非管道/非 IDE 内置无 TTY 输出）里运行；出题和 --report 不需要 TTY。');
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const queue = [];
    let waiter = null;
    const flush = () => {
        if (waiter && queue.length > 0) {
            const resolveNext = waiter;
            waiter = null;
            resolveNext(queue.shift());
        }
    };
    const onData = chunk => {
        for (const char of chunk) {
            if (char === '\u0003') {
                cleanup();
                say('');
                say('[ab] 已中断，进度保存在 round1-answers.json（Ctrl+C 随时可停）。');
                process.exit(130);
            }
            queue.push(char);
        }
        flush();
    };
    const cleanup = () => {
        stdin.removeListener('data', onData);
        if (stdin.isTTY) stdin.setRawMode(false);
        stdin.pause();
    };
    stdin.on('data', onData);
    return {
        next: () => new Promise(resolveNext => {
            waiter = resolveNext;
            flush();
        }),
        cleanup,
    };
}

async function askChoice(reader) {
    const allowed = new Set(['1', '2', '=', 's', 'u', 'r', 'q']);
    while (true) {
        const char = await reader.next();
        const key = char.toLowerCase();
        if (allowed.has(key)) return key;
    }
}

function playSide(page, item, side) {
    return page.evaluate(PLAY_WINDOW_SOURCE, {
        title: item.title,
        centerSec: item.candidates[side].startSec,
        beforeSec: WINDOW_BEFORE_SEC,
        afterSec: WINDOW_AFTER_SEC,
    });
}

async function runStart(options) {
    if (!existsSync(ROUND_FILE)) fail(`找不到 ${ROUND_FILE}`, '先不带参数跑一次出题：node dev/align/ab-probe.mjs');
    const round = JSON.parse(readFileSync(ROUND_FILE, 'utf8'));
    const items = round.items ?? [];
    if (items.length === 0) fail('round1.json 里没有题');
    const answers = readAnswers();
    const answered = new Set(answers.map(answer => answer.id));
    // 断点续答：题目左/右是随机的，中途退出再进必须沿用同一份 round1.json（题目本身不重新洗）。
    const pending = items.filter(item => !answered.has(item.id));
    say('');
    say(`[ab] ${items.length} 题，已完成 ${answers.length} 题，剩余 ${pending.length} 题。`);
    if (pending.length === 0) {
        say('全部答完了，跑 node dev/align/ab-probe.mjs --report 看汇总。');
        return;
    }
    const { page } = await connectPage(options.cdp);

    say('按键：1 = 候选1更贴，2 = 候选2更贴，= = 一样，s = 跳过，u = 两个都不对，r = 重播，q = 退出（进度已存）');
    say('每题先听候选 1、再听候选 2；中间 0.4 s 静默。屏幕不显示哪边是 A、哪边是 R。');
    say('');
    const reader = createKeyReader();
    let quit = false;

    for (const item of pending) {
        if (quit) break;
        say('────────────────────────────────────────────────────────────');
        say(`[${item.id}] ${item.title}   ${item.wordText}`);
        say(`    行：「${item.lineText}」`);
        while (true) {
            process.stdout.write('    听候选 1 …');
            let played = await playSide(page, item, 'left');
            if (!played?.ok) {
                reader.cleanup();
                fail(`播放失败（${played?.failure ?? 'unknown'}）`, `检查 app 里这首歌是否还在曲库：${item.title}`);
            }
            await sleep(GAP_BETWEEN_CANDIDATES_MS);
            process.stdout.write(' 听候选 2 …');
            played = await playSide(page, item, 'right');
            if (!played?.ok) {
                reader.cleanup();
                fail(`播放失败（${played?.failure ?? 'unknown'}）`, `检查 app 里这首歌是否还在曲库：${item.title}`);
            }
            say(' 听完。');
            const askedAt = Date.now();
            process.stdout.write('    选择 [1/2/=/s/u/r/q] > ');
            const key = await askChoice(reader);
            const elapsedMs = Date.now() - askedAt;
            say('');
            if (key === 'r') {
                say('    重播一遍。');
                continue;
            }
            if (key === 'q') {
                quit = true;
                break;
            }
            answers.push({ id: item.id, choice: key, elapsedMs, answeredAt: new Date().toISOString() });
            writeAnswers(answers);
            const human = key === '1' ? '候选 1 更贴' : key === '2' ? '候选 2 更贴' : key === '=' ? '一样' : key === 's' ? '跳过' : '两个都不对';
            say(`    已记录：${human}（${(elapsedMs / 1000).toFixed(1)} s）`);
            break;
        }
    }

    reader.cleanup();
    await page.evaluate(PAUSE_SOURCE).catch(() => {});
    say('');
    say(`[ab] 本次结束：已完成 ${answers.length}/${items.length} 题，答案在 ${ANSWERS_FILE}`);
    if (answers.length >= items.length) say('[ab] 全部答完，跑 node dev/align/ab-probe.mjs --report 看汇总。');
}

// ---------------------------------------------------------------------------------------------------
// 汇总
// ---------------------------------------------------------------------------------------------------

function readAnswers() {
    if (!existsSync(ANSWERS_FILE)) return [];
    try {
        const parsed = JSON.parse(readFileSync(ANSWERS_FILE, 'utf8'));
        return Array.isArray(parsed.answers) ? parsed.answers : [];
    } catch {
        return [];
    }
}

function writeAnswers(answers) {
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(ANSWERS_FILE, `${JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), answers }, null, 2)}\n`, 'utf8');
}

function logCombination(n, k) {
    // log C(n,k)，n ≤ 500 用累加即可，精度足够做 p 值展示。
    let value = 0;
    for (let index = 0; index < k; index += 1) value += Math.log(n - index) - Math.log(index + 1);
    return value;
}

function binomialTwoSided(winsA, total) {
    if (total <= 0) return null;
    const logHalf = total * Math.log(0.5);
    const probabilityAtMost = k => {
        if (k < 0) return 0;
        let sum = 0;
        for (let index = 0; index <= Math.min(k, total); index += 1) sum += Math.exp(logCombination(total, index) + logHalf);
        return Math.min(1, sum);
    };
    const cdf = probabilityAtMost(winsA);
    const tailHigh = 1 - probabilityAtMost(winsA - 1);
    return Math.min(1, 2 * Math.min(cdf, tailHigh));
}

function wilsonInterval(wins, total, z = 1.96) {
    if (total <= 0) return null;
    const proportion = wins / total;
    const denominator = 1 + (z * z) / total;
    const center = (proportion + (z * z) / (2 * total)) / denominator;
    const half = (z * Math.sqrt((proportion * (1 - proportion)) / total + (z * z) / (4 * total * total))) / denominator;
    return { low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

function percent(value, total) {
    if (total <= 0) return '—';
    return `${((value / total) * 100).toFixed(1)}%`;
}

function buildReport(round, answers) {
    const byId = new Map(answers.map(answer => [answer.id, answer]));
    const rows = [];
    for (const item of round.items ?? []) {
        const answer = byId.get(item.id);
        if (!answer) continue;
        const choice = String(answer.choice ?? '');
        let winner = null;
        if (choice === '1') winner = item.candidates.left.method;
        else if (choice === '2') winner = item.candidates.right.method;
        else if (choice === '=') winner = 'draw';
        else if (choice === 's') winner = 'skip';
        else if (choice === 'u') winner = 'bothWrong';
        rows.push({
            id: item.id,
            songKey: item.songKey,
            title: item.title,
            wordText: item.wordText,
            lineText: item.lineText,
            deltaMs: item.deltaMs,
            choice,
            winner,
            elapsedMs: answer.elapsedMs ?? null,
        });
    }

    const overall = { total: round.items?.length ?? 0, answered: rows.length, A: 0, R: 0, draw: 0, skip: 0, bothWrong: 0 };
    const perSong = new Map();
    for (const row of rows) {
        if (row.winner === 'A' || row.winner === 'R') {
            overall[row.winner] += 1;
            const bucket = perSong.get(row.songKey) ?? { key: row.songKey, title: row.title, total: 0, A: 0, R: 0, draw: 0, skip: 0, bothWrong: 0 };
            bucket[row.winner] += 1;
            bucket.total += 1;
            perSong.set(row.songKey, bucket);
        } else {
            overall[row.winner] += 1;
            const bucket = perSong.get(row.songKey) ?? { key: row.songKey, title: row.title, total: 0, A: 0, R: 0, draw: 0, skip: 0, bothWrong: 0 };
            bucket[row.winner] += 1;
            perSong.set(row.songKey, bucket);
        }
    }

    const decisive = overall.A + overall.R;
    const pValue = binomialTwoSided(overall.A, decisive);
    const ci = wilsonInterval(overall.A, decisive);
    const answeredTimeSec = rows.reduce((sum, row) => sum + (Number(row.elapsedMs) || 0), 0) / 1000;
    const meanDeltaMs = rows.length > 0 ? rows.reduce((sum, row) => sum + Math.abs(row.deltaMs), 0) / rows.length : null;

    let conclusion;
    if (decisive === 0) {
        conclusion = '还没有可计入胜负的作答（全是平/跳过/都不对）——先跑 --start 作答。';
    } else if (decisive < 8) {
        conclusion = `可判胜负的只有 ${decisive} 题，样本太少（< 8），这次只能看方向、不下结论。`;
    } else if (pValue !== null && pValue < 0.05) {
        conclusion = overall.A > overall.R
            ? `在 |A−R| ≥ ${round.thresholdMs ?? THRESHOLD_MS} ms 的 ${decisive} 个可判断点上，A 显著更贴：A 胜 ${overall.A} / R 胜 ${overall.R}，符号检验 p=${pValue.toFixed(4)}。`
            : `在 |A−R| ≥ ${round.thresholdMs ?? THRESHOLD_MS} ms 的 ${decisive} 个可判断点上，R 显著更贴：R 胜 ${overall.R} / A 胜 ${overall.A}，符号检验 p=${pValue.toFixed(4)}。`;
    } else {
        conclusion = `在 |A−R| ≥ ${round.thresholdMs ?? THRESHOLD_MS} ms 的 ${decisive} 个可判断点上，A 胜 ${overall.A} / R 胜 ${overall.R}，没有统计显著的方向（p=${pValue === null ? '—' : pValue.toFixed(4)}）——样本还不够，或两法在 150 ms 上真的难分。`;
    }

    return { overall, perSong: [...perSong.values()], rows, decisive, pValue, ci, totalAnsweredElapsedSec: answeredTimeSec, meanDeltaMs, conclusion };
}

function renderReportMarkdown(round, report) {
    const lines = [];
    lines.push('# A vs R 对拍 · 第一轮');
    lines.push('');
    lines.push('> 自动生成：`node dev/align/ab-probe.mjs --report`。题干里左右是随机的，下表已还原 A / R。');
    lines.push('');
    lines.push('## 结果');
    lines.push('');
    lines.push('| 方法 | 胜 | 占比（不含平/跳过） |');
    lines.push('| --- | ---: | ---: |');
    lines.push(`| A（产品对齐器） | ${report.overall.A} | ${percent(report.overall.A, report.decisive)} |`);
    lines.push(`| R（按字数比例切分） | ${report.overall.R} | ${percent(report.overall.R, report.decisive)} |`);
    lines.push(`| 平（=） | ${report.overall.draw} | — |`);
    lines.push(`| 跳过（s） | ${report.overall.skip} | — |`);
    lines.push(`| 都不对（u） | ${report.overall.bothWrong} | — |`);
    lines.push('');
    lines.push(`- 共 ${report.overall.total} 题，已答 ${report.overall.answered} 题；可判断（有胜负）${report.decisive} 题。`);
    if (report.pValue !== null) lines.push(`- 符号检验（H0：两法五五开）p = ${report.pValue.toFixed(4)}；A 胜率 95% CI = ${(report.ci.low * 100).toFixed(1)}%–${(report.ci.high * 100).toFixed(1)}%。`);
    if (report.meanDeltaMs !== null) lines.push(`- 被判断点的平均 |A−R| = ${report.meanDeltaMs.toFixed(0)} ms（选题阈值 ≥ ${round.thresholdMs ?? THRESHOLD_MS} ms）。`);
    lines.push(`- 作答平均每题 ${(report.rows.length ? report.totalAnsweredElapsedSec / report.rows.length : 0).toFixed(1)} s（不含试听，仅按键决策时间）。`);
    lines.push('');
    lines.push(`**结论**：${report.conclusion}`);
    lines.push('');
    lines.push('## 按歌');
    lines.push('');
    lines.push('| 歌 | 可判断 | A 胜 | R 胜 | 平 | 跳过 | 都不对 |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const bucket of report.perSong) {
        lines.push(`| ${bucket.title} | ${bucket.A + bucket.R} | ${bucket.A} | ${bucket.R} | ${bucket.draw} | ${bucket.skip} | ${bucket.bothWrong} |`);
    }
    lines.push('');
    lines.push('## 逐题');
    lines.push('');
    lines.push('| # | 歌 | 词 | A−R (ms) | 选择 | 判给 |');
    lines.push('| --- | --- | --- | ---: | --- | --- |');
    const humanChoice = { '1': '候选1', '2': '候选2', '=': '=', s: '跳过', u: '都不对' };
    for (const row of report.rows) {
        const winner = row.winner === 'A' ? 'A' : row.winner === 'R' ? 'R' : row.winner === 'draw' ? '平' : row.winner === 'skip' ? '跳过' : '都不对';
        lines.push(`| ${row.id} | ${row.title} | ${row.wordText} | ${row.deltaMs} | ${humanChoice[row.choice] ?? row.choice} | ${winner} |`);
    }
    lines.push('');
    lines.push('## 口径');
    lines.push('');
    lines.push('- 选题：A 臂与比例切分在同一行、同一词上的起点差 |A−R| ≥ 150 ms，且避开行首词；同一行最多 1 题，跨 8 首、按时间轴均匀分布。');
    lines.push(`- 试听：每段 \`[t−${WINDOW_BEFORE_SEC} s, t+${WINDOW_AFTER_SEC} s]\`；先候选 1 再候选 2。`);
    lines.push('- 平局与跳过不计入胜负；「都不对」表示人声根本不在候选附近，若占比高说明选题（行窗/占位行）有问题，优先看它。');
    lines.push(`- 复现：seed=${round.seed ?? '—'}，题量 ${round.count ?? '—'}，生成于 ${round.generatedAt ?? '—'}。`);
    lines.push('');
    return lines.join('\n');
}

function runReport() {
    if (!existsSync(ROUND_FILE)) fail(`找不到 ${ROUND_FILE}`, '先出题：node dev/align/ab-probe.mjs');
    const round = JSON.parse(readFileSync(ROUND_FILE, 'utf8'));
    const answers = readAnswers();
    if (answers.length === 0) fail('还没有作答', '先跑 node dev/align/ab-probe.mjs --start（需要 app 开着 9222）。');
    const report = buildReport(round, answers);
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(REPORT_MD, renderReportMarkdown(round, report), 'utf8');
    writeFileSync(REPORT_JSON, `${JSON.stringify({
        version: 1,
        generatedAt: new Date().toISOString(),
        source: { round: 'round1.json', answers: 'round1-answers.json', seed: round.seed ?? null, thresholdMs: round.thresholdMs ?? THRESHOLD_MS },
        overall: report.overall,
        decisive: report.decisive,
        signTestP: report.pValue,
        wilson95: report.ci,
        meanDeltaMs: report.meanDeltaMs,
        perSong: report.perSong,
        rows: report.rows,
        conclusion: report.conclusion,
    }, null, 2)}\n`, 'utf8');

    say('');
    say(`[ab] 汇总完成：${report.overall.answered}/${report.overall.total} 题`);
    say(`     A（产品对齐器）胜 ${report.overall.A} / R（比例切分）胜 ${report.overall.R} / 平 ${report.overall.draw} / 跳过 ${report.overall.skip} / 都不对 ${report.overall.bothWrong}`);
    if (report.pValue !== null) {
        const ci = report.ci;
        say(`     符号检验 p=${report.pValue.toFixed(4)}；A 胜率 ${(report.decisive ? (report.overall.A / report.decisive) * 100 : 0).toFixed(1)}%（95% CI ${(ci.low * 100).toFixed(1)}%–${(ci.high * 100).toFixed(1)}%）`);
    }
    say(`     结论：${report.conclusion}`);
    say(`     报告：${REPORT_MD}`);
    say(`           ${REPORT_JSON}`);
    if (report.overall.answered < report.overall.total) say(`     还有 ${report.overall.total - report.overall.answered} 题没答，数字会随作答更新。`);
}

// ---------------------------------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------------------------------

async function main() {
    const options = parseArgs(process.argv.slice(2));
    if (options.action === 'help') return printHelp();
    if (options.action === 'generate') return generateRound(options);
    if (options.action === 'start') return runStart(options);
    if (options.action === 'report') return runReport();
    return undefined;
}

main().catch(error => {
    console.error(`[ab] ${error?.stack ?? error}`);
    process.exit(1);
});
