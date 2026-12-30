#!/usr/bin/env node
/**
 * Phase 3 均衡器真实探针：未静音的独占 WASAPI 输出上连续拖动频段、切预设、关开均衡器。
 *
 * 直接驱动生产会话 electron/hifi/mpvSession.cjs（与 hifi-output-matrix.mjs 同一口径），
 * 不开应用窗口、不点击 UI；每次动作都走 session.configure，由生产代码生成并下发 af。
 * 唯一区别是 muted:false，并且要求真实设备确实进入独占输出。
 *
 * 用法：
 *   node dev/perf/app/hifi-equalizer-probe.mjs
 *   node dev/perf/app/hifi-equalizer-probe.mjs --actions=90 --tag=eq-unmuted
 *   node dev/perf/app/hifi-equalizer-probe.mjs --file="D:\...\song.wav" --audio-device=wasapi/{...}
 *
 * 产物（.runtime/hifi-probe/verify/，不提交）：
 *   eq-<tag>-<ts>.json    全部动作、采样、命令与日志证据
 *   eq-<tag>-<ts>-report.md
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
const TONE_PATH = path.join(ROOT, '.runtime', 'hifi-probe', 'tone.wav');
const MPV_PATH = process.env.FOLIA_PROBE_MPV || 'C:\\Program Files\\MPV Player\\mpv.exe';

const args = new Map();
for (const raw of process.argv.slice(2)) {
    const [key, value = 'true'] = raw.replace(/^--/, '').split('=');
    args.set(key, value);
}
const TAG = (args.get('tag') || 'unmuted').replace(/[^a-zA-Z0-9._-]/g, '-');
const FILE = path.resolve(args.get('file') || TONE_PATH);
const AUDIO_DEVICE = args.get('audio-device') || 'auto';
const ACTION_COUNT = Math.max(50, Number(args.get('actions')) || 90);
const ACTION_GAP_MS = Math.max(20, Number(args.get('gap-ms')) || 200);
const WARMUP_MS = Math.max(500, Number(args.get('warmup-ms')) || 1800);
const COOLDOWN_MS = Math.max(500, Number(args.get('cooldown-ms')) || 1800);
const SAMPLE_MS = 100;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const isoLocal = date => {
    const d = new Date(date);
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

const BASE_CONFIG = {
    exclusive: true,
    volume: 100,
    softwareVolume: false,
    audioDevice: AUDIO_DEVICE,
    muted: false,
    dsdMode: 'pcm',
    mpvPath: null,
    keepExclusiveOnSeek: true,
    streamSilence: true,
};

function buildActions(initialGains, requestedCount) {
    const actions = [];
    let gains = [...initialGains];
    let enabled = true;
    const dragCandidates = [3, 5, 6, -2, -4, 4, 7, -6, 1.5, 5, -1.5, 2.5, 8, -8, 0, 3.5, -3, 6, 1.5, -5];
    const presets = [
        ['bass', [6, 5, 4, 2, 0, 0, 0, 0, 0, 0]],
        ['vocal', [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1]],
        ['rock', [4, 3, 1, -1, -2, 0, 2, 4, 5, 4]],
        ['jazz', [3, 2, 1, 2, -1, -1, 0, 2, 3, 2]],
        ['electronic', [5, 4, 2, 0, -1, 2, 3, 4, 5, 5]],
        ['classical', [3, 2, 1, 0, -1, -1, 0, 1, 2, 3]],
    ];
    const dragTarget = Math.max(0, requestedCount - 20);
    for (let i = 0; i < dragTarget; i += 1) {
        const band = i % gains.length;
        let candidate = dragCandidates[i % dragCandidates.length];
        if (candidate === gains[band]) candidate = candidate >= 0 ? candidate - 1.5 : candidate + 1.5;
        if (candidate < -12 || candidate > 12) candidate = -candidate / 2;
        const next = [...gains];
        next[band] = candidate;
        gains = next;
        enabled = true;
        actions.push({ kind: 'band-drag', label: `band ${band} (${[31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000][band]} Hz) -> ${candidate} dB`, equalizer: { enabled, gains: [...gains] } });
    }
    for (let i = 0; i < 10; i += 1) {
        let picked = i % presets.length;
        if (JSON.stringify(presets[picked][1]) === JSON.stringify(gains)) picked = (picked + 1) % presets.length;
        const [name, preset] = presets[picked];
        gains = [...preset];
        enabled = true;
        actions.push({ kind: 'preset', label: `preset ${name}`, equalizer: { enabled, gains: [...gains] } });
    }
    for (let i = 0; i < 10; i += 1) {
        enabled = !enabled;
        actions.push({ kind: 'toggle', label: `enabled ${enabled ? 'on' : 'off'}`, equalizer: { enabled, gains: [...gains] } });
    }
    return actions;
}

function percentile(values, fraction) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
}
const round = (value, digits = 3) => (typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : value);

const state = {
    startedAt: Date.now(),
    mpvLogs: [],
    commands: [],
    paramEvents: [],
    infos: [],
    warns: [],
    errors: [],
    clockSamples: [],
    stateSamples: [],
};

function tapEvent(message) {
    if (!message || message.event !== 'log-message') return;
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
    const owner = `eq-probe|${isoLocal(Date.now())}|pid-${process.pid}`;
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

const INITIAL_GAINS = [0, 0, 0, 0, 3, 0, 0, 0, 0, 0];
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

async function main() {
    if (!fs.existsSync(FILE)) throw new Error(`找不到测试音频：${FILE}`);
    if (!fs.existsSync(MPV_PATH)) throw new Error(`找不到 mpv：${MPV_PATH}`);
    lockOwner = acquireLock();
    const ts = isoLocal(Date.now());
    const baseName = `eq-${TAG}-${ts}`;
    const jsonPath = path.join(VERIFY_DIR, `${baseName}.json`);
    const reportPath = path.join(VERIFY_DIR, `${baseName}-report.md`);
    const initialEq = { enabled: true, gains: [...INITIAL_GAINS] };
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

    console.log(`[eq-probe] 未静音独占探针：${FILE}`);
    console.log(`[eq-probe] 配置：exclusive=${BASE_CONFIG.exclusive} muted=${BASE_CONFIG.muted} softwareVolume=${BASE_CONFIG.softwareVolume} volume=${BASE_CONFIG.volume} audioDevice=${AUDIO_DEVICE}`);
    await session.configure(initialConfig);
    const loadStart = Date.now();
    await session.load({
        trackKey: 'eq-probe-tone',
        songKey: 'eq-probe-tone',
        source: { kind: 'local-path', url: toFileUrl(FILE) },
        paused: false,
        loopFile: false,
        startSec: 0,
    });
    const loadMs = Date.now() - loadStart;

    const waitDeadline = Date.now() + 20000;
    for (;;) {
        const snap = session.getSnapshot();
        if (snap.outputMode === 'exclusive' && snap.phase === 'NORMAL_PLAYBACK' && snap.audioOutParams) break;
        if (Date.now() > waitDeadline) {
            const snapshot = session.getSnapshot();
            throw new Error(`未进入独占/正常播放：outputMode=${snapshot.outputMode} phase=${snapshot.phase} fallbackReason=${snapshot.fallbackReason} audioOutParams=${JSON.stringify(snapshot.audioOutParams)}`);
        }
        await sleep(200);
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

    const actions = buildActions(INITIAL_GAINS, ACTION_COUNT);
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
    for (let index = 0; index < actions.length; index += 1) {
        const action = actions[index];
        const expectedAf = buildEqualizerAf(action.equalizer);
        const commandMark = state.commands.length;
        const t0 = performance.now();
        await session.configure({ ...BASE_CONFIG, equalizer: action.equalizer });
        const elapsedMs = performance.now() - t0;
        const newCommands = state.commands.slice(commandMark).map(item => item.args);
        const afCommands = newCommands.filter(item => item[0] === 'set_property' && item[1] === 'af');
        const otherCommands = newCommands.filter(item => !(item[0] === 'set_property' && item[1] === 'af'));
        const actualAf = afCommands.length ? afCommands[afCommands.length - 1][2] : null;
        const snapshot = session.getSnapshot();
        actionResults.push({
            index: index + 1,
            at: Date.now() - actionWindowStart,
            kind: action.kind,
            label: action.label,
            expectedAf,
            actualAf,
            previousAf,
            afCommandCount: afCommands.length,
            otherCommands,
            elapsedMs: round(elapsedMs, 2),
            outputMode: snapshot.outputMode,
            phase: snapshot.phase,
            positionSec: round(snapshot.positionSec, 3),
            ok: afCommands.length === 1 && actualAf === expectedAf && expectedAf !== previousAf && snapshot.outputMode === 'exclusive',
        });
        previousAf = expectedAf;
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
        const matched = /Accepted as .*\((exclusive|shared)\)/.exec(line.text);
        if (matched) accepted[matched[1]] = (accepted[matched[1]] || 0) + 1;
    }
    const aoReloadCommands = count(commands, c => c?.[0] === 'ao-reload');
    const hifiRebuildLogs = count([...infos, ...warns], line => /rebuild|reopening the output/i.test(line));
    const underruns = count(mpv, line => /under-?run/i.test(line.text));
    const aoInstances = count(mpv, line => /^AO: \[/.test(line.text));
    const audioClientInit = count(aoLines, line => /^Buffer frame count:/.test(line.text));
    const bufferAlignmentRetry = count(mpv, line => line.text.includes('AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED'));
    const afCommandValues = commands.filter(c => c?.[0] === 'set_property' && c?.[1] === 'af').map(c => c[2]);
    // 真正的重复是「相邻两次下发同一个 af」；非相邻回到旧值（用户来回拖）是正常操作。
    const duplicateAf = actionResults.some(action => action.actualAf === action.previousAf);
    const distinctAfValues = new Set(actionResults.map(action => action.actualAf)).size;
    const nonExclusiveSamples = samples.filter(s => s.outputMode !== 'exclusive').length;
    const outputModes = [...new Set(samples.map(s => s.outputMode))];
    const outputModeTransitions = samples.filter((s, i) => i > 0 && s.outputMode !== samples[i - 1].outputMode).length;
    const paramLossEvents = paramEvents.filter((event, i) => i > 0 && paramEvents[i - 1].present && !event.present).length;
    const outputParamsLostSnapshot = (after.outputParamsLost ?? 0) - (before.outputParamsLost ?? 0);
    const ignoredBursts = (after.ignoredUnderrunBursts ?? 0) - (before.ignoredUnderrunBursts ?? 0);
    const paramsChanged = samples.filter((s, i) => i > 0 && JSON.stringify(s.audioOutParams) !== JSON.stringify(samples[i - 1].audioOutParams)).length;
    const beforeParams = before.audioOutParams ? { samplerate: before.audioOutParams.samplerate, format: before.audioOutParams.format, channels: before.audioOutParams.channels } : null;
    const afterParams = after.audioOutParams ? { samplerate: after.audioOutParams.samplerate, format: after.audioOutParams.format, channels: after.audioOutParams.channels } : null;
    const paramsStable = JSON.stringify(beforeParams) === JSON.stringify(afterParams);

    const positionSamples = samples.filter(s => typeof s.positionSec === 'number' && s.positionSec >= 0);
    const deltas = [];
    const stalls = [];
    let backwards = 0;
    for (let i = 1; i < positionSamples.length; i += 1) {
        const dt = (positionSamples[i].at - positionSamples[i - 1].at) / 1000;
        const dp = positionSamples[i].positionSec - positionSamples[i - 1].positionSec;
        if (dt <= 0) continue;
        if (dp < -1) continue; // 文件循环的复位不当作倒退
        if (dp < -0.01) backwards += 1;
        const rate = dp / dt;
        deltas.push(rate);
        if (dp < 0.01 && Math.abs(dp) < 1) stalls.push({ at: positionSamples[i].at - actionWindowStart, dt: round(dt, 3), dp: round(dp, 4), rate: round(rate, 3) });
    }
    const rates = deltas.filter(rate => rate > -0.01);
    const positionRate = rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null;
    const position = {
        sampleCount: positionSamples.length,
        rateMean: round(positionRate, 4),
        rateP5: round(percentile(rates, 0.05), 4),
        rateMin: round(Math.min(...rates), 4),
        rateMax: round(Math.max(...rates), 4),
        backwards,
        stalls: stalls.slice(0, 20),
        stallCount: stalls.length,
        startSec: round(positionSamples[0]?.positionSec, 3),
        endSec: round(positionSamples[positionSamples.length - 1]?.positionSec, 3),
    };

    const failedActions = actionResults.filter(a => !a.ok);
    const afCommandCount = afCommandValues.length;
    const commandCountMatches = afCommandCount === actions.length && !duplicateAf;
    const gate = {
        actionCountAtLeast50: actions.length >= 50,
        allActionsSentOneChangedAf: failedActions.length === 0 && commandCountMatches,
        zeroAoRecreate: aoReloadCommands + hifiRebuildLogs === 0 && aoInstances === 0,
        zeroExclusiveLost: nonExclusiveSamples === 0 && outputModeTransitions === 0 && after.outputMode === 'exclusive',
        zeroOutputParamsLost: outputParamsLostSnapshot === 0 && paramLossEvents === 0 && paramsStable,
        zeroOutputParamsChanged: paramsChanged === 0,
        zeroUnderruns: underruns === 0 && ignoredBursts === 0,
        positionContinuous: backwards === 0 && position.stallCount === 0 && positionRate !== null && positionRate >= 0.95,
        firstNoteAfBeforeLoadfile: firstNoteCheck.afBeforeLoadfile && firstNoteCheck.initialAfMatches,
        noErrors: errors.length === 0,
    };
    const passed = Object.values(gate).every(Boolean);

    const result = {
        meta: {
            script: 'dev/perf/app/hifi-equalizer-probe.mjs',
            createdAt: new Date().toISOString(),
            file: FILE,
            mpvPath: MPV_PATH,
            config: { ...BASE_CONFIG, equalizer: initialEq },
            actionCountRequested: ACTION_COUNT,
            actionCountActual: actions.length,
            gapMs: ACTION_GAP_MS,
            warmupMs: WARMUP_MS,
            cooldownMs: COOLDOWN_MS,
            unmuted: true,
            note: '直接驱动生产 mpvSession；未开窗、未点击 UI。',
        },
        passed,
        gate,
        summary: {
            loadMs,
            actionWindowMs: actionWindowEnd - actionWindowStart,
            actions: actions.length,
            actionsByKind: actionResults.reduce((acc, a) => { acc[a.kind] = (acc[a.kind] || 0) + 1; return acc; }, {}),
            failedActions: failedActions.length,
            actionLatencyMs: {
                p50: round(percentile(actionResults.map(a => a.elapsedMs), 0.5), 2),
                p95: round(percentile(actionResults.map(a => a.elapsedMs), 0.95), 2),
                max: round(Math.max(...actionResults.map(a => a.elapsedMs)), 2),
            },
            afCommandCount,
            duplicateAf,
            distinctAfValues,
            aoRecreate: { aoReloadCommands, hifiRebuildLogs, aoInstances },
            audioClientInit,
            bufferAlignmentRetry,
            accepted,
            exclusiveLost: { nonExclusiveSamples, outputModeTransitions, outputModes, finalOutputMode: after.outputMode, fallbackReason: after.fallbackReason, fallbackScope: after.fallbackScope },
            outputParamsLost: { snapshotDelta: outputParamsLostSnapshot, propertyLossEvents: paramLossEvents, paramsChanged, paramsStable, beforeParams, afterParams },
            underruns,
            ignoredBursts,
            errors: errors.length,
            position,
            firstNote: firstNoteCheck,
            device: after.audioDevice ?? null,
            phaseAtEnd: after.phase ?? null,
            statusAtEnd: after.status ?? null,
            spdif: after.spdif ?? null,
            config: { exclusive: BASE_CONFIG.exclusive, muted: BASE_CONFIG.muted, softwareVolume: BASE_CONFIG.softwareVolume, volume: BASE_CONFIG.volume, audioDevice: AUDIO_DEVICE },
        },
        actionResults,
        samples,
        commands: commands.slice(-200),
        evidence: {
            mpv: mpv.filter(line => /(Accepted as|^AO: \[|^Buffer frame count:|AUDCLNT|nder-?run|rebuild|reopen|switching (this session )?to shared|takes the exclusive output back|kept the output alive|reinit|filter|lavfi|audio-out-params|audio-params)/i.test(line.text)).slice(0, 300),
            hifiInfo: infos.slice(-200),
            hifiWarn: warns.slice(-100),
            errors,
            paramEvents,
        },
    };
    fs.writeFileSync(jsonPath, JSON.stringify(result, null, 2), 'utf8');

    const line = value => (value === null || value === undefined ? 'n/a' : String(value));
    const md = [
        `# 均衡器 Phase 3 未静音独占探针 — ${TAG}`,
        '',
        `- 时间：${result.meta.createdAt}`,
        `- 音频：\`${FILE}\``,
        `- 配置：\`muted:false\`、\`softwareVolume:${BASE_CONFIG.softwareVolume}\`、\`volume:${BASE_CONFIG.volume}\`、\`exclusive:${BASE_CONFIG.exclusive}\`、\`audioDevice:${AUDIO_DEVICE}\``,
        `- 动作：${actions.length} 次（${JSON.stringify(result.summary.actionsByKind)}），间隔 ${ACTION_GAP_MS} ms，窗口 ${(result.summary.actionWindowMs / 1000).toFixed(1)} s`,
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
        `- 动作失败：${failedActions.length}；af 命令：${afCommandCount}；相邻重复 af：${duplicateAf}；不同 af 值：${distinctAfValues}`,
        `- 动作耗时 p50/p95/max：${result.summary.actionLatencyMs.p50} / ${result.summary.actionLatencyMs.p95} / ${result.summary.actionLatencyMs.max} ms`,
        `- AO 重开：ao-reload=${aoReloadCommands}，HiFi rebuild 日志=${hifiRebuildLogs}，AO 实例=${aoInstances}；audioClientInit=${audioClientInit}；bufferAlignmentRetry=${bufferAlignmentRetry}`,
        `- 独占丢失：非独占采样=${nonExclusiveSamples}，模式切换=${outputModeTransitions}，最终模式=${after.outputMode}，fallback=${after.fallbackReason ?? 'none'}/${after.fallbackScope ?? 'none'}`,
        `- 输出参数：快照丢失=${outputParamsLostSnapshot}，属性丢失事件=${paramLossEvents}，变化=${paramsChanged}，稳定=${paramsStable}；前=${JSON.stringify(beforeParams)} 后=${JSON.stringify(afterParams)}`,
        `- Under-run：${underruns}；被忽略的短 episode：${ignoredBursts}；错误：${errors.length}`,
        `- 位置：速率均值=${line(position.rateMean)}，p5=${line(position.rateP5)}，最小=${line(position.rateMin)}，最大=${line(position.rateMax)}；倒退=${position.backwards}；停顿=${position.stallCount}；${position.startSec}s → ${position.endSec}s`,
        `- 首个音符：af 在 loadfile 前=${firstNoteCheck.afBeforeLoadfile}，初始 af 匹配=${firstNoteCheck.initialAfMatches}（afIndex=${firstNoteCheck.firstNonEmptyAfIndex}, loadfileIndex=${firstNoteCheck.firstLoadfileIndex}）`,
        '',
        '## 说明',
        '',
        '- 探针直接驱动生产 `createMpvSession`，不启动窗口、不操作 UI；每次动作由生产 `configure` 生成并下发 `af`。',
        '- 未静音只代表会话 `muted:false` 且真实 WASAPI 设备处于独占输出；并非人耳听感结论。人耳/loopback 仍需人工验收。',
        '- 动作序列包含频段拖动（单段增益变化）、预设切换、均衡器关开。',
        '',
        `JSON：\`${jsonPath}\``,
    ].join('\n');
    fs.writeFileSync(reportPath, md, 'utf8');
    console.log(`[eq-probe] 完成：passed=${passed} actions=${actions.length} failed=${failedActions.length} aoRecreate=${aoReloadCommands + hifiRebuildLogs} exclusiveLost=${nonExclusiveSamples} outputParamsLost=${outputParamsLostSnapshot + paramLossEvents} underruns=${underruns} positionRate=${position.rateMean} stalls=${position.stallCount}`);
    console.log(`[eq-probe] JSON: ${jsonPath}`);
    console.log(`[eq-probe] 报告: ${reportPath}`);
    if (!passed) {
        console.log(`[eq-probe] gate failures: ${Object.entries(gate).filter(([, v]) => !v).map(([k]) => k).join(', ')}`);
        process.exitCode = 1;
    }
}

main()
    .catch(error => {
        console.error(`[eq-probe] 失败：${(error && error.stack) || error}`);
        process.exitCode = 1;
    })
    .finally(async () => {
        await shutdown();
    });
