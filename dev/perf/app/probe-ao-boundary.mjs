/*
 * 第三轮 AO 实验（B）：边界条件。
 *
 * A 组：44.1 ↔ 192 kHz 切歌后的首次随机定位（专家 P1，100 轮）。
 *      检查「换采样率之后第一次 seek」的重建成功率、断口与失败分类。
 * B 组：设备被别的程序独占时，我们的状态是否诚实（专家 P1）。
 *      通过第二个 mpv 进程以 WASAPI 独占占用同一个 DAC，验证：
 *        1. 我们拿不到独占时，状态必须如实反映（exclusive=false，不冒充直连）；
 *        2. 占用者退出后，再一次 seek/换歌是否能把独占拿回来；
 *      重点不是「一定要成功重建」，而是「失败后的状态一致性」。
 *
 * 用法：node dev/perf/app/probe-ao-boundary.mjs --rounds=100
 * 产物：data/artifacts/ao-boundary.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMpvSession } = require('../../../electron/hifi/mpvSession.cjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const ARTIFACTS = path.join(REPO, 'data', 'artifacts');
const MPV = 'C:\\Program Files\\MPV Player\\mpv.exe';
const MID = 'D:\\音乐\\歌曲\\蔡琴\\蔡琴 - 渡口.flac';
const HI = 'D:\\音乐\\歌曲\\BEYOND\\BEYOND - 海阔天空.flac';

fs.mkdirSync(ARTIFACTS, { recursive: true });
const args = new Map();
for (const raw of process.argv.slice(2)) {
    const [key, value = 'true'] = raw.replace(/^--/, '').split('=');
    args.set(key, value);
}
const ROUNDS = args.get('rounds') ? Number(args.get('rounds')) : 100;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const percentile = (values, p) => {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
};

const openSession = async (tag, lines, clocks) => {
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
        idleExitMs: 120_000,
    });
    await session.configure({ exclusive: true, dsdMode: 'pcm', softwareVolume: false, volume: 100 });
    await session.load({ trackKey: tag, songKey: tag, source: { kind: 'local-path', url: tag }, paused: false });
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
        if ((session.getSnapshot().durationSec ?? 0) > 1) break;
        await sleep(150);
    }
    return session;
};

const seekOnce = async (session, duration) => {
    const target = Number((duration * (0.05 + Math.random() * 0.9)).toFixed(2));
    const startedAt = Date.now();
    await session.seek(target);
    const deadline = Date.now() + 8000;
    let snapshot = session.getSnapshot();
    while (Date.now() < deadline) {
        snapshot = session.getSnapshot();
        const trace = snapshot.lastSeekRebuild;
        if (trace && trace.finishedAtMs !== null) break;
        await sleep(60);
    }
    const trace = snapshot.lastSeekRebuild ?? null;
    return {
        targetSec: target,
        exclusive: snapshot.exclusive === true,
        gapMs: trace?.formatAtMs != null && trace?.seekSentAtMs != null ? trace.formatAtMs - trace.seekSentAtMs : null,
        landedMs: trace?.landedAtMs ?? null,
        rate: trace?.rate ?? null,
        failure: snapshot.exclusive === true ? null : (trace?.failure ?? 'NO_TRACE'),
        wallMs: Date.now() - startedAt,
    };
};

const runFormatSwitch = async () => {
    const lines = [];
    const clocks = [];
    const session = await openSession(MID, lines, clocks);
    const rows = [];
    let current = 'mid';
    for (let round = 1; round <= ROUNDS; round += 1) {
        const next = current === 'mid' ? 'hi' : 'mid';
        const file = next === 'mid' ? MID : HI;
        const startedAt = Date.now();
        await session.load({ trackKey: `${next}-${round}`, songKey: 'switch', source: { kind: 'local-path', url: file }, paused: false });
        const deadline = Date.now() + 20_000;
        let snapshot = session.getSnapshot();
        while (Date.now() < deadline) {
            snapshot = session.getSnapshot();
            if ((snapshot.durationSec ?? 0) > 1) break;
            await sleep(120);
        }
        const loadMs = Date.now() - startedAt;
        const seek = await seekOnce(session, snapshot.durationSec ?? 240);
        rows.push({ round, from: current, to: next, loadMs, loadExclusive: snapshot.exclusive === true, ...seek });
        current = next;
        process.stdout.write(`switch #${round} ${next} ex=${seek.exclusive} gap=${seek.gapMs} fail=${seek.failure}\n`);
        await sleep(400);
    }
    const gaps = rows.map(row => row.gapMs).filter(value => typeof value === 'number');
    session.dispose();
    return {
        rounds: rows.length,
        keepExclusive: rows.filter(row => row.exclusive).length,
        failureBreakdown: rows.reduce((acc, row) => {
            const key = row.failure ?? 'none';
            acc[key] = (acc[key] ?? 0) + 1;
            return acc;
        }, {}),
        gapMs: { p50: percentile(gaps, 50), p95: percentile(gaps, 95), max: gaps.length ? Math.max(...gaps) : null },
        rows,
    };
};

const runOccupied = async () => {
    const observations = {};
    const holder = spawn(
        MPV,
        ['--no-config', '--no-video', '--ao=wasapi', '--audio-exclusive=yes', '--volume=100', '--msg-level=all=warn', MID],
        { stdio: 'ignore' },
    );
    await sleep(3500);
    const lines = [];
    const clocks = [];
    const session = await openSession(MID, lines, clocks);
    await sleep(1500);
    const whileOccupied = session.getSnapshot();
    const seekWhileOccupied = await seekOnce(session, whileOccupied.durationSec ?? 240);
    observations.whileOccupied = {
        loadExclusive: whileOccupied.exclusive === true,
        audioOutParams: whileOccupied.audioOutParams ?? null,
        seekExclusive: seekWhileOccupied.exclusive,
        seekFailure: seekWhileOccupied.failure,
        mismatch: whileOccupied.exclusive === true,
    };
    holder.kill();
    await sleep(3000);
    await session.load({ trackKey: 'after-release', songKey: 'after', source: { kind: 'local-path', url: HI }, paused: false });
    await sleep(2000);
    const afterRelease = session.getSnapshot();
    const seekAfterRelease = await seekOnce(session, afterRelease.durationSec ?? 240);
    observations.afterRelease = {
        loadExclusive: afterRelease.exclusive === true,
        seekExclusive: seekAfterRelease.exclusive,
        seekFailure: seekAfterRelease.failure,
        gapMs: seekAfterRelease.gapMs,
    };
    await settle(session);
    session.dispose();
    return observations;
};

const settle = async session => {
    await sleep(300);
    if (session.getSnapshot().exclusive !== true) return;
};

const run = async () => {
    const startedAt = Date.now();
    const switchResult = await runFormatSwitch();
    const occupiedResult = await runOccupied();
    const result = {
        startedAt: new Date(startedAt).toISOString(),
        formatSwitch: switchResult,
        occupied: occupiedResult,
        elapsedSec: Math.round((Date.now() - startedAt) / 1000),
    };
    fs.writeFileSync(path.join(ARTIFACTS, 'ao-boundary.json'), `${JSON.stringify(result, null, 2)}\n`);
    console.log(JSON.stringify({ ...result, formatSwitch: { ...switchResult, rows: undefined } }, null, 2));
};

run().catch(error => {
    console.error('[boundary] failed', error);
    process.exit(1);
});
