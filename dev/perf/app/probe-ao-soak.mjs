/*
 * 第三轮 AO 实验（A）：长时间连续运行 + 随机定位的稳定性与断口分布。
 *
 * 目的（对应专家 P0）：
 *  1. 单会话长跑（默认 50 分钟），交替不同采样率的真实曲目，检查资源泄漏与时钟漂移；
 *  2. 每次随机定位记录「seek 发出 → 新输出参数到达」的断口，累计 ≥300 次，算 p50/p95/max；
 *  3. 全程记录 mpv 与探针自身 RSS、重建失败分类、under-run 总数。
 *
 * 用法：
 *   node dev/perf/app/probe-ao-soak.mjs --minutes=50 --seekEvery=12
 * 产物：data/artifacts/ao-soak.jsonl（逐次）+ data/artifacts/ao-soak-summary.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMpvSession } = require('../../../electron/hifi/mpvSession.cjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const ARTIFACTS = path.join(REPO, 'data', 'artifacts');
const MPV = 'C:\\Program Files\\MPV Player\\mpv.exe';

const FILES = [
    'D:\\音乐\\歌曲\\蔡琴\\蔡琴 - 渡口.flac',
    'D:\\音乐\\歌曲\\BEYOND\\BEYOND - 海阔天空.flac',
    'D:\\音乐\\歌曲\\BEYOND\\BEYOND - 曾是拥有.flac',
    'D:\\音乐\\歌曲\\BEYOND\\BEYOND - 大地.flac',
];

fs.mkdirSync(ARTIFACTS, { recursive: true });
const args = new Map();
for (const raw of process.argv.slice(2)) {
    const [key, value = 'true'] = raw.replace(/^--/, '').split('=');
    args.set(key, value);
}
const MINUTES = args.get('minutes') ? Number(args.get('minutes')) : 50;
const SEEK_EVERY_SEC = args.get('seekEvery') ? Number(args.get('seekEvery')) : 12;
const SWITCH_EVERY = args.get('switchEvery') ? Number(args.get('switchEvery')) : 12;
const FILE_INDEX = args.get('file') ? Number(args.get('file')) : 0;
const TAG = args.get('tag') ?? 'soak';
const OUT = path.join(ARTIFACTS, `ao-${TAG}.jsonl`);
fs.writeFileSync(OUT, '');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const percentile = (values, p) => {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[index];
};
const mpvRssMb = () => {
    try {
        const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq mpv.exe', '/FO', 'CSV', '/NH'], {
            encoding: 'utf8',
        });
        let total = 0;
        for (const line of out.split(/\r?\n/)) {
            const cells = line.split('","').map(cell => cell.replace(/^"|"$/g, ''));
            if (cells.length < 5) continue;
            const kb = Number(cells[4].replace(/[^\d]/g, ''));
            if (Number.isFinite(kb)) total += Math.round(kb / 1024);
        }
        return total || null;
    } catch {
        return null;
    }
};

const run = async () => {
    const startedAt = Date.now();
    const lines = [];
    const clocks = [];
    const rows = [];
    const session = createMpvSession({
        platform: 'win32',
        keepExclusiveOnSeek: true,
        resolveRuntime: async () => ({ path: MPV }),
        bridge: {
            start: async () => {},
            revoke: () => {},
            getSourceError: () => null,
            registerLocal: () => ({ token: 'stub', url: 'http://127.0.0.1:1/stub' }),
            registerRemote: () => ({ token: 'stub', url: 'http://127.0.0.1:1/stub' }),
        },
        onClock: clock => clocks.push({ at: Date.now(), positionSec: clock.positionSec }),
        onState: state => clocks.push({ at: Date.now(), positionSec: state.positionSec, marker: 'state' }),
        logInfo: line => lines.push({ at: Date.now(), text: String(line) }),
        logWarn: line => lines.push({ at: Date.now(), text: String(line), warn: true }),
        idleExitMs: 600_000,
    });
    await session.configure({ exclusive: true, dsdMode: 'pcm', softwareVolume: false, volume: 100 });

    let fileIndex = FILE_INDEX;
    let trackSeq = 0;
    const loadNext = async () => {
        const file = FILES[fileIndex % FILES.length];
        fileIndex += 1;
        trackSeq += 1;
        await session.load({
            trackKey: `soak-${trackSeq}`,
            songKey: 'soak',
            source: { kind: 'local-path', url: file },
            paused: false,
        });
        const deadline = Date.now() + 20_000;
        while (Date.now() < deadline) {
            if ((session.getSnapshot().durationSec ?? 0) > 1) break;
            await sleep(150);
        }
        return file;
    };

    let currentFile = await loadNext();
    await sleep(2500);
    let seekIndex = 0;
    let lastUnderruns = 0;
    let lastRssAt = 0;

    while (Date.now() - startedAt < MINUTES * 60_000) {
        seekIndex += 1;
        const state = session.getSnapshot();
        const duration = state.durationSec;
        if (!duration || duration < 60) {
            currentFile = await loadNext();
            await sleep(2000);
            continue;
        }
        const target = Number((duration * (0.03 + Math.random() * 0.92)).toFixed(2));
        const atMs = Date.now() - startedAt;
        const beforeSeq = session.getSnapshot().lastSeekRebuild?.seq ?? 0;
        await session.seek(target);

        // 等「这次」重建的 trace 收尾：seq 必须是新的，且 finishedAtMs 已出现，最多 8 s。
        // 上一轮的 trace 会留在快照里，只等 finishedAtMs 会读到陈旧数据。
        const deadline = Date.now() + 8000;
        let snapshot = session.getSnapshot();
        let trace = null;
        while (Date.now() < deadline) {
            snapshot = session.getSnapshot();
            const candidate = snapshot.lastSeekRebuild ?? null;
            if (candidate && candidate.seq > beforeSeq && candidate.finishedAtMs !== null) {
                trace = candidate;
                break;
            }
            await sleep(60);
        }
        if (trace === null) {
            const candidate = snapshot.lastSeekRebuild ?? null;
            if (candidate && candidate.seq > beforeSeq) trace = candidate;
        }

        const underruns = lines.filter(line => /Under-run/i.test(line.text)).length;
        const rss = Date.now() - lastRssAt > 60_000 ? mpvRssMb() : undefined;
        if (rss !== undefined) lastRssAt = Date.now();

        const row = {
            index: seekIndex,
            elapsedSec: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
            file: path.basename(currentFile),
            durationSec: duration,
            targetSec: target,
            exclusive: snapshot.exclusive === true,
            gapMs: trace?.formatAtMs != null && trace?.seekSentAtMs != null ? trace.formatAtMs - trace.seekSentAtMs : null,
            landedMs: trace?.landedAtMs,
            rate: trace?.rate ?? null,
            failure: snapshot.exclusive === true ? null : (trace?.failure ?? (trace ? 'EXCLUSIVE_LOST' : 'TRACE_TIMEOUT')),
            slowClock: trace?.slowClock === true,
            underrunsDelta: underruns - lastUnderruns,
            underrunTotal: underruns,
            mpvRssMb: rss ?? null,
            nodeRssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
        };
        lastUnderruns = underruns;
        rows.push(row);
        fs.appendFileSync(OUT, `${JSON.stringify(row)}\n`);
        process.stdout.write(`#${row.index} ${row.file} gap=${row.gapMs} ex=${row.exclusive} rate=${row.rate} fail=${row.failure} rss=${row.mpvRssMb}\n`);

        if (SWITCH_EVERY > 0 && seekIndex % SWITCH_EVERY === 0) {
            currentFile = await loadNext();
            // 换歌后等新流真的起来再做下一次定位（否则重建会在旧流收尾期间被打断）。
            await sleep(3500);
        }
        const waitMs = SEEK_EVERY_SEC * 1000 - (Date.now() - startedAt - atMs);
        await sleep(Math.max(500, waitMs));
    }

    session.dispose();
    const gaps = rows.map(row => row.gapMs).filter(value => typeof value === 'number');
    const rates = rows.map(row => row.rate).filter(value => typeof value === 'number');
    const rssValues = rows.map(row => row.mpvRssMb).filter(value => typeof value === 'number');
    const failures = rows.filter(row => row.failure !== null);
    const summary = {
        startedAt: new Date(startedAt).toISOString(),
        minutes: MINUTES,
        file: path.basename(FILES[FILE_INDEX % FILES.length]),
        seeks: rows.length,
        keepExclusive: rows.filter(row => row.exclusive).length,
        failures: failures.map(row => ({ index: row.index, atSec: row.elapsedSec, failure: row.failure })),
        gapMs: {
            p50: percentile(gaps, 50),
            p95: percentile(gaps, 95),
            max: gaps.length ? Math.max(...gaps) : null,
            min: gaps.length ? Math.min(...gaps) : null,
            samples: gaps.length,
        },
        rate: { p50: percentile(rates, 50), p05: percentile(rates, 5), min: rates.length ? Math.min(...rates) : null },
        underrunsTotal: rows.length ? rows[rows.length - 1].underrunTotal : 0,
        mpvRssMb: {
            first: rssValues[0] ?? null,
            last: rssValues[rssValues.length - 1] ?? null,
            peak: rssValues.length ? Math.max(...rssValues) : null,
        },
        finalExclusive: session.getSnapshot().exclusive === true,
    };
    fs.writeFileSync(path.join(ARTIFACTS, `ao-${TAG}-summary.json`), `${JSON.stringify(summary, null, 2)}\n`);
    console.log(JSON.stringify(summary, null, 2));
};

run().catch(error => {
    console.error('[soak] failed', error);
    process.exit(1);
});
