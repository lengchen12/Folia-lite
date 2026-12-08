/*
 * 第二轮 AO 实验：真实使用场景下的随机定位（从曲目中段开始，双向多次），
 * 以及「不重启 mpv 的连续 200 次重建」稳定性。
 *
 * 用生产 mpvSession（keepExclusiveOnSeek=true），读它新加的阶段数据（lastSeekRebuild），
 * 失败时能区分 SEEK_FAILED / AO_RELOAD_FAILED / FORMAT_QUERY_TIMEOUT /
 * EXCLUSIVE_NOT_ESTABLISHED / PLAYBACK_CLOCK_ABNORMAL / DOP_UNSUPPORTED / SUPERSEDED。
 *
 * 用法：
 *   node dev/perf/app/probe-ao-round2.mjs --groups=R1 --rounds=2
 *   node dev/perf/app/probe-ao-round2.mjs --groups=all
 * 产物：data/artifacts/ao-round2-<group>.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMpvSession } = require('../../../electron/hifi/mpvSession.cjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const ARTIFACTS = path.join(REPO, 'data', 'artifacts');
const MPV = 'C:\\Program Files\\MPV Player\\mpv.exe';
const MID_FILE = 'D:\\音乐\\歌曲\\蔡琴\\蔡琴 - 渡口.flac';
const HI_FILE = 'D:\\音乐\\歌曲\\BEYOND\\BEYOND - 海阔天空.flac';

fs.mkdirSync(ARTIFACTS, { recursive: true });

const args = new Map();
for (const raw of process.argv.slice(2)) {
    const [key, value = 'true'] = raw.replace(/^--/, '').split('=');
    args.set(key, value);
}
const GROUPS = (args.get('groups') ?? 'all').toUpperCase();
const ROUNDS = args.get('rounds') ? Number(args.get('rounds')) : null;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

const countUnderruns = lines => lines.filter(line => /Under-run/i.test(line.text)).length;
const worstDelay = lines => {
    let worst = 0;
    for (const line of lines) {
        const match = /Device delay:\s*(-?[\d.e+-]+)\s*ns/i.exec(line.text);
        if (!match) continue;
        worst = Math.min(worst, Number(match[1]));
    }
    return worst;
};

const rateOf = (clocks, from) => {
    const tail = clocks.filter(clock => clock.at >= from && typeof clock.positionSec === 'number');
    if (tail.length < 2) return null;
    const first = tail[0];
    const last = tail[tail.length - 1];
    const span = last.at - first.at;
    if (span <= 0) return null;
    return Number((((last.positionSec - first.positionSec) / span) * 1000).toFixed(3));
};

/** 开一个生产会话，返回句柄（snapshot / clocks / lines / dispose / seek / waitForPosition）。 */
const openSession = async (file, tag) => {
    const startedAt = Date.now();
    const lines = [];
    const clocks = [];
    const mark = label => {
        const line = { at: Date.now() - startedAt, text: `#${label}` };
        lines.push(line);
        return line;
    };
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
        onClock: clock => clocks.push({ at: Date.now() - startedAt, positionSec: clock.positionSec }),
        onState: state =>
            clocks.push({
                at: Date.now() - startedAt,
                positionSec: state.positionSec,
                marker: 'state',
                exclusive: state.exclusive,
            }),
        logInfo: line => lines.push({ at: Date.now() - startedAt, text: String(line) }),
        logWarn: line => lines.push({ at: Date.now() - startedAt, text: String(line), warn: true }),
        idleExitMs: 120_000,
    });
    await session.configure({ exclusive: true, dsdMode: 'pcm', softwareVolume: false, volume: 100 });
    await session.load({
        trackKey: tag,
        songKey: 'probe',
        source: { kind: 'local-path', url: file },
        paused: false,
    });
    const waitForPosition = async (min, timeoutMs = 15_000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            const state = session.getSnapshot();
            if (state.positionSec !== null && state.positionSec >= min) return state;
            await sleep(120);
        }
        return session.getSnapshot();
    };
    const seek = async target => {
        const at = Date.now() - startedAt;
        mark(`seek:${target.toFixed(2)}`);
        await session.seek(target);
        return at;
    };
    return {
        session,
        lines,
        clocks,
        mark,
        seek,
        waitForPosition,
        dispose: () => session.dispose(),
        snapshot: () => session.getSnapshot(),
        startedAt,
    };
};

const failureOf = snapshot => {
    const trace = snapshot.lastSeekRebuild ?? null;
    if (snapshot.exclusive === true) return null;
    if (!trace) return 'NO_TRACE';
    return trace.failure ?? 'EXCLUSIVE_LOST';
};

const rowOf = (handle, seekAt, snapshot, kind, extra = {}) => ({
    kind,
    ...extra,
    seekAt,
    exclusive: snapshot.exclusive === true,
    spdif: snapshot.spdif ?? null,
    exclusiveRebuilds: snapshot.exclusiveRebuilds ?? 0,
    exclusiveRebuildFailures: snapshot.exclusiveRebuildFailures ?? 0,
    failure: failureOf(snapshot),
    trace: snapshot.lastSeekRebuild ?? null,
    rate: rateOf(handle.clocks, seekAt + 500),
    underruns: countUnderruns(handle.lines),
    worstDeviceDelayNs: worstDelay(handle.lines),
    durationSec: snapshot.durationSec,
    positionSec: snapshot.positionSec,
});

/** 单轮：开会话 → 播到中段 → 再随机双向 seek → 观察 3.5 s。 */
const runRound = async (kind, file, pick) => {
    const tag = `r2-${kind}-${Date.now()}`;
    const handle = await openSession(file, tag);
    try {
        await handle.waitForPosition(0.8);
        const duration = handle.snapshot().durationSec ?? null;
        if (!duration) throw new Error('no duration');
        // 先到中段 30–70%，模拟「已经播了一阵子」。
        const mid = duration * (0.3 + Math.random() * 0.4);
        await handle.seek(mid);
        await sleep(1200);
        const before = handle.snapshot().positionSec ?? mid;
        const target = pick(before, duration);
        const seekAt = await handle.seek(target);
        await sleep(3500);
        return rowOf(handle, seekAt, handle.snapshot(), kind, {
            fromSec: Number(before.toFixed(2)),
            targetSec: Number(target.toFixed(2)),
            direction: target >= before ? 'forward' : 'backward',
        });
    } finally {
        handle.dispose();
    }
};

const pickForward = (pos, duration) => clamp(pos + duration * (0.05 + Math.random() * 0.4), 1, duration - 2);
const pickBackward = (pos, duration) => clamp(pos - duration * (0.05 + Math.random() * 0.4), 1, duration - 2);
const pickEdge = (pos, duration) =>
    Math.random() < 0.5 ? clamp(duration * (0.02 + Math.random() * 0.04), 1, duration - 2) : clamp(duration * (0.92 + Math.random() * 0.05), 1, duration - 2);
const pickSame = (pos, duration) => clamp(pos + (Math.random() < 0.5 ? -0.2 : 0.2), 1, duration - 2);

/** 连续快速点击：4 次间隔 250 ms 的随机定位，然后观察；重建应该只排一次。 */
const runRapid = async file => {
    const tag = `r2-rapid-${Date.now()}`;
    const handle = await openSession(file, tag);
    try {
        await handle.waitForPosition(0.8);
        const duration = handle.snapshot().durationSec ?? null;
        if (!duration) throw new Error('no duration');
        await handle.seek(duration * 0.5);
        await sleep(1200);
        const rebuildsBefore = handle.snapshot().exclusiveRebuilds ?? 0;
        const targets = [];
        let seekAt = 0;
        for (let index = 0; index < 4; index += 1) {
            const target = clamp(duration * (0.1 + Math.random() * 0.8), 1, duration - 2);
            targets.push(Number(target.toFixed(2)));
            seekAt = await handle.seek(target);
            await sleep(250);
        }
        await sleep(3500);
        const snapshot = handle.snapshot();
        const rebuildsDelta = (snapshot.exclusiveRebuilds ?? 0) - rebuildsBefore;
        return { kind: 'R4', seekAt, targets, rebuildsDelta, rebuiltOnce: rebuildsDelta === 1, ...rowOf(handle, seekAt, snapshot, 'R4') };
    } finally {
        handle.dispose();
    }
};

/** 连续稳定性：同一个 mpv 会话里做 200 次随机 seek，观察是否随时间退化。 */
const runContinuous = async (file, rounds) => {
    const tag = `r2-continuous-${Date.now()}`;
    const handle = await openSession(file, tag);
    const rows = [];
    try {
        await handle.waitForPosition(0.8);
        const duration = handle.snapshot().durationSec ?? null;
        if (!duration) throw new Error('no duration');
        for (let index = 0; index < rounds; index += 1) {
            const before = handle.snapshot().positionSec ?? duration * 0.5;
            const target = clamp(duration * (0.05 + Math.random() * 0.9), 1, duration - 2);
            const seekAt = await handle.seek(target);
            await sleep(2200);
            const snapshot = handle.snapshot();
            rows.push({
                index: index + 1,
                elapsedMs: Date.now() - handle.startedAt,
                ...rowOf(handle, seekAt, snapshot, 'C'),
                fromSec: Number(before.toFixed(2)),
                targetSec: Number(target.toFixed(2)),
            });
            if (!snapshot.exclusive) {
                // 一次失败就把流退到共享，后面无法再验证「保持独占」；照实停下并记录。
                rows[rows.length - 1].stoppedEarly = true;
                break;
            }
        }
    } finally {
        handle.dispose();
    }
    return rows;
};

const writeResult = (name, payload) => {
    const file = path.join(ARTIFACTS, `ao-round2-${name}.json`);
    fs.writeFileSync(file, JSON.stringify(payload, null, 2));
    console.log(`[ao-round2] wrote ${file}`);
};

const main = async () => {
    const want = name => GROUPS === 'ALL' || GROUPS.split(',').includes(name);
    if (want('R1')) {
        const rows = [];
        for (let index = 0; index < (ROUNDS ?? 50); index += 1) {
            rows.push(await runRound('R1', MID_FILE, pickForward));
            console.log(`[R1] ${index + 1} exclusive=${rows[index].exclusive} rate=${rows[index].rate} failure=${rows[index].failure}`);
        }
        writeResult('R1', { group: 'R1 forward random', file: MID_FILE, rows });
    }
    if (want('R2')) {
        const rows = [];
        for (let index = 0; index < (ROUNDS ?? 50); index += 1) {
            rows.push(await runRound('R2', MID_FILE, pickBackward));
            console.log(`[R2] ${index + 1} exclusive=${rows[index].exclusive} rate=${rows[index].rate} failure=${rows[index].failure}`);
        }
        writeResult('R2', { group: 'R2 backward random', file: MID_FILE, rows });
    }
    if (want('R3')) {
        const rows = [];
        for (let index = 0; index < (ROUNDS ?? 30); index += 1) {
            rows.push(await runRound('R3', HI_FILE, pickEdge));
            console.log(`[R3] ${index + 1} exclusive=${rows[index].exclusive} rate=${rows[index].rate} failure=${rows[index].failure}`);
        }
        writeResult('R3', { group: 'R3 head/tail', file: HI_FILE, rows });
    }
    if (want('R4')) {
        const rows = [];
        for (let index = 0; index < (ROUNDS ?? 30); index += 1) {
            rows.push(await runRapid(index % 2 === 0 ? MID_FILE : HI_FILE));
            console.log(`[R4] ${index + 1} exclusive=${rows[index].exclusive} once=${rows[index].rebuiltOnce} failure=${rows[index].failure}`);
        }
        writeResult('R4', { group: 'R4 rapid', rows });
    }
    if (want('R5')) {
        const rows = [];
        for (let index = 0; index < (ROUNDS ?? 20); index += 1) {
            rows.push(await runRound('R5', MID_FILE, pickSame));
            console.log(`[R5] ${index + 1} exclusive=${rows[index].exclusive} failure=${rows[index].failure}`);
        }
        writeResult('R5', { group: 'R5 same position', file: MID_FILE, rows });
    }
    if (want('C')) {
        const rows = await runContinuous(MID_FILE, ROUNDS ?? 200);
        writeResult('C', { group: 'C continuous 44.1/16', file: MID_FILE, rows });
        console.log(`[C] rounds=${rows.length} exclusive=${rows.filter(row => row.exclusive).length}`);
    }
};

await main();
