/*
 * 诊断：换歌（尤其换采样率）之后，独占输出还能不能自动建立回来。
 * 只记录程序侧状态与 mpv 日志里的 audio 行。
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
const FILES = [
    'D:\\音乐\\歌曲\\蔡琴\\蔡琴 - 渡口.flac',
    'D:\\音乐\\歌曲\\BEYOND\\BEYOND - 海阔天空.flac',
    'D:\\音乐\\歌曲\\BEYOND\\BEYOND - 曾是拥有.flac',
    'D:\\音乐\\歌曲\\BEYOND\\BEYOND - 大地.flac',
];
const args = new Map();
for (const raw of process.argv.slice(2)) {
    const [key, value = 'true'] = raw.replace(/^--/, '').split('=');
    args.set(key, value);
}
const ROUNDS = args.get('rounds') ? Number(args.get('rounds')) : 12;
const SEARCH_SEEK = args.get('seekEvery') !== 'false';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const lines = [];
const clocks = [];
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
    idleExitMs: 300_000,
});

const snapshotOf = () => {
    const state = session.getSnapshot();
    return {
        exclusive: state.exclusive,
        exclusiveEstablished: state.exclusiveEstablished ?? null,
        audioOutParams: state.audioOutParams,
        audioParams: state.audioParams,
        currentAo: state.currentAo,
        errorCode: state.errorCode,
        status: state.status,
        durationSec: state.durationSec,
        positionSec: state.positionSec,
        rebuilds: state.exclusiveRebuilds ?? 0,
        failures: state.exclusiveRebuildFailures ?? 0,
        fallback: state.exclusiveFallback ?? null,
    };
};
const audioLines = from =>
    lines.slice(from).map(line => line.text).filter(text => /exclusive|ao\/|wasapi|device|Under-run|Failed|error/i.test(text)).slice(-12);

const run = async () => {
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await session.configure({ exclusive: true, dsdMode: 'pcm', softwareVolume: false, volume: 100 });
    const rows = [];
    let previous = null;
    for (let round = 1; round <= ROUNDS; round += 1) {
        const file = FILES[(round - 1) % FILES.length];
        const mark = lines.length;
        const startedAt = Date.now();
        await session.load({ trackKey: `diag-${round}`, songKey: file, source: { kind: 'local-path', url: file }, paused: false });
        const deadline = Date.now() + 20_000;
        while (Date.now() < deadline) {
            if ((session.getSnapshot().durationSec ?? 0) > 1) break;
            await sleep(120);
        }
        const loadMs = Date.now() - startedAt;
        await sleep(3000);
        const afterLoad = snapshotOf();
        let seek = null;
        if (SEARCH_SEEK) {
            const duration = afterLoad.durationSec ?? 240;
            const target = Number((duration * (0.2 + Math.random() * 0.7)).toFixed(2));
            const beforeSeq = session.getSnapshot().lastSeekRebuild?.seq ?? 0;
            await session.seek(target);
            const seekDeadline = Date.now() + 8000;
            let trace = null;
            while (Date.now() < seekDeadline) {
                const candidate = session.getSnapshot().lastSeekRebuild ?? null;
                if (candidate && candidate.seq > beforeSeq && candidate.finishedAtMs !== null) {
                    trace = candidate;
                    break;
                }
                await sleep(60);
            }
            seek = {
                targetSec: target,
                trace: trace
                    ? { seq: trace.seq, gapMs: trace.formatAtMs != null && trace.seekSentAtMs != null ? trace.formatAtMs - trace.seekSentAtMs : null, failure: trace.failure, rate: trace.rate }
                    : null,
                after: snapshotOf(),
            };
        }
        rows.push({ round, file: path.basename(file), previous, loadMs, afterLoad, seek, audio: audioLines(mark) });
        previous = path.basename(file);
        const ex = afterLoad.exclusive ? 'EX' : 'shared';
        process.stdout.write(`#${round} ${path.basename(file)} load=${loadMs}ms afterLoad=${ex} ao=${afterLoad.audioOutParams ? afterLoad.audioOutParams.samplerate : 'none'} err=${afterLoad.errorCode} seek=${seek ? (seek.trace ? seek.trace.failure ?? 'ok' : 'no-trace') : '-'}\n`);
    }
    session.dispose();
    const result = { rows };
    fs.writeFileSync(path.join(ARTIFACTS, 'ao-switch-diag.json'), `${JSON.stringify(result, null, 2)}\n`);
};

run().catch(error => {
    console.error(error);
    process.exit(1);
});
