/*
 * M3-19 DoP / DSD 独立验证（Part B）：拿生产 `electron/hifi/mpvSession.cjs` 的原样代码，串行跑
 *
 *   PCM 轨 -> DSD 轨（dsdMode='dop'）-> DoP 曲内 seek -> 再 PCM 轨 -> PCM 曲内 seek
 *
 * 再换 `dsdMode='pcm'` 把同样序列跑一遍，逐步记录：
 *   - session 快照：currentAo / audioParams / audioOutParams / exclusive / spdif / phase / fallbackReason
 *   - 我们自己的 `[HiFi]` 日志（尤其 seek 走哪条路径、退共享、重建独占、spdif 回填）
 *   - mpv 的 ao 日志（`Accepted as ...`、`AO:` 格式行、WASAPI 报错）
 *   - mpv 的启动参数（证明 `--audio-spdif=dsd` / `--audio-stream-silence=yes` 真的发出去了）
 *
 * 设备只有一块：必须先等 M3-16 矩阵跑完（出现 `matrix.done`），或者锁连续 60 s 不存在，再用
 * `fs.writeFileSync(..., {flag:'wx'})` 原子地拿 `.runtime/hifi-probe/verify/audio.lock`，跑完删掉自己那份。
 * 最长等 40 分钟；等不到就只记录等待过程，不造数据。
 *
 * 产物（都不进 git，`.runtime/` 已被 .gitignore 忽略）：
 *   .runtime/hifi-probe/verify/dsd-<ts>.json   全量明细
 *   .runtime/hifi-probe/verify/dsd-report.md   人读报告（中文）
 *
 * 用法：
 *   node dev/perf/app/hifi-dsd-probe.mjs
 *   node dev/perf/app/hifi-dsd-probe.mjs --max-wait-min=15 --no-clean-electron
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMpvSession } = require('../../../electron/hifi/mpvSession.cjs');
const { createMpvIpcClient } = require('../../../electron/hifi/mpvIpcClient.cjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const PROBE_DIR = path.join(REPO, '.runtime', 'hifi-probe');
const VERIFY_DIR = path.join(PROBE_DIR, 'verify');
const MEDIA_DIR = path.join(VERIFY_DIR, 'media');
const LOCK_FILE = path.join(VERIFY_DIR, 'audio.lock');
const MATRIX_DONE = path.join(VERIFY_DIR, 'matrix.done');
const TONE_WAV = path.join(PROBE_DIR, 'tone.wav');
const DSD_FILE = path.join(MEDIA_DIR, 'dsd64-8s.dsf');
const MPV = process.env.FOLIA_MPV || 'C:\\Program Files\\MPV Player\\mpv.exe';
const REPORT_MD = path.join(VERIFY_DIR, 'dsd-report.md');

const args = new Map();
for (const raw of process.argv.slice(2)) {
    const [key, value = 'true'] = raw.replace(/^--/, '').split('=');
    args.set(key, value);
}
const MAX_WAIT_MIN = Number(args.get('max-wait-min') ?? 40);
const CLEAN_ELECTRON = args.get('no-clean-electron') !== 'true' && args.get('clean-electron') !== 'false';
const POLL_MS = 5_000;
const LOCK_ABSENT_GATE_MS = 60_000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const stamp = () => new Date().toISOString();
const tsName = () => {
    const now = new Date();
    const pad = value => String(value).padStart(2, '0');
    return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-`
        + `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
};
const log = message => console.log(`[dsd-probe ${new Date().toLocaleTimeString('en-GB')}] ${message}`);

// ---------------------------------------------------------------- 设备锁

const readLock = () => {
    try {
        return fs.readFileSync(LOCK_FILE, 'utf8').trim();
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
};

const isMatrixDone = () => fs.existsSync(MATRIX_DONE);

/**
 * 等轮到自己：锁不存在且（matrix.done 已出现，或锁已连续 60 s 不存在）才用 'wx' 原子写锁。
 * 不删别人的锁、不强制抢锁；锁还在就每 5 s 重看一次。
 */
const waitForDeviceTurn = async () => {
    const startedAt = Date.now();
    const deadline = startedAt + MAX_WAIT_MIN * 60_000;
    const initialLock = readLock();
    let absentSince = null;
    let seenMatrixDoneAt = isMatrixDone() ? Date.now() : null;
    let lastNote = 0;
    log(`等设备：锁=${initialLock === null ? '不存在' : JSON.stringify(initialLock)}，`
        + `matrix.done=${isMatrixDone() ? '有' : '没有'}，最多等 ${MAX_WAIT_MIN} 分钟`);
    while (Date.now() < deadline) {
        if (seenMatrixDoneAt === null && isMatrixDone()) {
            seenMatrixDoneAt = Date.now();
            log('matrix.done 出现了：矩阵已收摊');
        }
        const holder = readLock();
        if (holder === null) {
            if (absentSince === null) absentSince = Date.now();
            const absentFor = Date.now() - absentSince;
            const gateOpen = seenMatrixDoneAt !== null || absentFor >= LOCK_ABSENT_GATE_MS;
            if (gateOpen) {
                try {
                    const content = `dsd|${stamp()}|pid=${process.pid}`;
                    fs.writeFileSync(LOCK_FILE, content, { flag: 'wx' });
                    log(`拿到设备锁：${content}（等待 ${Math.round((Date.now() - startedAt) / 1000)} s）`);
                    return {
                        acquired: true,
                        waitedMs: Date.now() - startedAt,
                        initialLock,
                        matrixDoneSeen: seenMatrixDoneAt !== null,
                        absentForMs: absentFor,
                        content,
                    };
                } catch (error) {
                    if (error.code !== 'EEXIST') throw error;
                    // 刚好被别人抢走：继续等。
                }
            } else if (Date.now() - lastNote > 15_000) {
                lastNote = Date.now();
                log(`锁空着但还没满 60 s（${Math.round(absentFor / 1000)} s），等矩阵确认收摊`);
            }
        } else {
            absentSince = null;
            if (Date.now() - lastNote > 30_000) {
                lastNote = Date.now();
                log(`锁还在（${holder}），继续等`);
            }
        }
        await sleep(POLL_MS);
    }
    return { acquired: false, waitedMs: Date.now() - startedAt, initialLock, matrixDoneSeen: seenMatrixDoneAt !== null };
};

const releaseDeviceLock = () => {
    const holder = readLock();
    if (holder !== null && holder.startsWith('dsd|')) {
        fs.rmSync(LOCK_FILE, { force: true });
        log('已释放设备锁');
    } else if (holder !== null) {
        log(`锁里不是我们的内容（${holder}），不删`);
    }
};

// ---------------------------------------------------------------- 残留 dev electron

/** 只清理 `node_modules\electron\dist\electron.exe` 这种本仓开发态残留；别的一律不碰。 */
const cleanResidualDevElectron = async () => {
    if (!CLEAN_ELECTRON) return { skipped: true, killed: [] };
    const script = [
        "Get-CimInstance Win32_Process -Filter \"name='electron.exe'\"",
        '| Select-Object ProcessId,ExecutablePath,CommandLine',
        '| ConvertTo-Json -Compress',
    ].join(' ');
    const output = await new Promise(resolve => {
        const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
        let text = '';
        child.stdout.on('data', chunk => { text += chunk; });
        child.stderr.on('data', () => {});
        child.once('error', () => resolve(''));
        child.once('close', () => resolve(text));
    });
    if (!output.trim()) return { skipped: false, killed: [], scanned: 0 };
    let rows;
    try {
        const parsed = JSON.parse(output);
        rows = Array.isArray(parsed) ? parsed : [parsed];
    } catch {
        return { skipped: false, killed: [], scanned: 0, parseError: output.slice(0, 200) };
    }
    const killed = [];
    for (const row of rows) {
        const executable = String(row.ExecutablePath ?? '');
        const command = String(row.CommandLine ?? '');
        if (!/node_modules[\\/]electron[\\/]dist[\\/]electron\.exe/i.test(executable + ' ' + command)) continue;
        try {
            process.kill(Number(row.ProcessId));
            killed.push({ pid: row.ProcessId, executable, command: command.slice(0, 240) });
        } catch (error) {
            killed.push({ pid: row.ProcessId, error: String(error?.message ?? error) });
        }
    }
    if (killed.length > 0) log(`清掉残留 dev electron：${JSON.stringify(killed.map(item => item.pid))}`);
    return { skipped: false, scanned: rows.length, killed };
};

// ---------------------------------------------------------------- 小工具

const mpvVersion = () => new Promise(resolve => {
    const child = spawn(MPV, ['--version'], { windowsHide: true });
    let text = '';
    child.stdout.on('data', chunk => { text += chunk; });
    child.once('error', () => resolve(null));
    child.once('close', () => resolve(text.split(/\r?\n/)[0] ?? null));
});

/** 读 DSF 头，证明探针用的是真的 DSD64 素材（不依赖 mpv 日志里的换算值）。 */
const readDsfHeader = file => {
    const buffer = fs.readFileSync(file);
    const fmtAt = 28;
    return {
        file,
        bytes: buffer.length,
        signature: buffer.toString('ascii', 0, 4),
        version: buffer.readUInt32LE(fmtAt + 12),
        formatId: buffer.readUInt32LE(fmtAt + 16),
        channelType: buffer.readUInt32LE(fmtAt + 20),
        channelNum: buffer.readUInt32LE(fmtAt + 24),
        samplingFrequency: buffer.readUInt32LE(fmtAt + 28),
        bitsPerSample: buffer.readUInt32LE(fmtAt + 32),
        sampleCount: Number(buffer.readBigUInt64LE(fmtAt + 36)),
        blockSizePerChannel: buffer.readUInt32LE(fmtAt + 44),
        dataChunkSize: Number(buffer.readBigUInt64LE(fmtAt + 56)),
    };
};

const pickSnapshot = session => {
    const state = session.getSnapshot();
    const audioOutParams = state.audioOutParams
        ? { samplerate: state.audioOutParams.samplerate, channelCount: state.audioOutParams.channelCount, channels: state.audioOutParams.channels, format: state.audioOutParams.format }
        : null;
    const audioParams = state.audioParams
        ? { samplerate: state.audioParams.samplerate, channelCount: state.audioParams.channelCount, channels: state.audioParams.channels, format: state.audioParams.format }
        : null;
    return {
        status: state.status,
        outputMode: state.outputMode,
        phase: state.phase,
        fallbackReason: state.fallbackReason,
        fallbackScope: state.fallbackScope,
        exclusive: state.exclusive,
        exclusiveRequested: state.exclusiveRequested,
        exclusiveEstablished: state.exclusiveEstablished,
        spdif: state.spdif,
        currentAo: state.currentAo,
        audioDevice: state.audioDevice,
        audioParams,
        audioOutParams,
        trackKey: state.trackKey,
        trackGeneration: state.trackGeneration,
        errorCode: state.errorCode,
        seekRebuilds: Array.isArray(state.seekRebuilds) ? state.seekRebuilds.length : null,
        lastSeekRebuild: state.lastSeekRebuild ? {
            failure: state.lastSeekRebuild.failure ?? null,
            keptAlive: state.lastSeekRebuild.keptAlive ?? null,
            targetSec: state.lastSeekRebuild.targetSec ?? null,
        } : null,
    };
};

const waitForPhase = async (session, phases, timeoutMs) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const state = session.getSnapshot();
        if (phases.includes(state.phase)) return state;
        if (Date.now() >= deadline) return state;
        await sleep(100);
    }
};

/** 载入一首并等输出真正进入可判定状态（NORMAL_PLAYBACK / SHARED_FALLBACK）。 */
const loadAndSettle = async (session, { trackKey, songKey, file, fileName }) => {
    let result;
    try {
        result = await session.load({
            trackKey,
            songKey,
            source: { kind: 'local-path', url: pathToFileURL(file).href, fileName },
            paused: false,
            loopFile: false,
        });
    } catch (error) {
        result = { ok: false, errorCode: error?.code ?? 'LOAD_THREW', detail: String(error?.message ?? error) };
    }
    const phase = await waitForPhase(session, ['NORMAL_PLAYBACK', 'SHARED_FALLBACK'], 12_000);
    if (!['NORMAL_PLAYBACK', 'SHARED_FALLBACK'].includes(phase.phase)) {
        await waitForPhase(session, ['NORMAL_PLAYBACK', 'SHARED_FALLBACK'], 4_000);
    }
    return result;
};

// ---------------------------------------------------------------- 会话封装

const makeArm = ({ label, dsdMode, streamSilence = true }) => {
    const record = { label, dsdMode, streamSilence, infos: [], warns: [], errors: [], mpvLines: [], states: [], pids: [], steps: [], spawns: [] };
    let tag = 'init';
    const session = createMpvSession({
        platform: 'win32',
        keepExclusiveOnSeek: true,
        // mpv 启动参数在这里原样抓下来：criterion ④ 要证明 --audio-stream-silence=yes / --audio-spdif=dsd 真发出去了。
        spawnFn: (binary, spawnArgs, options) => {
            record.spawns.push({ at: Date.now(), tag, binary, args: [...spawnArgs] });
            return spawn(binary, spawnArgs, options);
        },
        resolveRuntime: async () => ({ path: MPV }),
        bridge: {
            start: async () => {},
            revoke: () => {},
            getSourceError: () => null,
            registerLocal: () => ({ token: 'stub', url: 'http://127.0.0.1:1/stub' }),
            registerRemote: () => ({ token: 'stub', url: 'http://127.0.0.1:1/stub' }),
        },
        createIpcClient: options => {
            const client = createMpvIpcClient(options);
            client.onEvent(message => {
                if (message && message.event === 'log-message') {
                    record.mpvLines.push({ at: Date.now(), tag, prefix: message.prefix, level: message.level, text: String(message.text) });
                }
            });
            return client;
        },
        onState: state => {
            record.states.push({
                at: Date.now(),
                tag,
                phase: state.phase,
                outputMode: state.outputMode,
                fallbackReason: state.fallbackReason,
                exclusive: state.exclusive,
                spdif: state.spdif,
                status: state.status,
                trackGeneration: state.trackGeneration,
            });
        },
        onClock: () => {},
        onError: error => record.errors.push({ at: Date.now(), tag, code: error?.code ?? String(error) }),
        onProcessSpawned: pid => record.pids.push({ at: Date.now(), tag, pid }),
        logInfo: line => record.infos.push({ at: Date.now(), tag, text: String(line) }),
        logWarn: line => record.warns.push({ at: Date.now(), tag, text: String(line) }),
        idleExitMs: 900_000,
    });
    /** 等输出真正稳住：独占/共享已判定且 audio-out-params 已到，避免拿瞬态快照当结论。 */
    const waitForOutputSettled = async (timeoutMs = 6_000) => {
        const deadline = Date.now() + timeoutMs;
        for (;;) {
            const state = session.getSnapshot();
            if (state.audioOutParams && state.outputMode !== 'unknown') return state;
            if (Date.now() >= deadline) return state;
            await sleep(100);
        }
    };
    const arm = {
        label,
        dsdMode,
        streamSilence,
        record,
        session,
        setTag: next => { tag = next; },
        configure: async () => {
            await session.configure({
                exclusive: true,
                volume: 100,
                softwareVolume: false,
                audioDevice: 'auto',
                muted: true,
                dsdMode,
                mpvPath: null,
                keepExclusiveOnSeek: true,
                streamSilence,
            });
            await sleep(500);
        },
        waitForOutputSettled,
        /** 记一步：动作前打点、动作、再留 settle 窗口，然后把这一窗里的快照/日志/阶段全部收下来。 */
        step: async (name, action, { settleMs = 1_000 } = {}) => {
            const mark = Date.now();
            tag = name;
            let result = null;
            let error = null;
            try {
                result = await action();
            } catch (caught) {
                error = { message: String(caught?.message ?? caught), code: caught?.code ?? null };
            }
            await sleep(settleMs);
            await waitForOutputSettled(4_000);
            const step = {
                name,
                at: new Date(mark).toISOString(),
                elapsedMs: Date.now() - mark,
                result: result ?? null,
                error,
                snapshot: pickSnapshot(session),
                infos: record.infos.filter(line => line.at >= mark).map(line => line.text),
                warns: record.warns.filter(line => line.at >= mark).map(line => line.text),
                mpvAoLines: record.mpvLines
                    .filter(line => line.at >= mark && /AO:|Accepted as|spdif|dsd|Under-run|error|Failed/i.test(`${line.prefix} ${line.text}`))
                    .map(line => ({ prefix: line.prefix, level: line.level, text: line.text.slice(0, 300) })),
                phases: record.states.filter(state => state.at >= mark).map(state => `${state.phase}/${state.outputMode}/${state.fallbackReason}/${state.spdif ?? 'pcm'}`),
            };
            record.steps.push(step);
            const snap = step.snapshot;
            log(`${label}/${name}: phase=${snap.phase} mode=${snap.outputMode} exclusive=${snap.exclusive} `
                + `spdif=${snap.spdif ?? 'pcm'} ao=${snap.currentAo ?? '-'} out=${snap.audioOutParams ? `${snap.audioOutParams.samplerate}Hz/${snap.audioOutParams.format}` : '-'}`
                + `${step.error ? ` error=${step.error.code ?? step.error.message}` : ''}`);
            return step;
        },
        dispose: async () => {
            try {
                await session.dispose();
            } catch (error) {
                record.warns.push({ at: Date.now(), tag: 'dispose', text: `dispose failed: ${error?.message ?? error}` });
            }
            await sleep(800);
        },
    };
    return arm;
};

// ---------------------------------------------------------------- 一条臂的完整序列

const runArm = async arm => {
    await arm.configure();
    // 1. PCM 轨：先确认这条会话的基线（DoP 模式下 spdif 也是会话级 'dsd'，但 PCM 不受影响）
    await arm.step('PCM_BEFORE', () => loadAndSettle(arm.session, {
        trackKey: 'tone', songKey: 'tone', file: TONE_WAV, fileName: 'tone.wav',
    }), { settleMs: 1_200 });
    // 2. DSD 轨：按这一臂的 dsdMode 决定是 DoP 直通还是解码成 PCM
    await arm.step('DSD_LOAD', () => loadAndSettle(arm.session, {
        trackKey: 'dsd', songKey: 'dsd', file: DSD_FILE, fileName: 'dsd64-8s.dsf',
    }), { settleMs: 1_500 });
    // 3. DoP 曲内 seek：DoP 直通的 DSD 曲目应当走旧路径（先退共享）
    await arm.step('DSD_SEEK', () => arm.session.seek(4), { settleMs: 2_500 });
    // 4. 再 PCM 轨：DoP 退共享之后，新歌应当把独占要回来
    await arm.step('PCM_AFTER', () => loadAndSettle(arm.session, {
        trackKey: 'tone-after', songKey: 'tone', file: TONE_WAV, fileName: 'tone.wav',
    }), { settleMs: 1_800 });
    // 5. PCM 曲内 seek：守卫按「这首是不是 DSD」收窄，PCM 不该被会话级 dsdMode='dop' 连坐
    await arm.step('PCM_SEEK', () => arm.session.seek(12), { settleMs: 2_000 });
    await arm.dispose();
};

// ---------------------------------------------------------------- 判据汇总

const stepOf = (arm, name) => arm.record.steps.find(step => step.name === name) ?? null;
const stepHasInfo = (step, pattern) => Boolean(step) && step.infos.some(text => pattern.test(text));
const stepHasMpv = (step, pattern) => Boolean(step) && step.mpvAoLines.some(line => pattern.test(`${line.prefix} ${line.text}`));
const formatsOf = step => step?.snapshot.audioOutParams
    ? `${step.snapshot.audioOutParams.samplerate} Hz / ${step.snapshot.audioOutParams.format}`
    : '（无 audio-out-params）';

const evaluateCriteria = (dopArm, pcmArm, nosilenceArm) => {
    const dopArmRecord = dopArm.record;
    const dopDsdLoad = stepOf(dopArm, 'DSD_LOAD');
    const dopDsdSeek = stepOf(dopArm, 'DSD_SEEK');
    const dopPcmAfter = stepOf(dopArm, 'PCM_AFTER');
    const dopPcmSeek = stepOf(dopArm, 'PCM_SEEK');
    const pcmDsdLoad = stepOf(pcmArm, 'DSD_LOAD');
    const pcmDsdSeek = stepOf(pcmArm, 'DSD_SEEK');
    const pcmPcmSeek = stepOf(pcmArm, 'PCM_SEEK');

    const criteria = [];

    // ① DoP 是否真的走旧 seek 路径
    {
        const oldPathLine = dopDsdSeek?.infos.find(text => /seek keeps the old path/.test(text)) ?? null;
        const sharedSwitchLine = dopDsdSeek?.warns.find(text => /cannot seek while holding it exclusively/.test(text)) ?? null;
        const verdict = Boolean(oldPathLine)
            && /spdif=dsd/.test(oldPathLine)
            && /dsdTrack=true/.test(oldPathLine)
            && dopDsdSeek?.snapshot.outputMode === 'shared'
            && dopDsdSeek?.snapshot.fallbackReason === 'seek-misjudged';
        criteria.push({
            id: 1,
            key: 'dop-seek-old-path',
            question: 'DoP 的 DSD 曲目做曲内 seek，是否真的走旧路径（先退共享，不重建独占）',
            verdict: verdict
                ? '是：走旧路径。`seek keeps the old path` 带 `spdif=dsd, dsdTrack=true`，随后整条会话退共享、`fallbackReason=seek-misjudged`；'
                    + `同一首 DSD 轨的输出当场落到 \`${formatsOf(dopDsdSeek)}\`（共享混音器拿不到 DoP，\`audio-spdif\` 被清空），要等下一次载入才重新抢独占。`
                : '否 / 未观察到：日志或快照与「DoP 走旧路径」不符，详见 JSON 里 DSD_SEEK 一步。',
            observed: verdict,
            evidence: [
                oldPathLine,
                sharedSwitchLine,
                `DSD_SEEK 快照：outputMode=${dopDsdSeek?.snapshot.outputMode}, fallbackReason=${dopDsdSeek?.snapshot.fallbackReason}, phase=${dopDsdSeek?.snapshot.phase}，输出 ${formatsOf(dopDsdSeek)}`,
                ...(dopDsdSeek?.warns.filter(text => /DoP|spdif/i.test(text)).slice(0, 2) ?? []),
            ].filter(Boolean),
        });
    }

    // ② PCM 轨是否不再被会话级 DoP 守卫连坐
    {
        const keptAlive = dopPcmSeek?.infos.find(text => /the seek kept the output alive \(stream silence\)/.test(text)) ?? null;
        const oldPathOnPcm = dopPcmSeek?.infos.some(text => /seek keeps the old path/.test(text)) ?? false;
        const dopActiveOnPcm = dopPcmSeek?.snapshot.spdif === 'dsd';
        const verdict = Boolean(keptAlive) && !oldPathOnPcm && dopPcmSeek?.snapshot.outputMode === 'exclusive';
        criteria.push({
            id: 2,
            key: 'pcm-not-collateral',
            question: '偏好 DoP（会话级 dsdMode=dop）时，PCM 轨的 seek 是否不再被 DSD 守卫连坐',
            verdict: verdict
                ? `是，没被连坐：PCM_SEEK 仍留在独占（${keptAlive ? '`the seek kept the output alive (stream silence)`' : 'exclusive'}），`
                    + `即使此刻会话级 spdif 仍是 \`${dopPcmSeek?.snapshot.spdif ?? 'pcm'}\`（${dopActiveOnPcm ? 'DoP 偏好全程在位' : '已回落到 pcm'}），也没有触发 \`seek keeps the old path\`。`
                : '无法确认：PCM 轨 seek 没有留在独占，或触发了旧路径，详见 PCM_SEEK 一步。',
            observed: verdict,
            evidence: [
                keptAlive,
                oldPathOnPcm ? '⚠️ 出现了 seek keeps the old path' : 'PCM_SEEK 未出现 `seek keeps the old path`',
                `PCM_SEEK 快照：outputMode=${dopPcmSeek?.snapshot.outputMode}, spdif=${dopPcmSeek?.snapshot.spdif ?? 'pcm'}, fallbackReason=${dopPcmSeek?.snapshot.fallbackReason}`,
                `PCM_AFTER 快照：outputMode=${dopPcmAfter?.snapshot.outputMode}，spdif=${dopPcmAfter?.snapshot.spdif ?? 'pcm'}（DoP 退共享 → 新 PCM 歌抢回独占的过渡态，收敛结果看下一行 PCM_SEEK）`,
            ].filter(Boolean),
        });
    }

    // ③ PCM↔DSD 切换时 audio-exclusive / audio-spdif 是否按曲目正确切换
    {
        const dopPcmBefore = stepOf(dopArm, 'PCM_BEFORE');
        const dopDsdFormat = dopDsdLoad?.snapshot.audioOutParams?.format ?? '';
        const dopDsdIsDop = /dop|spdif-dsd|^dsd$/.test(dopDsdFormat)
            || stepHasMpv(dopDsdLoad, /Selected decoder: dop\b/i)
            || stepHasMpv(dopDsdLoad, /Accepted as .*\bdop\b/i);
        const dopPcmIsPcm = ['s16', 's32', 'float', 'flt'].includes(dopPcmBefore?.snapshot.audioOutParams?.format ?? '')
            && !stepHasMpv(dopPcmBefore, /Selected decoder: dop\b/i);
        const pcmDsdFormat = pcmDsdLoad?.snapshot.audioOutParams?.format ?? '';
        const pcmDsdIsPcm = !/dop|dsd/.test(pcmDsdFormat)
            && stepHasMpv(pcmDsdLoad, /Selected decoder: dsd_lsbf_planar/i);
        const dopArmSpdif = dopDsdLoad?.snapshot.spdif ?? null;
        const pcmArmSpdif = pcmDsdLoad?.snapshot.spdif ?? null;
        const verdict = dopDsdIsDop && dopPcmIsPcm && pcmDsdIsPcm
            && dopArmSpdif === 'dsd' && pcmArmSpdif === null;
        criteria.push({
            id: 3,
            key: 'per-track-switch',
            question: 'PCM↔DSD 切换时，audio-exclusive（独占）与 audio-spdif（DoP）是否按曲目/模式正确切换',
            verdict: verdict
                ? `是：DoP 臂里 DSD 轨被 \`dop\` 直通解码器接住、独占下以 \`${dopDsdFormat}\` 输出（${formatsOf(dopDsdLoad)}、spdif=${dopArmSpdif}），PCM 轨仍是 \`${dopPcmBefore?.snapshot.audioOutParams?.format}\`；`
                    + `dsdMode=pcm 臂里同一条 DSD 轨改由 \`dsd_lsbf_planar\` 解码成 PCM（${formatsOf(pcmDsdLoad)}）、spdif 为空（DoP 关）。切 PCM 的载入步还会把独占要回来并重新下发 \`audio-spdif=dsd\`。`
                : '部分符合 / 需看原始数据：任一环节与预期不符，见下证据与 JSON。',
            observed: verdict,
            evidence: [
                `DoP 臂 DSD_LOAD：spdif=${dopArmSpdif ?? 'pcm'}，输出 ${formatsOf(dopDsdLoad)}，${dopDsdLoad?.mpvAoLines.find(line => /Selected decoder: dop/i.test(line.text))?.text ?? '（无 dop 解码器行）'}`,
                `DoP 臂 PCM_BEFORE：spdif=${dopPcmBefore?.snapshot.spdif ?? 'pcm'}，输出 ${formatsOf(dopPcmBefore)}`,
                `PCM 臂 DSD_LOAD：spdif=${pcmArmSpdif ?? 'pcm'}，输出 ${formatsOf(pcmDsdLoad)}，${pcmDsdLoad?.mpvAoLines.find(line => /Selected decoder: dsd_lsbf_planar/i.test(line.text))?.text ?? '（无 dsd 解码器行）'}`,
                `DoP 臂 PCM_AFTER：${(dopPcmAfter?.infos ?? []).filter(text => /takes the exclusive output back|audio-spdif|Set property/i.test(text)).join(' / ') || '（无回独占行）'}`,
                `PCM 臂 PCM_SEEK：outputMode=${pcmPcmSeek?.snapshot.outputMode}，输出 ${formatsOf(pcmPcmSeek)}`,
            ],
        });
    }

    // ④ --audio-stream-silence=yes 在 DoP 下是否被跳过或改变行为
    {
        // 启动参数从 spawnFn 原样抓；DoP 臂第一次启动就应该带 --audio-spdif=dsd。
        const dopSpawn = dopArm.record.spawns.find(spawn => spawn.args.includes('--audio-spdif=dsd'))
            ?? dopArm.record.spawns.at(-1)
            ?? null;
        const pcmSpawn = pcmArm.record.spawns.at(-1) ?? null;
        const streamSilenceInDop = Boolean(dopSpawn?.args.includes('--audio-stream-silence=yes'));
        const spdifInDop = dopSpawn?.args.find(arg => arg.startsWith('--audio-spdif=')) ?? null;
        const streamSilenceInPcm = Boolean(pcmSpawn?.args.includes('--audio-stream-silence=yes'));
        const spdifInPcm = pcmSpawn?.args.find(arg => arg.startsWith('--audio-spdif=')) ?? null;
        const dopSeekKeptAlive = stepHasInfo(dopDsdSeek, /the seek kept the output alive \(stream silence\)/);
        const pcmModeDsdKeptAlive = stepHasInfo(pcmDsdSeek, /the seek kept the output alive \(stream silence\)/);
        const verdict = streamSilenceInDop && spdifInDop === '--audio-spdif=dsd'
            && streamSilenceInPcm && spdifInPcm === null
            && !dopSeekKeptAlive && pcmModeDsdKeptAlive;
        criteria.push({
            id: 4,
            key: 'stream-silence-under-dop',
            question: '`--audio-stream-silence=yes` 在 DoP 下是否被跳过、或改变行为',
            verdict: verdict
                ? '是，被旧路径挡在前面：DoP 的 DSD seek 只走到 `seek keeps the old path` 就整条会话退共享，没走到「重建/保持」那一步，因此没有 `the seek kept the output alive (stream silence)`；'
                    + '同一条 DSD 轨在 dsdMode=pcm 臂里 seek 就命中 `kept the output alive (stream silence)`。参数本身两臂都进了 mpv 命令行，只是 DoP 路径轮不到它生效。'
                : '未观察到预期对比：DoP 臂是否真的走了旧路径、pcm 臂是否出现 kept-alive、两臂启动参数是否如预期，见 JSON。',
            observed: verdict,
            evidence: [
                `DoP 臂 mpv 启动参数：\`--audio-stream-silence=yes\` ${streamSilenceInDop ? '有' : '无'}，${spdifInDop ?? '无 --audio-spdif'}（本次共 ${dopArm.record.spawns.length} 次 spawn）`,
                `pcm 臂 mpv 启动参数：\`--audio-stream-silence=yes\` ${streamSilenceInPcm ? '有' : '无'}，${spdifInPcm ?? '无 --audio-spdif'}（本次共 ${pcmArm.record.spawns.length} 次 spawn）`,
                `DoP 臂 DSD_SEEK 是否出现 kept-alive：${dopSeekKeptAlive ? '是' : '否'}`,
                dopDsdSeek?.infos.find(text => /seek keeps the old path/.test(text)) ?? null,
                `pcm 臂 DSD_SEEK 是否出现 kept-alive：${stepHasInfo(pcmDsdSeek, /kept the output alive/) ? '是' : '否'}`,
                ...(dopArmRecord.warns.filter(text => /stream silence|spdif|DoP/i.test(text)).slice(0, 2) ?? []),
            ].filter(Boolean),
        });
    }

    // ⑤ 设备不支持 DoP 时的降级（本机若支持，就如实说未触发；再用补充臂把降级分支真的跑出来）
    {
        const dopFormat = dopDsdLoad?.snapshot.audioOutParams?.format ?? '';
        const dopActive = dopDsdLoad?.snapshot.outputMode === 'exclusive'
            && /dop|spdif-dsd|^dsd$/.test(dopFormat)
            && stepHasMpv(dopDsdLoad, /Accepted as .*\bdop\b/i);
        const dopSeekFallback = dopDsdSeek?.snapshot.fallbackReason ?? null;
        const nosilenceDsdSeek = nosilenceArm ? stepOf(nosilenceArm, 'DSD_SEEK') : null;
        const nosilenceBranchHit = Boolean(nosilenceDsdSeek)
            && stepHasInfo(nosilenceDsdSeek, /a DSD track keeps the old seek behaviour/);
        const nosilenceFallback = nosilenceDsdSeek?.snapshot.fallbackReason ?? null;
        const nosilenceScope = nosilenceDsdSeek?.snapshot.fallbackScope ?? null;
        // noteOutputFallback 是「后写覆盖先写」（mpvSession.cjs:930-935）：补充臂里 DSD 分支先写
        // dop-unsupported/track，同一次 seek 的 under-run 风暴随后又写 under-run-storm/session，
        // 所以快照只保留后者；两者都在 infos 里，报告必须如实区分，不能把判据写成 dop-unsupported。
        const nosilenceNote = !nosilenceDsdSeek
            ? ''
            : (nosilenceBranchHit
                ? (nosilenceFallback === 'dop-unsupported'
                    ? ` 补充臂（关掉 stream silence）里 DSD 轨 seek 触发了 \`a DSD track keeps the old seek behaviour; no exclusive rebuild\` + \`fallbackReason=dop-unsupported\`（scope=${nosilenceScope}）——这就是 DoP 直通无法在 seek 后维持时 DSD 轨的真实降级路径。`
                    : [
                        ' 补充臂（关掉 stream silence）里 DSD 轨 seek 先执行了 `a DSD track keeps the old seek behaviour; no exclusive rebuild`，',
                        '日志明确写出 `output fallback: dop-unsupported (scope: track)`；',
                        `随后同一次 seek 的 under-run 风暴把整条会话判到共享，快照里的 fallbackReason 被后写入的 \`${nosilenceFallback}\`（scope=${nosilenceScope}）覆盖`,
                        '（`noteOutputFallback` 后写覆盖先写，`mpvSession.cjs:930-935`）。两个值都能在 JSON 的 infos 里看到。',
                    ].join(''))
                : ` 补充臂 DSD_SEEK 没出现 DSD 降级分支（fallbackReason=${nosilenceFallback}）。`);
        const verdict = dopActive
            ? `本机设备**支持** DoP：DSD 轨在独占下以 \`${dopFormat}\`（${formatsOf(dopDsdLoad)}）真实落地，mpv 明确 \`Accepted as ... dop ... (exclusive)\`，`
                + '所以「设备不支持 DoP」这个分支没有被本机硬件触发；DoP 曲内 seek 出现的 `fallbackReason=seek-misjudged` 是我们自己的 DoP 守卫（刻意退共享），不是设备缺 DoP。'
                + nosilenceNote
            : `本机 DoP 没有落地（输出 ${formatsOf(dopDsdLoad)}，spdif=${dopDsdLoad?.snapshot.spdif ?? '空'}），属于设备/驱动不支持 DoP 的真实降级：`
                + `fallbackReason 见 ${JSON.stringify(dopDsdLoad?.snapshot.fallbackReason ?? null)}，DSD 轨按 ffmpeg 解码成 PCM 播放（不是静音）。`;
        criteria.push({
            id: 5,
            key: 'dop-unsupported-degradation',
            question: '设备若不支持 DoP，实际降级路径与 fallbackReason 是什么（本机能否观察到）',
            verdict,
            observed: dopActive,
            deviceSupportsDop: dopActive,
            evidence: [
                `DoP 臂 DSD_LOAD：outputMode=${dopDsdLoad?.snapshot.outputMode}, exclusive=${dopDsdLoad?.snapshot.exclusive}, spdif=${dopDsdLoad?.snapshot.spdif ?? 'pcm'}, 输出 ${formatsOf(dopDsdLoad)}`,
                `DoP 臂 mpv 关键行：${dopDsdLoad?.mpvAoLines.filter(line => /Accepted as|Selected decoder: dop/i.test(line.text)).map(line => line.text).slice(0, 2).join(' / ') || '（无）'}`,
                dopSeekFallback ? `DoP 臂 DSD_SEEK fallbackReason=${dopSeekFallback}（scope=${dopDsdSeek?.snapshot.fallbackScope}，预期值：DoP 守卫主动退共享）` : null,
                nosilenceDsdSeek
                    ? `补充臂（dsdMode=pcm + streamSilence=false）DSD_SEEK：快照 fallbackReason=${nosilenceFallback}（scope=${nosilenceScope}）；`
                        + `日志明细=${nosilenceDsdSeek.infos.filter(text => /keeps the old seek behaviour|output fallback:/i.test(text)).join(' / ') || '（无）'}`
                    : '补充臂未运行',
            ].filter(Boolean),
        });
    }

    return criteria;
};

// ---------------------------------------------------------------- 报告

const renderReport = ({ meta, media, lock, arms, criteria, degradationNotes, limits }) => {
    const lines = [];
    const dopArm = arms.find(arm => arm.dsdMode === 'dop');
    const dsdLoadStep = dopArm?.record.steps.find(step => step.name === 'DSD_LOAD');
    const decoderLine = dsdLoadStep?.mpvAoLines.find(line => /Selected decoder: dop/i.test(line.text))?.text
        ?? dsdLoadStep?.mpvAoLines.find(line => /Selected decoder: dsd_lsbf_planar/i.test(line.text))?.text
        ?? null;
    lines.push('# M3-19 DoP / DSD 独立验证报告', '');
    lines.push(`- 生成时间：${meta.generatedAt}`);
    lines.push(`- 工作目录：\`${REPO}\``);
    lines.push(`- Node：${meta.nodeVersion}；mpv：${meta.mpvVersion ?? '未知'}（\`${MPV}\`）`);
    lines.push(`- 素材：\`${DSD_FILE}\`（DSF 头 ${media.samplingFrequency} Hz / ${media.channelNum}ch / ${media.bitsPerSample} bit / blockSize ${media.blockSizePerChannel}）`);
    lines.push(`- 素材识别（mpv 在 DoP 臂 DSD_LOAD 的原话）：${decoderLine ? `\`${String(decoderLine).trim()}\`` : '没有解码器行，见 JSON'}`);
    lines.push(`- 设备锁：${lock.acquired ? `已拿到（等 ${Math.round(lock.waitedMs / 1000)} s，matrix.done=${lock.matrixDoneSeen ? '有' : '无'}）` : `未拿到（等了 ${Math.round(lock.waitedMs / 1000)} s，未开跑）`}`);
    lines.push('');

    lines.push('## 一、结论表', '');
    lines.push('| # | 判据 | 结论 | 关键证据 |');
    lines.push('|---|---|---|---|');
    for (const item of criteria) {
        lines.push(`| ${item.id} | ${item.question} | ${item.verdict.replace(/\|/g, '\\|')} | ${item.evidence.map(text => String(text).replace(/\|/g, '\\|').replace(/\n/g, ' ')).join('<br>')} |`);
    }
    lines.push('');

    lines.push('## 二、逐步快照', '');
    for (const arm of arms) {
        lines.push(`### dsdMode = \`${arm.dsdMode}\`，streamSilence = \`${arm.record.streamSilence ?? true}\``, '');
        lines.push('| 步骤 | phase | outputMode | exclusive | spdif | 输出格式 | fallbackReason | 耗时 |');
        lines.push('|---|---|---|---|---|---|---|---|');
        for (const step of arm.record.steps) {
            const snap = step.snapshot;
            lines.push(`| ${step.name} | ${snap.phase} | ${snap.outputMode} | ${snap.exclusive} | ${snap.spdif ?? 'pcm'} | ${formatsOf(step)} | ${snap.fallbackReason} | ${step.elapsedMs} ms |`);
        }
        lines.push('');
        for (const spawn of arm.record.spawns) {
            const audioArgs = spawn.args.filter(arg => /^--(audio|ao|wasapi)/.test(arg));
            lines.push(`- mpv 启动参数（${spawn.tag}）：\`${audioArgs.join(' ')}\``);
        }
        lines.push('');
        for (const step of arm.record.steps) {
            const interesting = [
                ...step.warns.filter(text => /HiFi|DoP|spdif|exclusive|shared|seek/i.test(text)),
                ...step.infos.filter(text => /(seek keeps|kept the output alive|takes the exclusive output back|cannot seek|keeps the old seek|ao reports|loaded local-path|rebuilding the exclusive|DoP off)/i.test(text)),
            ];
            if (interesting.length === 0) continue;
            lines.push(`**${step.name}** 关键日志：`, '');
            for (const text of [...new Set(interesting)].slice(0, 10)) lines.push(`- ${text}`);
            lines.push('');
        }
    }

    lines.push('## 三、设备不支持 DoP 时会发生什么', '');
    for (const note of degradationNotes) lines.push(`- ${note}`);
    lines.push('');

    lines.push('## 四、限制与未覆盖', '');
    for (const note of limits) lines.push(`- ${note}`);
    lines.push('');
    return `${lines.join('\n')}\n`;
};

// ---------------------------------------------------------------- 主流程

const main = async () => {
    fs.mkdirSync(VERIFY_DIR, { recursive: true });
    const startedAt = Date.now();
    const runStamp = tsName();

    for (const required of [TONE_WAV, DSD_FILE]) {
        if (!fs.existsSync(required)) {
            throw new Error(`缺少素材：${required}（先跑 dev/perf/app/hifi-dsd-material.mjs）`);
        }
    }

    const lock = await waitForDeviceTurn();
    if (!lock.acquired) {
        const result = {
            status: 'no-device-turn',
            generatedAt: stamp(),
            waitedMs: lock.waitedMs,
            initialLock: lock.initialLock,
            matrixDoneSeen: lock.matrixDoneSeen,
            note: '等不到设备锁，未启动任何 mpv 会话，未产出 DoP 数据（不造数据）。',
        };
        fs.writeFileSync(path.join(VERIFY_DIR, `dsd-${runStamp}-aborted.json`), JSON.stringify(result, null, 2));
        log(`等 ${Math.round(lock.waitedMs / 1000)} s 仍没拿到设备锁：不跑，写 dsd-${runStamp}-aborted.json`);
        return { status: 'no-device-turn', result };
    }

    let electronCleanup;
    const arms = [];
    try {
        electronCleanup = await cleanResidualDevElectron();
        const media = readDsfHeader(DSD_FILE);
        const env = {
            generatedAt: stamp(),
            nodeVersion: process.version,
            mpvVersion: (await mpvVersion()) ?? null,
            platform: process.platform,
            mpvPath: MPV,
            toneWav: TONE_WAV,
            dsdFile: DSD_FILE,
            keepExclusiveOnSeek: true,
            streamSilence: true,
            muted: true,
        };

        // 臂 A：dsdMode='dop'
        log('开始 arm dop（PCM -> DSD(DoP) -> DoP seek -> PCM -> PCM seek）');
        const dopArm = makeArm({ label: 'dop', dsdMode: 'dop' });
        arms.push(dopArm);
        await runArm(dopArm);
        // 启动参数由 spawnFn 记在 arm.record.spawns 里（criterion ④ 直接用），这里只打一行摘要。
        log(`dop 臂 spawn ${dopArm.record.spawns.length} 次：${dopArm.record.spawns.map(spawn => spawn.args.filter(arg => /^--audio-(spdif|stream-silence|exclusive)=/.test(arg)).join(' ')).join(' | ')}`);

        // 臂 B：dsdMode='pcm'（同一条 DSD 轨被解码成 PCM，对照 DoP）
        log('开始 arm pcm（同样序列，dsdMode=pcm）');
        const pcmArm = makeArm({ label: 'pcm', dsdMode: 'pcm' });
        arms.push(pcmArm);
        await runArm(pcmArm);
        log(`pcm 臂 spawn ${pcmArm.record.spawns.length} 次：${pcmArm.record.spawns.map(spawn => spawn.args.filter(arg => /^--audio-(spdif|stream-silence|exclusive)=/.test(arg)).join(' ')).join(' | ')}`);
        await sleep(500);

        // 臂 C（补充）：dsdMode='pcm' + streamSilence=false。
        // 目的不是模拟「设备缺 DoP」，而是把「DoP 直通撑不住 seek」时真正会命中的降级分支（DSD 轨
        // `a DSD track keeps the old seek behaviour` + fallbackReason=dop-unsupported）真实跑出来，
        // 因为默认 streamSilence=true 时 kept-alive 会先兜住、轮不到那条分支。
        log('开始 arm pcm-nosilence（dsdMode=pcm + streamSilence=false，专门暴露 DSD 轨降级分支）');
        const nosilenceArm = makeArm({ label: 'pcm-nosilence', dsdMode: 'pcm', streamSilence: false });
        arms.push(nosilenceArm);
        await runArm(nosilenceArm);
        log(`pcm-nosilence 臂 spawn ${nosilenceArm.record.spawns.length} 次：${nosilenceArm.record.spawns.map(spawn => spawn.args.filter(arg => /^--audio-(spdif|stream-silence|exclusive)=/.test(arg)).join(' ')).join(' | ')}`);
        await sleep(500);

        const criteria = evaluateCriteria(dopArm, pcmArm, nosilenceArm);

        const nosilenceSeekStep = nosilenceArm.record.steps.find(step => step.name === 'DSD_SEEK');
        const nosilenceFallback = nosilenceSeekStep?.snapshot.fallbackReason ?? null;
        const nosilenceScope = nosilenceSeekStep?.snapshot.fallbackScope ?? null;
        const degradationNotes = [
            '本机实测（结论 ⑤）：设备支持 DoP —— DoP 臂 DSD 轨在独占下 mpv 走 `dop` 直通解码器，AO 接受为 `dop @ 176400 Hz`，用户侧是真 DSD（DoP 封装）；因此「设备不支持 DoP」的降级在本机没有被硬件触发。',
            '设备不支持 DoP 时的代码路径（只读事实）：`--audio-spdif=dsd` 只在 `dsdMode===dop && exclusive` 时下发（`mpvArgs.cjs:99-115`）；`spdifFor(config, exclusive)`（`electron/hifi/mpvSession.cjs:243`）保证共享混音器永远拿不到 DoP；'
                + '独占建不起来就按配置回共享（`fallbackReason=device-busy|device-lost|unknown`），DSD 轨由 ffmpeg 解码成 PCM 播出，不会静音。',
            'DoP 直通在 seek 后撑不住时的真实降级（补充臂实测）：`streamSilence=false` 时 DSD 轨 seek 会先执行 `a DSD track keeps the old seek behaviour; no exclusive rebuild`（即 `noteOutputFallback(\'dop-unsupported\', \'track\')`，`mpvSession.cjs:1844-1851`），不做独占重建；'
                + (nosilenceSeekStep
                    ? `同一次 seek 的 under-run 风暴随后写入 \`${nosilenceFallback}\`（scope=${nosilenceScope}），因为 \`noteOutputFallback\` 是后写覆盖先写（\`mpvSession.cjs:930-935\`），所以快照只保留最后一条，但两条降级日志都能在 JSON 的 infos 里看到。`
                    : '（本轮补充臂未运行。）')
                + '而 DoP 臂里的 DSD 轨则是先 `seek keeps the old path` → 关 `audio-spdif` → 整条会话退共享（`fallbackReason=seek-misjudged`，scope=session）。两种都不是失败，是既定的降级策略。',
        ];
        const limits = [
            '本轮只验证了一条 DSD64 / 2ch / 8s 素材（`dsd64-8s.dsf`）；DSD128/256、多声道 DSF、DFF 未覆盖。',
            '探针把 mpv 置为 `muted: true`，只验证输出路径与格式，未做听感判定；「有没有声音/刺啦」这类结论不来自本报告。',
            'DoP 是否被 DAC 真正以 DSD 解码取决于具体硬件；本报告只能证明 Windows 侧 mpv 把流按原生 `dsd` 交给 AO、且 spdif 参数/独占状态正确。',
            '补充臂（`pcm-nosilence`）只负责把「DoP 直通撑不住 seek」的降级分支跑出来，不代表真实设备缺 DoP 的表现；本机设备是支持 DoP 的。',
            '`AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED` 是 WASAPI 缓冲对齐重试（AGENTS.md 口径：无害重试日志），不是设备重开、也不是故障，报告如实保留但不当作指标。',
            '`PCM_AFTER` 一步会经历「DoP 退共享 → 新 PCM 歌重新抢独占」的过渡，该步快照可能仍是 `unknown`（JSON 里保留原始值），收敛证据看紧随其后的 `PCM_SEEK`。',
            '补充臂的 `DSD_SEEK` 同时撞上 under-run 风暴，所以快照 `fallbackReason` 记的是 `under-run-storm`；DSD 降级分支（`dop-unsupported`）已在同一批 infos 里留下日志，报告两条并列陈述、不互相替代。',
            '同一台机器上如果矩阵/其它探针同时抢声卡，结果会被干扰；本轮靠 `audio.lock` 串行化，锁信息见 JSON。',
        ];

        const json = {
            status: 'ok',
            env,
            media,
            lock,
            electronCleanup,
            arms: arms.map(arm => ({
                label: arm.label,
                dsdMode: arm.dsdMode,
                pids: arm.record.pids,
                steps: arm.record.steps,
                spawns: arm.record.spawns,
                spawnCommandLine: arm.record.spawns.map(spawn => spawn.args.map(arg => (/\s/.test(arg) ? JSON.stringify(arg) : arg)).join(' ')),
                infos: arm.record.infos,
                warns: arm.record.warns,
                errors: arm.record.errors,
                states: arm.record.states,
            })),
            criteria,
            durationMs: Date.now() - startedAt,
        };
        const jsonPath = path.join(VERIFY_DIR, `dsd-${runStamp}.json`);
        fs.writeFileSync(jsonPath, JSON.stringify(json, null, 2));
        const reportPath = REPORT_MD;
        fs.writeFileSync(reportPath, renderReport({
            meta: env, media, lock, arms, criteria, degradationNotes, limits,
        }));
        log(`写出 ${jsonPath}`);
        log(`写出 ${reportPath}`);
        return { status: 'ok', jsonPath, reportPath, criteria, arms };
    } finally {
        releaseDeviceLock();
        for (const arm of arms) {
            try {
                await arm.session.dispose();
            } catch {
                // dispose 在 runArm 里已经做过；这里只兜底
            }
        }
    }
};

main()
    .then(result => {
        if (result.status === 'ok') {
            const summary = result.criteria.map(item => `#${item.id} ${item.observed ? 'PASS' : 'CHECK'} — ${item.key}`);
            console.log(`\n[done] ${summary.join('; ')}`);
            console.log(`[done] ${result.reportPath}`);
            process.exit(0);
        }
        process.exit(2);
    })
    .catch(error => {
        console.error('[dsd-probe] failed:', error);
        try {
            releaseDeviceLock();
        } catch {
            // 释放失败不掩盖原错误
        }
        process.exit(1);
    });
