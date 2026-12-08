/*
 * AO（audio output）生命周期探针：直接驱动生产 `mpvSession`，把「同一首歌里 seek 之后声音掉落」这件事拆成可重复的对照组。
 *
 * 背景：外部评审（2026-11-25）把这题定性为 Audio Output Lifecycle，而不是 mpv 参数问题；
 * 并提醒「audio-out-params 出现过」不等于「真的有声音出来」。所以这里除了 AO 参数行，
 * 还记录位置推进比例（rate）、under-run 条数与 Device delay、以及重建后到恢复 1.0x 的时间。
 *
 * 组别（默认全跑；每组每次都是全新的 mpv 会话，避免上一次的输出状态污染下一次）：
 *   A  冷启动 → 播 2.5 s（基线：没有干预时该是多少）
 *   B  冷启动 → 播 1 s → seek 12 s（现状：seek 会先把输出退到共享）
 *   C  B 之后换一首（现状的回独占时机：新流起来后 arm 独占 + ao-reload）
 *   D  冷启动 → 播 1 s → 切一次输出设备再切回来（mpv 没有「销毁 AO 再新建」的命令，这是最接近的近似）
 *   E  冷启动 → 播 1 s → 整进程重启后再播同一首（新进程的 AO 生命周期）
 *
 * 用法：
 *   node dev/perf/app/probe-ao-lifecycle.mjs --rounds=5 --groups=AB
 *   node dev/perf/app/probe-ao-lifecycle.mjs --rounds=30 --groups=all --file="D:\\音乐\\歌曲\\某首.flac"
 * 产物：data/artifacts/hifi-ao-lifecycle.json 与控制台摘要；本脚本不写任何产品状态。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMpvSession } = require('../../../electron/hifi/mpvSession.cjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const ARTIFACTS = path.join(REPO, 'data', 'artifacts');
const DEFAULT_MPV = 'C:\\Program Files\\MPV Player\\mpv.exe';
const DEFAULT_FILE = path.join(REPO, '.runtime', 'hifi-probe', 'tone.wav');

const args = new Map();
for (const raw of process.argv.slice(2)) {
    const [key, value = 'true'] = raw.replace(/^--/, '').split('=');
    args.set(key, value);
}
const ROUNDS = Number(args.get('rounds') ?? 5);
const GROUPS = (args.get('groups') ?? 'A,B,C,D,E').toUpperCase();
const FILE = args.get('file') ?? DEFAULT_FILE;
const MPV = args.get('mpv') ?? DEFAULT_MPV;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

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

/** 一次完整会话：spawn mpv → configure → load → 执行干预动作 → 观察 → dispose。 */
const runOnce = async (group, url) => {
    const startedAt = Date.now();
    const lines = [];
    const clocks = [];
    const mark = label => lines.push({ at: Date.now() - startedAt, text: `#${label}` });
    const session = createMpvSession({
        platform: 'win32',
        // 实验开关：FOLIA_HIFI_SEEK_REBUILD=1 时走「seek 后重建独占」而不是退共享。
        keepExclusiveOnSeek: process.env.FOLIA_HIFI_SEEK_REBUILD === '1',
        resolveRuntime: async () => ({ path: MPV }),
        bridge: {
            start: async () => {},
            revoke: () => {},
            getSourceError: () => null,
            registerLocal: () => ({ token: 'stub', url: 'http://127.0.0.1:1/stub' }),
            registerRemote: () => ({ token: 'stub', url: 'http://127.0.0.1:1/stub' }),
        },
        onClock: clock => clocks.push({ at: Date.now() - startedAt, positionSec: clock.positionSec }),
        onState: state => clocks.push({ at: Date.now() - startedAt, positionSec: state.positionSec, marker: 'state', exclusive: state.exclusive }),
        logInfo: line => lines.push({ at: Date.now() - startedAt, text: String(line) }),
        logWarn: line => lines.push({ at: Date.now() - startedAt, text: String(line), warn: true }),
        idleExitMs: 60_000,
    });
    const load = async tag => {
        mark(`load:${tag}`);
        await session.load({ trackKey: `${tag}`, songKey: 'probe', source: { kind: 'local-path', url }, paused: false });
    };
    const rateFrom = from => {
        const tail = clocks.filter(clock => clock.at >= from && typeof clock.positionSec === 'number');
        if (tail.length < 2) return null;
        const first = tail[0];
        const last = tail[tail.length - 1];
        const span = last.at - first.at;
        return span > 0 ? Number((((last.positionSec - first.positionSec) / span) * 1000).toFixed(3)) : null;
    };
    const recoveryMs = from => {
        const tail = clocks.filter(clock => clock.at >= from && typeof clock.positionSec === 'number');
        if (tail.length < 3) return null;
        for (let index = 1; index < tail.length; index += 1) {
            const prev = tail[index - 1];
            const next = tail[index];
            const span = next.at - prev.at;
            if (span <= 0) continue;
            const pace = (next.positionSec - prev.positionSec) / span;
            // 连续三次都跟上 0.95x 才算恢复，避免单个抖动样本误判。
            if (pace < 0.95) continue;
            const rest = tail.slice(index, index + 3);
            if (rest.length < 3) break;
            const ok = rest.every((item, offset) => {
                if (offset === 0) return true;
                const before = rest[offset - 1];
                const delta = item.at - before.at;
                return delta > 0 && (item.positionSec - before.positionSec) / delta >= 0.95;
            });
            if (ok) return next.at - from;
        }
        return null;
    };

    mark('configure');
    await session.configure({ exclusive: true, softwareVolume: false, volume: 100, audioDevice: 'auto', muted: true, dsdMode: 'pcm', mpvPath: null });
    await load('first');
    await sleep(1000);

    let phaseAt = Date.now() - startedAt;
    let seekTarget = null;
    let seekDirection = null;
    if (group === 'B' || group === 'C') {
        mark('seek');
        phaseAt = Date.now() - startedAt;
        const before = session.getSnapshot();
        const duration = before.durationSec || 200;
        const from = before.positionSec ?? 0;
        // 5%–95% 之间的随机落点，方便把失败与「向前/向后、靠近曲首/曲尾」对上。
        seekTarget = Math.round((duration * (0.05 + Math.random() * 0.9)) * 10) / 10;
        seekDirection = seekTarget >= from ? 'forward' : 'backward';
        await session.seek(seekTarget);
        await sleep(5000);
    } else if (group === 'D') {
        mark('device-away');
        const devices = await session.listDevices().catch(() => null);
        const pick = devices?.devices?.find(device => device.name !== 'auto');
        phaseAt = Date.now() - startedAt;
        if (pick) {
            await session.configure({ audioDevice: pick.name });
            await sleep(1500);
            mark('device-back');
            await session.configure({ audioDevice: 'auto' });
        }
        await sleep(3000);
    } else if (group === 'E') {
        mark('restart');
        await session.stop();
        await sleep(500);
        phaseAt = Date.now() - startedAt;
        await load('second');
        await sleep(3000);
    } else {
        await sleep(1800);
    }

    if (group === 'C') {
        mark('next-song');
        phaseAt = Date.now() - startedAt;
        await load('second');
        await sleep(3500);
    }

    const windowLines = lines.filter(line => line.at >= phaseAt);
    const snapshot = session.getSnapshot();
    const report = {
        group,
        seekTarget,
        seekDirection,
        durationSec: snapshot.durationSec ?? null,
        positionSec: snapshot.positionSec ?? null,
        rebuilds: snapshot.exclusiveRebuilds ?? 0,
        rebuildFailures: snapshot.exclusiveRebuildFailures ?? 0,
        rate: rateFrom(phaseAt + 500),
        recoveryMs: recoveryMs(phaseAt),
        underruns: countUnderruns(windowLines),
        worstDelayNs: worstDelay(windowLines),
        exclusive: session.getSnapshot().exclusive,
        spdif: session.getSnapshot().spdif ?? null,
        audioOutParams: session.getSnapshot().audioOutParams ?? null,
        markers: windowLines.filter(line => line.text.startsWith('#')).map(line => ({ at: line.at, what: line.text.slice(1) })),
        interior: windowLines.filter(line => /(stream open|stream done|loaded|output|Under-run|takes the exclusive|falling behind|DoP|spdif)/i.test(line.text)).map(line => ({ at: line.at, text: line.text.slice(0, 160) })),
    };
    await session.dispose().catch(() => {});
    await sleep(300);
    return report;
};

const summary = values => {
    const numbers = values.filter(value => typeof value === 'number');
    if (!numbers.length) return null;
    const sorted = [...numbers].sort((a, b) => a - b);
    const at = fraction => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
    return { n: numbers.length, p50: at(0.5), p95: at(0.95), min: sorted[0], max: sorted[sorted.length - 1] };
};

const main = async () => {
    if (!fs.existsSync(FILE)) throw new Error(`找不到用于探针的音频文件：${FILE}（用 --file=... 指定）`);
    if (!fs.existsSync(MPV)) throw new Error(`找不到 mpv：${MPV}（用 --mpv=... 指定）`);
    const url = pathToFileURL(FILE).href;
    const groups = GROUPS === 'ALL' ? ['A', 'B', 'C', 'D', 'E'] : GROUPS.split(/[,\s]+/).filter(Boolean);
    const reports = [];
    for (const group of groups) {
        for (let round = 1; round <= ROUNDS; round += 1) {
            const report = await runOnce(group, url);
            reports.push({ ...report, round });
            const rate = report.rate === null ? 'n/a' : `${report.rate.toFixed(3)}x`;
            console.log(`[${group}] ${round}/${ROUNDS} rate=${rate} underruns=${report.underruns} recovery=${report.recoveryMs ?? 'n/a'}ms exclusive=${report.exclusive}`);
        }
    }
    const byGroup = {};
    for (const group of groups) {
        const rows = reports.filter(report => report.group === group);
        byGroup[group] = {
            rate: summary(rows.map(row => row.rate).filter(value => value !== null)),
            recoveryMs: summary(rows.map(row => row.recoveryMs).filter(value => value !== null)),
            underruns: summary(rows.map(row => row.underruns)),
            worstDelayNs: summary(rows.map(row => row.worstDelayNs)),
            exclusiveRounds: rows.filter(row => row.exclusive).length,
            rounds: rows.length,
        };
    }
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    const file = path.join(ARTIFACTS, 'hifi-ao-lifecycle.json');
    fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), file: FILE, mpv: MPV, rounds: ROUNDS, groups, byGroup, reports }, null, 2), 'utf8');
    console.log('\n== 汇总 ==');
    for (const [group, value] of Object.entries(byGroup)) {
        const parts = [
            `rate p50=${value.rate?.p50 ?? 'n/a'}`,
            `p95=${value.rate?.p95 ?? 'n/a'}`,
            `recovery p50=${value.recoveryMs?.p50 ?? 'n/a'}ms`,
            `underruns p50=${value.underruns?.p50 ?? 0}`,
            `worstDelay=${value.worstDelayNs?.min ?? 0}ns`,
            `exclusive ${value.exclusiveRounds}/${value.rounds}`,
        ];
        console.log(`${group}: ${parts.join('  ')}`);
    }
    console.log(`\n写盘：${file}`);
};

await main();
