#!/usr/bin/env node
/**
 * 静态 preamp 真机探针：在真实独占 WASAPI 上反复调 preamp、切预设、切歌、拖动进度条。
 *
 * 直接驱动生产 `electron/hifi/mpvSession.cjs`（不开窗口、不点击 UI）。默认在
 * `.runtime/hifi-probe/preamp-probe/` 生成两首同格式的合成音频（30 s、48 kHz、立体声）；
 * 要边测边听真实歌曲时用 `--file-a=<a.flac> --file-b=<b.flac>`（两首建议同采样率/声道/格式）。
 *
 * 用法：
 *   node dev/perf/app/hifi-preamp-probe.mjs --muted=true  --tag=preamp-muted
 *   node dev/perf/app/hifi-preamp-probe.mjs --muted=false --tag=preamp-unmuted
 *
 * 产物（`.runtime/hifi-probe/verify/`，不提交）：
 *   preamp-<tag>-<ts>.json + preamp-<tag>-<ts>-report.md
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMpvSession } = require('../../../electron/hifi/mpvSession.cjs');
const { createMpvIpcClient } = require('../../../electron/hifi/mpvIpcClient.cjs');
const { toFileUrl } = require('../../../electron/hifi/localPathSource.cjs');
const { buildEqualizerAf } = require('../../../electron/hifi/equalizerFilter.cjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.FOLIA_PROBE_ROOT ? path.resolve(process.env.FOLIA_PROBE_ROOT) : path.resolve(HERE, '..', '..', '..');
const VERIFY_DIR = path.join(ROOT, '.runtime', 'hifi-probe', 'verify');
const LOCK_PATH = path.join(VERIFY_DIR, 'audio.lock');
const MPV_PATH = process.env.FOLIA_PROBE_MPV || 'C:\\Program Files\\MPV Player\\mpv.exe';

const args = new Map();
for (const raw of process.argv.slice(2)) {
    const [key, value = 'true'] = raw.replace(/^--/, '').split('=');
    args.set(key, value);
}
const MUTED = ['1', 'true', 'yes', 'on'].includes(String(args.get('muted') || 'false').toLowerCase());
const TAG = (args.get('tag') || (MUTED ? 'preamp-muted' : 'preamp-unmuted')).replace(/[^a-zA-Z0-9._-]/g, '-');
const AUDIO_DEVICE = args.get('audio-device') || 'auto';
const ACTION_COUNT = Math.max(50, Number(args.get('actions')) || 54);
const ACTION_GAP_MS = Math.max(20, Number(args.get('gap-ms')) || 200);
const WARMUP_MS = Math.max(500, Number(args.get('warmup-ms')) || 1800);
const COOLDOWN_MS = Math.max(500, Number(args.get('cooldown-ms')) || 1800);
const SAMPLE_MS = 100;

const PRESETS = {
    loudness: { gains: [12, 7.6, 3.9, 2.4, 0.7, -0.2, -0.5, -0.9, 0.5, 12], preampDb: -12.6 },
    harman: { gains: [8.3, 5.6, 1.1, -0.3, 0, 0, 0, 0, 0, 0], preampDb: -8.9 },
    deharsh: { gains: [0, 0, 0, 0, 0, -0.5, -1.5, -3, -2.5, -1], preampDb: 0 },
    gentle: { gains: [-7.5, -4.8, -0.6, 0.7, 0, 0, 0.1, -0.1, -1.2, 0.9], preampDb: -1.4 },
    live: { gains: [0.2, 0.4, -0.2, -0.6, 0.1, -0.3, 1.9, -1.2, 0.9, 12], preampDb: -12.6 },
    classical: { gains: [-8.3, -5.6, -1.1, 0.3, 0, 0, 0, 0, 0, 0], preampDb: 0 },
    electronic: { gains: [12, 8.4, 1.7, -0.5, 0, 0, 0, 0, 0, 0], preampDb: -12.6 },
    flat: { gains: Array(10).fill(0), preampDb: 0 },
};
const PREAMP_VALUES = [-1, -2, -4, -6, -8, -10, -12, -14, -16, -18, -20, -22, -12.6, -3, -5, -9, -15, -12, -6, -2];
const PRESET_SEQUENCE = ['loudness', 'harman', 'deharsh', 'gentle', 'live', 'classical', 'electronic', 'flat', 'loudness', 'harman', 'gentle', 'live'];
const SEEK_FRACTIONS = [0.1, 0.25, 0.05, 0.4, 0.15, 0.6, 0.02, 0.5, 0.2, 0.35];
const SWITCH_COUNT = 8;
const TOGGLE_COUNT = 4;
const INITIAL_PRESET = PRESETS.loudness;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const round = (value, digits = 3) => (typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : value);
const isoLocal = date => {
    const d = new Date(date);
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

function writeWavFloat32(file, interleaved, sampleRate, channels) {
    const dataBytes = interleaved.length * 4;
    const buf = Buffer.alloc(44 + dataBytes);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + dataBytes, 4);
    buf.write('WAVE', 8);
    buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(3, 20);
    buf.writeUInt16LE(channels, 22);
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate * channels * 4, 28);
    buf.writeUInt16LE(channels * 4, 32);
    buf.writeUInt16LE(32, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(dataBytes, 40);
    const view = new DataView(buf.buffer, buf.byteOffset + 44, dataBytes);
    for (let i = 0; i < interleaved.length; i += 1) view.setFloat32(i * 4, interleaved[i], true);
    fs.writeFileSync(file, buf);
}

function ensureTone(file, baseFreq, altFreq) {
    if (fs.existsSync(file)) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const rate = 48000;
    const seconds = 30;
    const frames = rate * seconds;
    const data = new Float32Array(frames * 2);
    for (let i = 0; i < frames; i += 1) {
        const t = i / rate;
        const v = 0.1 * Math.sin(2 * Math.PI * baseFreq * t) + 0.05 * Math.sin(2 * Math.PI * altFreq * t);
        data[i * 2] = v;
        data[i * 2 + 1] = v;
    }
    writeWavFloat32(file, data, rate, 2);
}

const DEFAULT_DIR = path.join(ROOT, '.runtime', 'hifi-probe', 'preamp-probe');
const FILE_A = path.resolve(args.get('file-a') || path.join(DEFAULT_DIR, 'a.wav'));
const FILE_B = path.resolve(args.get('file-b') || path.join(DEFAULT_DIR, 'b.wav'));
if (!args.get('file-a')) ensureTone(FILE_A, 220, 440);
if (!args.get('file-b')) ensureTone(FILE_B, 330, 660);

const BASE_CONFIG = {
    exclusive: true,
    volume: 100,
    softwareVolume: false,
    audioDevice: AUDIO_DEVICE,
    muted: MUTED,
    dsdMode: 'pcm',
    mpvPath: null,
    keepExclusiveOnSeek: true,
    streamSilence: true,
};

function buildActions(requestedCount) {
    const actions = [];
    const baseGains = [...INITIAL_PRESET.gains];
    for (const preampDb of PREAMP_VALUES) {
        actions.push({
            kind: 'preamp-adjust',
            label: `preamp ${preampDb} dB (loudness curve)`,
            equalizer: { enabled: true, gains: [...baseGains], preampDb },
        });
    }
    for (const name of PRESET_SEQUENCE) {
        const preset = PRESETS[name];
        actions.push({
            kind: 'preset',
            label: `preset ${name}`,
            equalizer: { enabled: true, gains: [...preset.gains], preampDb: preset.preampDb },
        });
    }
    let enabled = true;
    const lastPreset = PRESETS[PRESET_SEQUENCE[PRESET_SEQUENCE.length - 1]];
    for (let i = 0; i < TOGGLE_COUNT; i += 1) {
        enabled = !enabled;
        actions.push({
            kind: 'toggle',
            label: `equalizer ${enabled ? 'on' : 'off'}`,
            equalizer: { enabled, gains: [...lastPreset.gains], preampDb: lastPreset.preampDb },
        });
    }
    for (let i = 0; i < SEEK_FRACTIONS.length; i += 1) {
        actions.push({ kind: 'seek', label: `seek ${Math.round(SEEK_FRACTIONS[i] * 100)}%`, fraction: SEEK_FRACTIONS[i] });
    }
    for (let i = 0; i < SWITCH_COUNT; i += 1) {
        actions.push({ kind: 'switch', label: `switch song ${i + 1} -> ${i % 2 === 0 ? 'b' : 'a'}`, fileIndex: i % 2 === 0 ? 1 : 0 });
    }
    const extras = [-1.5, -24, -0.5, -22];
    let extraIndex = 0;
    while (actions.length < requestedCount) {
        const preampDb = extras[extraIndex % extras.length];
        extraIndex += 1;
        actions.push({
            kind: 'preamp-adjust',
            label: `preamp ${preampDb} dB (extra)`,
            equalizer: { enabled: true, gains: [...lastPreset.gains], preampDb },
        });
    }
    return actions.slice(0, Math.max(50, requestedCount));
}

function percentile(values, fraction) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
}

const state = {
    startedAt: Date.now(),
    mpvLogs: [],
    ipcEvents: [],
    commands: [],
    paramEvents: [],
    infos: [],
    warns: [],
    errors: [],
    clockSamples: [],
    stateSamples: [],
};

function tapEvent(message) {
    if (!message || !message.event) return;
    if (message.event !== 'log-message') {
        state.ipcEvents.push({
            at: Date.now(),
            event: message.event,
            entryId: message.playlist_entry_id ?? null,
            reason: message.reason ?? null,
        });
        return;
    }
    state.mpvLogs.push({
        at: Date.now(),
        prefix: typeof message.prefix === 'string' ? message.prefix : '',
        level: typeof message.level === 'string' ? message.level : '',
        text: String(message.text ?? '').replace(/\s+$/, ''),
    });
}

function makeIpcClient(options) {
    const client = createMpvIpcClient(options);
    const originalCommand = client.command.bind(client);
    client.command = (...commandArgs) => {
        try {
            state.commands.push({ at: Date.now(), args: Array.isArray(commandArgs[0]) ? commandArgs[0] : commandArgs });
        } catch {
            // 记录失败不影响会话
        }
        return originalCommand(...commandArgs);
    };
    client.onEvent(tapEvent);
    client.onPropertyChange('audio-out-params', value => {
        state.paramEvents.push({ at: Date.now(), present: value !== null && value !== undefined, value: value ?? null });
    });
    return client;
}

function acquireLock() {
    fs.mkdirSync(VERIFY_DIR, { recursive: true });
    const owner = `preamp-probe|${isoLocal(Date.now())}|pid-${process.pid}`;
    try {
        fs.writeFileSync(LOCK_PATH, owner, { encoding: 'utf8', flag: 'wx' });
        return owner;
    } catch (error) {
        if (error.code === 'EEXIST') {
            let existing = '';
            try { existing = fs.readFileSync(LOCK_PATH, 'utf8').trim(); } catch {
                // 锁文件读不到时只显示空占位
            }
            throw new Error(`audio.lock 被占用：${existing || '(空)'}；等其它音频探针结束后再跑（锁：${LOCK_PATH}）`, { cause: error });
        }
        throw error;
    }
}

function releaseLock(owner) {
    try {
        if (fs.existsSync(LOCK_PATH) && fs.readFileSync(LOCK_PATH, 'utf8').trim() === owner) fs.unlinkSync(LOCK_PATH);
    } catch {
        // 释放失败不影响结论
    }
}

const STUB_BRIDGE = {
    start: async () => {},
    revoke: () => {},
    getSourceError: () => null,
    registerLocal: () => ({ token: 'stub', url: 'http://127.0.0.1:1/stub' }),
    registerRemote: () => ({ token: 'stub', url: 'http://127.0.0.1:1/stub' }),
};

let session = null;
let lockOwner = null;

async function shutdown() {
    if (session) {
        try { await session.dispose(); } catch {
            // 退出阶段忽略 dispose 失败
        }
        await sleep(1200);
        try { if (typeof session.killSync === 'function') session.killSync(); } catch {
            // 退出阶段忽略 kill 失败
        }
        session = null;
    }
    if (lockOwner) {
        releaseLock(lockOwner);
        lockOwner = null;
    }
}

async function waitForPlayback({ targetSec = null, timeoutMs = 8000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    let snapshot = session.getSnapshot();
    while (Date.now() < deadline) {
        snapshot = session.getSnapshot();
        const phaseOk = snapshot.phase === 'NORMAL_PLAYBACK';
        const outputOk = snapshot.outputMode === 'exclusive';
        const targetOk = targetSec === null
            || (typeof snapshot.positionSec === 'number' && Math.abs(snapshot.positionSec - targetSec) <= 1.5);
        if (phaseOk && outputOk && targetOk) return snapshot;
        await sleep(100);
    }
    return snapshot;
}

async function main() {
    for (const file of [FILE_A, FILE_B]) {
        if (!fs.existsSync(file)) throw new Error(`找不到测试音频：${file}`);
    }
    if (!fs.existsSync(MPV_PATH)) throw new Error(`找不到 mpv：${MPV_PATH}`);
    lockOwner = acquireLock();
    const ts = isoLocal(Date.now());
    const baseName = `preamp-${TAG}-${ts}`;
    const jsonPath = path.join(VERIFY_DIR, `${baseName}.json`);
    const reportPath = path.join(VERIFY_DIR, `${baseName}-report.md`);
    const initialEq = { enabled: true, gains: [...INITIAL_PRESET.gains], preampDb: INITIAL_PRESET.preampDb };
    const initialConfig = { ...BASE_CONFIG, equalizer: initialEq };
    const initialAf = buildEqualizerAf(initialEq);

    session = createMpvSession({
        platform: 'win32',
        resolveRuntime: async () => ({ path: MPV_PATH }),
        bridge: STUB_BRIDGE,
        createIpcClient: makeIpcClient,
        onState: s => state.stateSamples.push({ at: Date.now(), outputMode: s?.outputMode ?? null, phase: s?.phase ?? null, exclusive: s?.exclusive === true, positionSec: s?.positionSec ?? null }),
        onClock: c => state.clockSamples.push({ at: Date.now(), positionSec: c?.positionSec ?? null }),
        onError: error => state.errors.push({ at: Date.now(), message: String((error && error.message) || error) }),
        logInfo: line => state.infos.push({ at: Date.now(), text: String(line) }),
        logWarn: line => state.warns.push({ at: Date.now(), text: String(line) }),
        idleExitMs: 5 * 60 * 1000,
        keepExclusiveOnSeek: true,
        crashWindowMs: 10000,
        crashLimit: 3,
        loadTimeoutMs: 15000,
        clockIntervalMs: 100,
    });

    console.log(`[preamp-probe] ${MUTED ? '静音' : '未静音'}独占探针：${FILE_A} / ${FILE_B}`);
    console.log(`[preamp-probe] 配置：exclusive=${BASE_CONFIG.exclusive} muted=${BASE_CONFIG.muted} softwareVolume=${BASE_CONFIG.softwareVolume} volume=${BASE_CONFIG.volume} audioDevice=${AUDIO_DEVICE}`);
    await session.configure(initialConfig);
    const loadStart = Date.now();
    await session.load({
        trackKey: 'preamp-probe-a',
        songKey: 'preamp-probe-a',
        source: { kind: 'local-path', url: toFileUrl(FILE_A) },
        paused: false,
        loopFile: false,
        startSec: 0,
    });
    const loadMs = Date.now() - loadStart;
    const initialLoaded = await waitForPlayback({ timeoutMs: 20000 });
    if (initialLoaded.outputMode !== 'exclusive' || initialLoaded.phase !== 'NORMAL_PLAYBACK' || !initialLoaded.audioOutParams) {
        throw new Error(`未进入独占/正常播放：outputMode=${initialLoaded.outputMode} phase=${initialLoaded.phase} fallbackReason=${initialLoaded.fallbackReason} audioOutParams=${JSON.stringify(initialLoaded.audioOutParams)} | info=${state.infos.slice(-8).map(item => item.text).join(' || ')} | events=${JSON.stringify(state.ipcEvents.slice(-12))}`);
    }
    await sleep(WARMUP_MS);
    const before = session.getSnapshot();

    const startupCommands = state.commands.map(item => ({ at: item.at - state.startedAt, args: item.args }));
    const firstLoadfileIndex = startupCommands.findIndex(item => item.args?.[0] === 'loadfile');
    const firstNonEmptyAfIndex = startupCommands.findIndex(item => item.args?.[0] === 'set_property' && item.args?.[1] === 'af' && typeof item.args?.[2] === 'string' && item.args[2] !== '');
    const firstNonEmptyAf = firstNonEmptyAfIndex >= 0 ? startupCommands[firstNonEmptyAfIndex].args[2] : null;
    const firstNoteCheck = {
        firstLoadfileIndex,
        firstNonEmptyAfIndex,
        firstNonEmptyAf,
        expectedInitialAf: initialAf,
        afBeforeLoadfile: firstLoadfileIndex >= 0 && firstNonEmptyAfIndex >= 0 && firstNonEmptyAfIndex < firstLoadfileIndex,
        initialAfMatches: firstNonEmptyAf === initialAf,
    };

    const actions = buildActions(ACTION_COUNT);
    const actionWindowStart = Date.now();
    const sampleStartIndex = state.mpvLogs.length;
    const commandStartIndex = state.commands.length;
    const infoStartIndex = state.infos.length;
    const warnStartIndex = state.warns.length;
    const errorStartIndex = state.errors.length;
    const paramStartIndex = state.paramEvents.length;
    const samples = [];
    const sampler = setInterval(() => {
        if (!session) return;
        try {
            const snap = session.getSnapshot();
            samples.push({
                at: Date.now(),
                positionSec: snap.positionSec,
                outputMode: snap.outputMode,
                phase: snap.phase,
                paused: snap.paused === true,
                audioOutParams: snap.audioOutParams,
            });
        } catch {
            // 采不到就留空
        }
    }, SAMPLE_MS);

    const actionResults = [];
    let previousAf = initialAf;
    let currentFileIndex = 0;
    let switchSerial = 0;
    for (let index = 0; index < actions.length; index += 1) {
        const action = actions[index];
        const commandMark = state.commands.length;
        const t0 = performance.now();
        let snapshot = null;
        let expectedAf = null;
        let actualAf = null;
        let afCommands = [];
        let otherCommands;
        let targetSec = null;
        if (action.kind === 'preamp-adjust' || action.kind === 'preset' || action.kind === 'toggle') {
            expectedAf = buildEqualizerAf(action.equalizer);
            await session.configure({ ...BASE_CONFIG, equalizer: action.equalizer });
            snapshot = session.getSnapshot();
        } else if (action.kind === 'seek') {
            const duration = session.getSnapshot().durationSec || 30;
            targetSec = Math.max(0.2, Math.min(duration - 1.5, duration * action.fraction));
            await session.seek(targetSec);
            snapshot = await waitForPlayback({ targetSec, timeoutMs: 5000 });
        } else if (action.kind === 'switch') {
            switchSerial += 1;
            currentFileIndex = action.fileIndex;
            const file = currentFileIndex === 0 ? FILE_A : FILE_B;
            await session.load({
                trackKey: `preamp-probe-${switchSerial}`,
                songKey: `preamp-probe-${switchSerial}`,
                source: { kind: 'local-path', url: toFileUrl(file) },
                paused: false,
                loopFile: false,
                startSec: 0,
            });
            snapshot = await waitForPlayback({ timeoutMs: 12000 });
        }
        const elapsedMs = performance.now() - t0;
        if (action.kind === 'preamp-adjust' || action.kind === 'preset' || action.kind === 'toggle') {
            const newCommands = state.commands.slice(commandMark).map(item => item.args);
            afCommands = newCommands.filter(item => item[0] === 'set_property' && item[1] === 'af');
            otherCommands = newCommands.filter(item => !(item[0] === 'set_property' && item[1] === 'af'));
            actualAf = afCommands.length ? afCommands[afCommands.length - 1][2] : null;
        } else {
            otherCommands = state.commands.slice(commandMark).map(item => item.args);
        }
        if (!snapshot) snapshot = session.getSnapshot();
        let ok = false;
        const previousAfBeforeAction = previousAf;
        if (action.kind === 'preamp-adjust' || action.kind === 'preset' || action.kind === 'toggle') {
            ok = afCommands.length === 1 && actualAf === expectedAf && expectedAf !== previousAf && snapshot.outputMode === 'exclusive';
            previousAf = expectedAf;
        } else if (action.kind === 'seek') {
            const seekCommands = otherCommands.filter(item => item[0] === 'seek');
            const landed = typeof snapshot.positionSec === 'number' && Math.abs(snapshot.positionSec - targetSec) <= 1.5;
            ok = seekCommands.length === 1 && landed && snapshot.outputMode === 'exclusive' && snapshot.phase === 'NORMAL_PLAYBACK';
        } else if (action.kind === 'switch') {
            const loadfile = otherCommands.filter(item => item[0] === 'loadfile');
            ok = loadfile.length >= 1 && snapshot.outputMode === 'exclusive' && snapshot.phase === 'NORMAL_PLAYBACK' && Boolean(snapshot.audioOutParams);
        }
        actionResults.push({
            index: index + 1,
            at: Date.now() - actionWindowStart,
            kind: action.kind,
            label: action.label,
            expectedAf,
            actualAf,
            previousAf: expectedAf === null ? null : previousAfBeforeAction,
            targetSec: targetSec === null ? null : round(targetSec, 3),
            file: action.kind === 'switch' ? (currentFileIndex === 0 ? FILE_A : FILE_B) : null,
            afCommandCount: afCommands.length,
            otherCommands,
            elapsedMs: round(elapsedMs, 2),
            outputMode: snapshot.outputMode,
            phase: snapshot.phase,
            positionSec: round(snapshot.positionSec, 3),
            ok,
        });
        if (index < actions.length - 1) await sleep(ACTION_GAP_MS);
    }
    await sleep(COOLDOWN_MS);
    clearInterval(sampler);
    const after = session.getSnapshot();
    const actionWindowEnd = Date.now();

    const mpv = state.mpvLogs.slice(sampleStartIndex);
    const commands = state.commands.slice(commandStartIndex).map(item => item.args);
    const infos = state.infos.slice(infoStartIndex).map(item => item.text);
    const warns = state.warns.slice(warnStartIndex).map(item => item.text);
    const errors = state.errors.slice(errorStartIndex);
    const paramEvents = state.paramEvents.slice(paramStartIndex);
    const count = (list, predicate) => list.reduce((total, item) => total + (predicate(item) ? 1 : 0), 0);
    const aoLines = mpv.filter(line => line.prefix === 'ao/wasapi');
    const accepted = {};
    for (const line of aoLines) {
        const matched = /Accepted as .*(\((exclusive|shared)\))/.exec(line.text);
        if (matched) accepted[matched[1]] = (accepted[matched[1]] || 0) + 1;
    }
    const aoReloadCommands = count(commands, c => c?.[0] === 'ao-reload');
    const hifiRebuildLogs = count([...infos, ...warns], line => /rebuild|reopening the output/i.test(line));
    const underruns = count(mpv, line => /under-?run/i.test(line.text));
    const aoInstances = count(mpv, line => /^AO: \[/.test(line.text));
    const audioClientInit = count(aoLines, line => /^Buffer frame count:/.test(line.text));
    const bufferAlignmentRetry = count(mpv, line => line.text.includes('AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED'));
    const afCommandValues = commands.filter(c => c?.[0] === 'set_property' && c?.[1] === 'af').map(c => c[2]);
    // 切歌的 loadfile 期间 mpv 会短暂清空 audio-out-params；此时快照按事实只能是
    // unknown/TRACK_SWITCHING，不代表降到共享。只剔除「TRACK_SWITCHING + unknown + 无输出参数」
    // 这一种预期瞬态；掉 shared、其余阶段 unknown、或切歌后仍非独占都照常计入。
    const isSwitchTransient = s => s.phase === 'TRACK_SWITCHING' && s.outputMode === 'unknown' && !s.audioOutParams;
    const stableSamples = samples.filter(s => !isSwitchTransient(s));
    const switchTransientSamples = samples.length - stableSamples.length;
    const rawNonExclusiveSamples = samples.filter(s => s.outputMode !== 'exclusive').length;
    const nonExclusiveSamples = stableSamples.filter(s => s.outputMode !== 'exclusive').length;
    const outputModes = [...new Set(stableSamples.map(s => s.outputMode))];
    const rawOutputModes = [...new Set(samples.map(s => s.outputMode))];
    const outputModeTransitions = stableSamples.filter((s, i) => i > 0 && s.outputMode !== stableSamples[i - 1].outputMode).length;
    const paramLossEvents = paramEvents.filter((event, i) => i > 0 && paramEvents[i - 1].present && !event.present).length;
    const outputParamsLostSnapshot = (after.outputParamsLost ?? 0) - (before.outputParamsLost ?? 0);
    const ignoredBursts = (after.ignoredUnderrunBursts ?? 0) - (before.ignoredUnderrunBursts ?? 0);
    const paramsChanged = stableSamples.filter((s, i) => i > 0 && JSON.stringify(s.audioOutParams) !== JSON.stringify(stableSamples[i - 1].audioOutParams)).length;
    const beforeParams = before.audioOutParams ? { samplerate: before.audioOutParams.samplerate, format: before.audioOutParams.format, channels: before.audioOutParams.channels } : null;
    const afterParams = after.audioOutParams ? { samplerate: after.audioOutParams.samplerate, format: after.audioOutParams.format, channels: after.audioOutParams.channels } : null;
    const paramsStable = JSON.stringify(beforeParams) === JSON.stringify(afterParams);

    const failedActions = actionResults.filter(a => !a.ok);
    const configureActions = actionResults.filter(a => ['preamp-adjust', 'preset', 'toggle'].includes(a.kind));
    const afCommandCount = afCommandValues.length;
    const gate = {
        actionCountAtLeast50: actions.length >= 50,
        allActionsOk: failedActions.length === 0,
        allConfigureActionsSentOneChangedAf: configureActions.every(a => a.afCommandCount === 1 && a.actualAf === a.expectedAf),
        zeroAoRecreate: aoReloadCommands + hifiRebuildLogs === 0 && aoInstances === 0,
        zeroExclusiveLost: nonExclusiveSamples === 0 && outputModeTransitions === 0 && after.outputMode === 'exclusive',
        zeroOutputParamsLost: outputParamsLostSnapshot === 0 && paramLossEvents === 0 && paramsStable,
        zeroOutputParamsChanged: paramsChanged === 0,
        zeroUnderruns: underruns === 0 && ignoredBursts === 0,
        firstNoteAfBeforeLoadfile: firstNoteCheck.afBeforeLoadfile && firstNoteCheck.initialAfMatches,
        noErrors: errors.length === 0,
        finalNormalPlayback: after.outputMode === 'exclusive' && after.phase === 'NORMAL_PLAYBACK' && Boolean(after.audioOutParams),
    };
    const passed = Object.values(gate).every(Boolean);

    const byKind = actionResults.reduce((acc, action) => {
        acc[action.kind] = (acc[action.kind] || 0) + 1;
        return acc;
    }, {});
    const result = {
        meta: {
            script: 'dev/perf/app/hifi-preamp-probe.mjs',
            createdAt: new Date().toISOString(),
            files: { a: FILE_A, b: FILE_B },
            mpvPath: MPV_PATH,
            config: { ...BASE_CONFIG, equalizer: initialEq },
            actionCountRequested: ACTION_COUNT,
            actionCountActual: actions.length,
            gapMs: ACTION_GAP_MS,
            warmupMs: WARMUP_MS,
            cooldownMs: COOLDOWN_MS,
            muted: MUTED,
            note: '直接驱动生产 mpvSession；未开窗、未点击 UI。静音与未静音必须各跑一轮。',
        },
        passed,
        gate,
        summary: {
            loadMs,
            actionWindowMs: actionWindowEnd - actionWindowStart,
            actions: actions.length,
            actionsByKind: byKind,
            failedActions: failedActions.length,
            actionLatencyMs: {
                p50: round(percentile(actionResults.map(a => a.elapsedMs), 0.5), 2),
                p95: round(percentile(actionResults.map(a => a.elapsedMs), 0.95), 2),
                max: round(Math.max(...actionResults.map(a => a.elapsedMs)), 2),
            },
            afCommandCount,
            aoRecreate: { aoReloadCommands, hifiRebuildLogs, aoInstances },
            audioClientInit,
            bufferAlignmentRetry,
            accepted,
            exclusiveLost: { nonExclusiveSamples, rawNonExclusiveSamples, switchTransientSamples, outputModeTransitions, outputModes, rawOutputModes, finalOutputMode: after.outputMode, fallbackReason: after.fallbackReason, fallbackScope: after.fallbackScope },
            outputParamsLost: { snapshotDelta: outputParamsLostSnapshot, propertyLossEvents: paramLossEvents, paramsChanged, paramsStable, beforeParams, afterParams },
            underruns,
            ignoredBursts,
            errors: errors.length,
            failedActionIndexes: failedActions.map(a => a.index),
            firstNote: firstNoteCheck,
            device: after.audioDevice ?? null,
            phaseAtEnd: after.phase ?? null,
            statusAtEnd: after.status ?? null,
            spdif: after.spdif ?? null,
            config: { exclusive: BASE_CONFIG.exclusive, muted: BASE_CONFIG.muted, softwareVolume: BASE_CONFIG.softwareVolume, volume: BASE_CONFIG.volume, audioDevice: AUDIO_DEVICE },
        },
        actionResults,
        samples,
        commands: commands.slice(-300),
        evidence: {
            mpv: mpv.filter(line => /(Accepted as|^AO: \[|^Buffer frame count:|AUDCLNT|nder-?run|rebuild|reopen|switching (this session )?to shared|takes the exclusive output back|kept the output alive|reinit|filter|lavfi|audio-out-params|audio-params)/i.test(line.text)).slice(0, 300),
            ipcEvents: state.ipcEvents.slice(-300),
            hifiInfo: infos.slice(-200),
            hifiWarn: warns.slice(-100),
            errors,
            paramEvents,
        },
    };
    fs.writeFileSync(jsonPath, JSON.stringify(result, null, 2), 'utf8');

    const line = value => (value === null || value === undefined ? 'n/a' : String(value));
    const md = [
        `# 静态 preamp 真机独占探针 — ${TAG}`,
        '',
        `- 时间：${result.meta.createdAt}`,
        `- 音频：\`${FILE_A}\` / \`${FILE_B}\``,
        `- 配置：\`muted:${MUTED}\`、\`softwareVolume:${BASE_CONFIG.softwareVolume}\`、\`volume:${BASE_CONFIG.volume}\`、\`exclusive:${BASE_CONFIG.exclusive}\`、\`audioDevice:${AUDIO_DEVICE}\``,
        `- 动作：${actions.length} 次（${JSON.stringify(byKind)}），间隔 ${ACTION_GAP_MS} ms，窗口 ${(result.summary.actionWindowMs / 1000).toFixed(1)} s`,
        `- 结论：**${passed ? '通过' : '未通过'}**`,
        '',
        '## 门禁',
        '',
        '| 项 | 结果 |',
        '|---|---|',
        ...Object.entries(gate).map(([k, v]) => `| ${k} | ${v ? 'PASS' : 'FAIL'} |`),
        '',
        '## 摘要',
        '',
        `- 动作失败：${failedActions.length}（序号：${failedActions.map(a => a.index).join(', ') || '无'}）；动作耗时 p50/p95/max：${result.summary.actionLatencyMs.p50} / ${result.summary.actionLatencyMs.p95} / ${result.summary.actionLatencyMs.max} ms`,
        `- AO 重开：ao-reload=${aoReloadCommands}，HiFi rebuild 日志=${hifiRebuildLogs}，AO 实例=${aoInstances}；audioClientInit=${audioClientInit}；bufferAlignmentRetry=${bufferAlignmentRetry}`,
        `- 独占丢失：非独占采样=${nonExclusiveSamples}（原始 ${rawNonExclusiveSamples}；其中切歌 TRACK_SWITCHING 预期瞬态 ${switchTransientSamples} 个），模式切换=${outputModeTransitions}，最终模式=${after.outputMode}，fallback=${after.fallbackReason ?? 'none'}/${after.fallbackScope ?? 'none'}`,
        `- 输出参数：快照丢失=${outputParamsLostSnapshot}，属性丢失事件=${paramLossEvents}，变化=${paramsChanged}，稳定=${paramsStable}；前=${JSON.stringify(beforeParams)} 后=${JSON.stringify(afterParams)}`,
        `- Under-run：${underruns}；被忽略的短 episode：${ignoredBursts}；错误：${errors.length}`,
        `- 首个音符：af 在 loadfile 前=${firstNoteCheck.afBeforeLoadfile}，初始 af 匹配=${firstNoteCheck.initialAfMatches}（afIndex=${firstNoteCheck.firstNonEmptyAfIndex}, loadfileIndex=${firstNoteCheck.firstLoadfileIndex}）`,
        `- 结尾：phase=${line(after.phase)} outputMode=${line(after.outputMode)} position=${line(round(after.positionSec, 3))}`,
        '',
        '## 说明',
        '',
        '- 探针直接驱动生产 `createMpvSession`，不启动窗口、不操作 UI；preamp/预设/开关动作由生产 `configure` 生成并下发 `af`，拖动进度条走生产 `seek`，切歌走生产 `load`。',
        '- `muted:false` 只代表会话未静音且真实 WASAPI 设备处于独占输出；人耳听感仍需人工验收。静音/未静音须各跑一轮。',
        '- 默认音频是脚本生成的两首 30 s、48 kHz、立体声 320 Hz/440 Hz/660 Hz 低电平测试音；要听真实歌曲用 `--file-a` / `--file-b`。',
        '',
        `JSON：\`${jsonPath}\``,
    ].join('\n');
    fs.writeFileSync(reportPath, md, 'utf8');
    console.log(`[preamp-probe] 完成：passed=${passed} actions=${actions.length} failed=${failedActions.length} aoRecreate=${aoReloadCommands + hifiRebuildLogs + aoInstances} exclusiveLost=${nonExclusiveSamples} outputParamsLost=${outputParamsLostSnapshot + paramLossEvents} paramsChanged=${paramsChanged} underruns=${underruns}`);
    console.log(`[preamp-probe] JSON: ${jsonPath}`);
    console.log(`[preamp-probe] 报告: ${reportPath}`);
    if (!passed) {
        console.log(`[preamp-probe] gate failures: ${Object.entries(gate).filter(([, value]) => !value).map(([key]) => key).join(', ')}`);
        process.exitCode = 1;
    }
}

main()
    .catch(error => {
        console.error(`[preamp-probe] 失败：${(error && error.stack) || error}`);
        process.exitCode = 1;
    })
    .finally(async () => {
        await shutdown();
    });
