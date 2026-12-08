#!/usr/bin/env node
/**
 * M3-16 · HiFi 输出连续性回归矩阵（七场景）
 *
 * 背景与判据：docs/plans/hifi-output-regression.md 的 M3-16 一节。
 * 直接驱动生产会话 electron/hifi/mpvSession.cjs（createMpvSession），不开应用窗口、不起渲染层。
 *
 * 七类场景（次数不缩，单场约 10–20 分钟）：
 *   random-seek                100 次：随机位置 seek，每次等 1.4 s
 *   rapid-seek                  50 组：1 s 内连续 seek 3 次
 *   seek-then-pause             30 次：seek 后立刻 pause，2 s 后 play
 *   pause-then-seek             30 次：pause -> seek -> play
 *   seek-then-pause-then-resume 30 次：seek -> pause 0.8 s -> play
 *   gapless-then-seek           30 次：preloadNext 走到 gapless 切换后立刻 seek
 *   cross-format-then-seek      30 次：44.1k 与 96k 往返切歌后立刻 seek
 *
 * 指标口径（2026-11-25 专家建议，别再把 AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED 叫成 deviceReinit）：
 *   audioClientInit       mpv 日志里一次成功的 IAudioClient::Initialize（ao/wasapi 的 "Buffer frame count:" 行）
 *   bufferAlignmentRetry  AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED 出现次数（无害重试，不等于设备重开）
 *   aoRecreate            我们主动发起的 ao-reload 命令数 + 会话 [HiFi] 重建日志数
 *   outputParamsLost      audio-out-params 由非空变空/丢失的转换次数
 *   exclusiveLost         每次迭代结束时 outputMode !== 'exclusive' 的次数
 *   audibleGlitch         程序测不了，恒为 null（需人工听感）
 *
 * 用法：
 *   node dev/perf/app/hifi-output-matrix.mjs             # 完整矩阵
 *   node dev/perf/app/hifi-output-matrix.mjs --quick     # 冒烟（次数缩到约 1/20）
 *   node dev/perf/app/hifi-output-matrix.mjs --only=random-seek,gapless-then-seek
 *   node dev/perf/app/hifi-output-matrix.mjs --tag=m321  # 产物名带 -m321，不覆盖主报告/主 json/主 done
 *   node dev/perf/app/hifi-output-matrix.mjs --adopt-lock  # 承认已存在的 matrix| 锁（自己重启时用）
 *   node dev/perf/app/hifi-output-matrix.mjs --no-lock     # 不拿锁（仅冒烟）
 *
 * 产物（都在 .runtime/hifi-probe/verify/，不提交）：
 *   无 --tag：
 *     matrix-<ts>.json    机器可读：meta + summary + 每场景全量明细（含 phaseTrace）
 *     matrix-report.md    人读：场景 × 指标表、判据、异常格子日志证据、M3-21 阶段观察
 *     matrix-progress.md  跑的过程中每完成一个场景更新一次（给其他 agent 看进度）
 *     matrix.done         跑完的标记（完成时间 + 一行结论）
 *   带 --tag=xx（例如 M3-21 对比复跑，不覆盖全量矩阵的产物）：
 *     matrix-xx-<ts>.json / matrix-xx-report.md / matrix-xx-progress.md / matrix-xx.done
 *
 * 约束：零新依赖；只用 Node fs 写中文（不要 PowerShell Get-Content/Set-Content，会按 GBK 写坏）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);

// ── 路径 ─────────────────────────────────────────────────────────────────────
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.FOLIA_PROBE_ROOT
    ? path.resolve(process.env.FOLIA_PROBE_ROOT)
    : path.resolve(HERE, '..', '..', '..');
const PROBE_DIR = path.join(ROOT, '.runtime', 'hifi-probe');
const VERIFY_DIR = path.join(PROBE_DIR, 'verify');
const MATERIAL_DIR = path.join(VERIFY_DIR, 'materials');
const LOCK_PATH = path.join(VERIFY_DIR, 'audio.lock');

// 产物文件名：--tag=xx 时插在 matrix- 后缀位（matrix-m321-<ts>.json 等），
// 保证 M3-21 之类的对比复跑不会覆盖全量矩阵的报告 / json / done 标记。
function runFileSuffix() {
    return ARGS.tag ? `-${ARGS.tag}` : '';
}
function progressPath() {
    return path.join(VERIFY_DIR, `matrix${runFileSuffix()}-progress.md`);
}
function donePath() {
    return path.join(VERIFY_DIR, `matrix${runFileSuffix()}.done`);
}

const MPV_PATH = process.env.FOLIA_PROBE_MPV || 'C:\\Program Files\\MPV Player\\mpv.exe';
const TONE_PATH = path.join(PROBE_DIR, 'tone.wav'); // 44.1k/s16 立体声 30 s，可循环
const GA_PATH = path.join(PROBE_DIR, 'gapless-a.wav'); // 44.1k 7 s
const GB_PATH = path.join(PROBE_DIR, 'gapless-b.wav'); // 44.1k 7 s
const FORMAT_44_PATH = process.env.FOLIA_MATRIX_FORMAT_44
    ? path.resolve(process.env.FOLIA_MATRIX_FORMAT_44)
    : path.join(MATERIAL_DIR, 'format-44100-8s.wav'); // 默认本探针自建（hifi-material.mjs 不在时）
const FORMAT_96_PATH = process.env.FOLIA_MATRIX_FORMAT_96
    ? path.resolve(process.env.FOLIA_MATRIX_FORMAT_96)
    : path.join(MATERIAL_DIR, 'format-96000-8s.wav');

const { createMpvSession } = require(path.join(ROOT, 'electron', 'hifi', 'mpvSession.cjs'));
const { createMpvIpcClient } = require(path.join(ROOT, 'electron', 'hifi', 'mpvIpcClient.cjs'));
const { toFileUrl } = require(path.join(ROOT, 'electron', 'hifi', 'localPathSource.cjs'));

// ── 命令行 ───────────────────────────────────────────────────────────────────
const ARGS = parseArgs(process.argv.slice(2));

// ── 会话配置（与生产 HiFi 会话一致：独占 + 纯直通 + 静音下测） ─────────────────
const CONFIG = {
    exclusive: true,
    volume: 100,
    softwareVolume: false,
    audioDevice: 'auto',
    muted: true,
    dsdMode: 'pcm',
    mpvPath: null,
    keepExclusiveOnSeek: true,
    streamSilence: true,
};

// 七场景 + 次数（任务书：100/50/30×5，不缩）
const SCENE_ORDER = [
    'random-seek',
    'rapid-seek',
    'seek-then-pause',
    'pause-then-seek',
    'seek-then-pause-then-resume',
    'gapless-then-seek',
    'cross-format-then-seek',
];
const SCENE_COUNTS = {
    'random-seek': 100,
    'rapid-seek': 50,
    'seek-then-pause': 30,
    'pause-then-seek': 30,
    'seek-then-pause-then-resume': 30,
    'gapless-then-seek': 30,
    'cross-format-then-seek': 30,
};
// 用同一段可循环 tone.wav 的场景（其余场景用专用素材）
const TONE_SCENES = [
    'random-seek',
    'rapid-seek',
    'seek-then-pause',
    'pause-then-seek',
    'seek-then-pause-then-resume',
];

const STUB_BRIDGE = {
    start: async () => {},
    revoke: () => {},
    getSourceError: () => null,
    registerLocal: () => ({ token: 'stub-local', url: 'stub://local' }),
    registerRemote: () => ({ token: 'stub-remote', url: 'stub://remote' }),
};

// ── 全局状态 ─────────────────────────────────────────────────────────────────
const startedAtWall = Date.now();
const startedAtIso = isoLocal(startedAtWall);

let session = null;
let fatal = null;
let lockOwner = null;
const state = {
    mpvLogs: [], // { at, prefix, level, text }
    infos: [], // { at, text }  会话 [HiFi] info
    warns: [], // { at, text }  会话 [HiFi] warn
    commands: [], // { at, args }
    paramEvents: [], // { at, present }
    paramLosses: [], // { at, value }
    errors: [], // 会话 onError
    lastParamsPresent: undefined,
};
const sceneRows = Object.create(null);
const summary = [];
const progressLines = [];
let warmup = null;

// ── 小工具 ───────────────────────────────────────────────────────────────────
function parseArgs(argv) {
    const out = { quick: false, only: null, noLock: false, adoptLock: false, tag: null };
    for (const raw of argv) {
        if (raw === '--quick') out.quick = true;
        else if (raw === '--no-lock') out.noLock = true;
        else if (raw === '--adopt-lock') out.adoptLock = true;
        else if (raw.startsWith('--only=')) out.only = raw.slice('--only='.length).split(',').map(s => s.trim()).filter(Boolean);
        else if (raw.startsWith('--tag=')) out.tag = raw.slice('--tag='.length);
        else if (raw === '--help' || raw === '-h') {
            console.log('用法: node dev/perf/app/hifi-output-matrix.mjs [--quick] [--only=a,b] [--no-lock] [--adopt-lock] [--tag=xx]');
            process.exit(0);
        } else {
            console.error(`[matrix] 未知参数: ${raw}`);
            process.exit(2);
        }
    }
    return out;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function round(value, digits = 3) {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    const f = 10 ** digits;
    return Math.round(n * f) / f;
}
function randRange(min, max) {
    return round(min + Math.random() * (max - min), 2);
}
function avg(values) {
    if (!values.length) return null;
    return values.reduce((a, b) => a + b, 0) / values.length;
}
function countBy(values) {
    const out = Object.create(null);
    for (const value of values) out[String(value)] = (out[String(value)] || 0) + 1;
    return out;
}
function isoLocal(ms) {
    const d = new Date(ms);
    const pad = n => String(n).padStart(2, '0');
    const offsetMin = -d.getTimezoneOffset();
    const sign = offsetMin >= 0 ? '+' : '-';
    const abs = Math.abs(offsetMin);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}
function stampForFile(ms) {
    const d = new Date(ms);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}
function log(...message) {
    console.log(`[matrix ${isoLocal(Date.now()).slice(11, 19)}]`, ...message);
}
function safeStat(file) {
    try {
        const st = fs.statSync(file);
        return { exists: true, size: st.size };
    } catch {
        return { exists: false, size: 0 };
    }
}
function writeProgress() {
    const title = ARGS.tag
        ? `# HiFi 输出连续性回归矩阵 · ${ARGS.tag} 复跑进度`
        : '# M3-16 HiFi 输出连续性回归矩阵 · 运行进度';
    const lines = [
        title,
        '',
        `- 开始时间：${startedAtIso}`,
        `- 运行者：matrix（锁 ${LOCK_PATH}）`,
        `- 说明：每完成一个场景更新本文件；全部跑完后写 ${path.basename(donePath())} 并删除 audio.lock。`,
        '',
        ...progressLines.map(line => `- ${line}`),
        '',
    ];
    fs.writeFileSync(progressPath(), lines.join('\n'), 'utf8');
}

// ── 素材：hifi-material.mjs 未生成时自建 44.1k / 96k 8 s s16 WAV ───────────────
function writeSineWav(file, { sampleRate, seconds, freq = 1000, channels = 2, amplitude = 0.3 }) {
    const frames = Math.round(sampleRate * seconds);
    const bytesPerSample = 2;
    const blockAlign = channels * bytesPerSample;
    const dataSize = frames * blockAlign;
    const buffer = Buffer.alloc(44 + dataSize);
    buffer.write('RIFF', 0, 'ascii');
    buffer.writeUInt32LE(36 + dataSize, 4);
    buffer.write('WAVE', 8, 'ascii');
    buffer.write('fmt ', 12, 'ascii');
    buffer.writeUInt32LE(16, 16); // PCM fmt chunk size
    buffer.writeUInt16LE(1, 20); // PCM
    buffer.writeUInt16LE(channels, 22);
    buffer.writeUInt32LE(sampleRate, 24);
    buffer.writeUInt32LE(sampleRate * blockAlign, 28);
    buffer.writeUInt16LE(blockAlign, 32);
    buffer.writeUInt16LE(16, 34);
    buffer.write('data', 36, 'ascii');
    buffer.writeUInt32LE(dataSize, 40);
    const fadeFrames = Math.max(1, Math.round(sampleRate * 0.02));
    for (let frame = 0; frame < frames; frame += 1) {
        const fadeIn = Math.min(1, frame / fadeFrames);
        const fadeOut = Math.min(1, (frames - 1 - frame) / fadeFrames);
        const sample = Math.sin((2 * Math.PI * freq * frame) / sampleRate) * amplitude * fadeIn * fadeOut;
        const int16 = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)));
        for (let ch = 0; ch < channels; ch += 1) {
            buffer.writeInt16LE(int16, 44 + frame * blockAlign + ch * bytesPerSample);
        }
    }
    fs.writeFileSync(file, buffer);
}

function ensureAssets() {
    fs.mkdirSync(VERIFY_DIR, { recursive: true });
    fs.mkdirSync(MATERIAL_DIR, { recursive: true });
    if (!safeStat(TONE_PATH).exists) throw new Error(`缺少测试素材：${TONE_PATH}`);
    if (!safeStat(GA_PATH).exists) throw new Error(`缺少测试素材：${GA_PATH}`);
    if (!safeStat(GB_PATH).exists) throw new Error(`缺少测试素材：${GB_PATH}`);
    const generated = [];
    if (!safeStat(FORMAT_44_PATH).exists) {
        writeSineWav(FORMAT_44_PATH, { sampleRate: 44100, seconds: 8 });
        generated.push('format-44100-8s.wav');
    }
    if (!safeStat(FORMAT_96_PATH).exists) {
        writeSineWav(FORMAT_96_PATH, { sampleRate: 96000, seconds: 8 });
        generated.push('format-96000-8s.wav');
    }
    if (generated.length) log('自建跨格式素材:', generated.join(', '));
}

// ── 设备锁（独占声卡串行） ────────────────────────────────────────────────────
// 规则（M3-21 复跑时的要求）：不强抢。锁不存在 → wx 原子写入自己的名字；
// 存在则每 5 s 重读；连续 60 s 内容不变时，只有 owner pid 已经不在了才接管（删掉重写），
// pid 还活着就继续等——对方在跑时即使不刷新锁内容也不能抢。最多等 40 分钟。
const LOCK_STALE_MS = 60000;
let lastLockText = null;
let lastLockChangeAt = 0;

function lockPid(text) {
    const matched = /pid-(\d+)/.exec(text || '');
    return matched ? Number(matched[1]) : null;
}
function pidAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === 'EPERM'; // 存在但没权限发信号，也算活着
    }
}

async function acquireLock() {
    fs.mkdirSync(VERIFY_DIR, { recursive: true });
    const owner = `matrix|${isoLocal(Date.now())}|pid-${process.pid}`;
    const deadline = Date.now() + 40 * 60 * 1000;
    let waited = 0;
    for (;;) {
        // --adopt-lock：锁内容仍是 matrix|... 说明是上一次自己留下的，直接接手（不再等 40 分钟）。
        if (ARGS.adoptLock) {
            const existing = readLock();
            if (existing !== null && existing.startsWith('matrix|')) {
                fs.writeFileSync(LOCK_PATH, owner, 'utf8');
                lockOwner = owner;
                lastLockText = owner;
                lastLockChangeAt = Date.now();
                log(`接手自家 audio.lock：${owner}`);
                return true;
            }
        }
        try {
            fs.writeFileSync(LOCK_PATH, owner, { encoding: 'utf8', flag: 'wx' });
            lockOwner = owner;
            lastLockText = owner;
            lastLockChangeAt = Date.now();
            log(`拿到 audio.lock：${owner}`);
            return true;
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
        }
        const currentText = readLock();
        if (currentText === null) {
            await sleep(50); // 对方刚好释放/自己刚被删，立刻重试 wx
            continue;
        }
        if (currentText !== lastLockText) {
            lastLockText = currentText;
            lastLockChangeAt = Date.now();
        }
        const unchangedMs = Date.now() - lastLockChangeAt;
        if (unchangedMs >= LOCK_STALE_MS) {
            const pid = lockPid(currentText);
            if (pid !== null && !pidAlive(pid)) {
                log(`audio.lock 已 ${Math.round(unchangedMs / 1000)} s 未变且 owner pid ${pid} 已不在，接管旧锁`);
                try {
                    if (readLock() === currentText) fs.unlinkSync(LOCK_PATH);
                } catch {
                    // 别人刚好又拿走了，下一轮重试
                }
                continue;
            }
            log(`audio.lock 已 ${Math.round(unchangedMs / 1000)} s 未变，但 owner（${currentText}）还活着，继续等，不抢`);
            lastLockChangeAt = Date.now(); // 别每 5 s 反复刷这条
        }
        if (waited % 60000 === 0) {
            log(`audio.lock 被占用（${currentText}），每 5 s 重试，已等 ${Math.round(waited / 1000)} s`);
        }
        if (Date.now() > deadline) return false;
        await sleep(5000);
        waited += 5000;
    }
}
function readLock() {
    try {
        return fs.readFileSync(LOCK_PATH, 'utf8').trim();
    } catch {
        return null;
    }
}
function releaseLock() {
    try {
        const current = readLock();
        if (current !== null && lockOwner !== null && current === lockOwner) fs.unlinkSync(LOCK_PATH);
    } catch {
        // 释放失败不影响结论
    }
}

// ── 会话与日志采集 ────────────────────────────────────────────────────────────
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
            // 记录命令失败不影响会话
        }
        return originalCommand(...commandArgs);
    };
    client.onEvent(tapEvent);
    client.onPropertyChange('audio-out-params', value => {
        const present = value !== null && value !== undefined;
        if (state.lastParamsPresent === true && !present) state.paramLosses.push({ at: Date.now(), value });
        state.lastParamsPresent = present;
        state.paramEvents.push({ at: Date.now(), present });
    });
    return client;
}

async function prepareSession() {
    session = createMpvSession({
        platform: 'win32',
        resolveRuntime: async () => ({ path: MPV_PATH }),
        bridge: STUB_BRIDGE,
        createIpcClient: makeIpcClient,
        onState: () => {},
        onClock: () => {},
        onError: error => {
            state.errors.push({ at: Date.now(), message: String((error && error.message) || error) });
        },
        logInfo: line => state.infos.push({ at: Date.now(), text: String(line) }),
        logWarn: line => state.warns.push({ at: Date.now(), text: String(line) }),
        idleExitMs: 30 * 60 * 1000,
        keepExclusiveOnSeek: true,
        crashWindowMs: 10000,
        crashLimit: 3,
        loadTimeoutMs: 15000,
        clockIntervalMs: 250,
    });
    await session.configure(CONFIG);
    log('会话已创建，配置：独占 + streamSilence + keepExclusiveOnSeek + muted');
}

async function shutdown() {
    if (!session) return;
    const current = session;
    session = null;
    try {
        await current.dispose(); // 内部会等 mpv 自己 quit，2 s 不走再杀
    } catch (error) {
        log('dispose 失败:', String((error && error.message) || error));
    }
    await sleep(1500); // 别在 mpv 收尾前 process.exit（冒烟时因此留下过孤儿进程）
    try {
        if (typeof current.killSync === 'function') current.killSync();
    } catch {
        // 已经退了
    }
    log('会话已关闭');
}

// ── 快照 ─────────────────────────────────────────────────────────────────────
function snapshotView() {
    let snap;
    try {
        snap = session ? session.getSnapshot() : null;
    } catch (error) {
        return { error: String((error && error.message) || error) };
    }
    if (!snap) return { error: 'no-session' };
    const params = snap.audioOutParams ?? null;
    let outParams = null;
    if (params && typeof params === 'object') {
        outParams = {
            samplerate: params.samplerate ?? null,
            format: params.format ?? null,
            channels: params.channels ?? params.channelCount ?? null,
        };
    } else if (params !== null) {
        outParams = { raw: String(params) };
    }
    // 会话把「没降级」序列化成字符串 'none'：这里统一归一成 null，别把 'none' 当成一次降级原因统计进去。
    const normalizeReason = value => (value === undefined || value === null || value === '' || value === 'none' ? null : value);
    return {
        outputMode: snap.outputMode ?? null,
        phase: snap.phase ?? null,
        fallbackReason: normalizeReason(snap.fallbackReason),
        fallbackScope: normalizeReason(snap.fallbackScope),
        trackGeneration: snap.trackGeneration ?? null,
        trackKey: snap.trackKey ?? null,
        paused: snap.paused === true,
        status: snap.status ?? null,
        currentAo: snap.currentAo ?? null,
        exclusive: snap.exclusive === true,
        exclusiveRequested: snap.exclusiveRequested === true,
        exclusiveEstablished: snap.exclusiveEstablished === true,
        audioOutParams: outParams,
        // M3-21：会话自己从有到无记的 outputParamsLost（只在有输出可用的阶段计数，受控拆流不算）。
        // 与我们按属性监听算的 metrics.outputParamsLost 互相印证。
        sessionOutputParamsLost: typeof snap.outputParamsLost === 'number' ? snap.outputParamsLost : null,
        positionSec: round(snap.positionSec, 2),
        durationSec: round(snap.durationSec, 2),
        seekRebuilds: snap.seekRebuilds ?? null,
    };
}

function lostStage(row) {
    if (!row || !row.end || row.end.outputMode === 'exclusive') return null;
    const checkpoints = row.checkpoints || {};
    for (const name of Object.keys(checkpoints)) {
        const snap = checkpoints[name];
        if (snap && snap.outputMode && snap.outputMode !== 'exclusive') return name;
    }
    if (Array.isArray(row.checkpointOrder)) {
        for (const name of row.checkpointOrder) {
            const snap = checkpoints[name];
            if (snap && snap.outputMode && snap.outputMode !== 'exclusive') return name;
        }
    }
    return 'end';
}

// ── M3-21 阶段序列采样 ───────────────────────────────────────────────────────
// 每个迭代窗口内每 20 ms 读一次内存快照，只保留「phase 发生变化」的时刻，得到真实的
// NORMAL_PLAYBACK -> SEEK_SETTLING -> PAUSED -> NORMAL_PLAYBACK 序列。
// getSnapshot 只读内存快照、不发 IPC，20 ms 采样不会打扰 mpv 的播放。
const PHASE_TRACE_INTERVAL_MS = 20;
function beginPhaseTrace() {
    const trace = { startedAt: Date.now(), timer: null, transitions: [], last: undefined, samples: 0 };
    if (!session) return trace;
    const sample = () => {
        if (!session) return;
        let snap;
        try {
            snap = session.getSnapshot();
        } catch {
            return;
        }
        if (!snap) return;
        trace.samples += 1;
        const phase = snap.phase ?? null;
        if (phase === trace.last) return;
        trace.last = phase;
        trace.transitions.push({
            t: Date.now() - trace.startedAt,
            phase,
            outputMode: snap.outputMode ?? null,
            paused: snap.paused === true,
            positionSec: round(snap.positionSec, 2),
        });
    };
    sample();
    trace.timer = setInterval(sample, PHASE_TRACE_INTERVAL_MS);
    return trace;
}
function endPhaseTrace(trace) {
    if (!trace) return null;
    if (trace.timer !== null) clearInterval(trace.timer);
    trace.timer = null;
    return {
        intervalMs: PHASE_TRACE_INTERVAL_MS,
        samples: trace.samples,
        sequence: trace.transitions.map(item => item.phase).join(' → '),
        transitions: trace.transitions,
    };
}

// ── 指标采集（mark / harvest） ────────────────────────────────────────────────
const EVIDENCE_RE = /(Accepted as|^AO: \[|^Buffer frame count:|AUDCLNT|nder-?run|rebuild|reopen|switching (this session )?to shared|takes the exclusive output back|kept the output alive|Selecting device|keeps falling behind|late to report)/i;
const HIFI_REBUILD_RE = /rebuild|reopening the output/i;

function mark() {
    return {
        at: Date.now(),
        mpv: state.mpvLogs.length,
        info: state.infos.length,
        warn: state.warns.length,
        cmd: state.commands.length,
        loss: state.paramLosses.length,
        err: state.errors.length,
    };
}

function harvest(m) {
    const mpv = state.mpvLogs.slice(m.mpv);
    const infos = state.infos.slice(m.info);
    const warns = state.warns.slice(m.warn);
    const commands = state.commands.slice(m.cmd);
    const losses = state.paramLosses.slice(m.loss);
    const errors = state.errors.slice(m.err);
    const count = (list, predicate) => list.reduce((total, item) => total + (predicate(item) ? 1 : 0), 0);
    const aoLines = mpv.filter(line => line.prefix === 'ao/wasapi');
    const audioClientInit = count(aoLines, line => /^Buffer frame count:/.test(line.text));
    const audioClientInitAttempts = count(aoLines, line => /^Trying buffer duration/.test(line.text));
    const bufferAlignmentRetry = count(mpv, line => line.text.includes('AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED'));
    const aoInstances = count(mpv, line => /^AO: \[/.test(line.text));
    const aoReloadCommands = count(commands, command => Array.isArray(command.args) && command.args[0] === 'ao-reload');
    const hifiRebuildLogs =
        count(infos, line => HIFI_REBUILD_RE.test(line.text)) + count(warns, line => HIFI_REBUILD_RE.test(line.text));
    const keptAliveLogs = count(infos, line => /kept the output alive/.test(line.text));
    const exclusiveRearmLogs = count(infos, line => /takes the exclusive output back/.test(line.text));
    const sharedFallbackLogs =
        count(infos, line => /switching this session to shared output/.test(line.text)) +
        count(warns, line => /switching this session to shared output/.test(line.text));
    const underruns = count(mpv, line => /under-?run/i.test(line.text));
    const accepted = Object.create(null);
    for (const line of aoLines) {
        const matched = /Accepted as .*\((exclusive|shared)\)/.exec(line.text);
        if (matched) accepted[matched[1]] = (accepted[matched[1]] || 0) + 1;
    }
    const evidence = [];
    const pushEvidence = (source, line) => {
        if (evidence.length >= 60) return;
        if (!EVIDENCE_RE.test(line.text)) return;
        evidence.push({ t: line.at - m.at, src: source, text: line.text });
    };
    for (const line of mpv) pushEvidence(`mpv/${line.prefix}/${line.level}`, line);
    for (const line of infos) pushEvidence('hifi/info', line);
    for (const line of warns) pushEvidence('hifi/warn', line);
    return {
        audioClientInit,
        audioClientInitAttempts,
        bufferAlignmentRetry,
        aoRecreate: aoReloadCommands + hifiRebuildLogs,
        aoReloadCommands,
        hifiRebuildLogs,
        aoInstances,
        outputParamsLost: losses.length,
        underruns,
        keptAliveLogs,
        exclusiveRearmLogs,
        sharedFallbackLogs,
        accepted,
        errorCount: errors.length,
        evidence,
    };
}

// ── 载入 / 恢复 / seek ───────────────────────────────────────────────────────
async function loadTrack(trackKey, file, options = {}) {
    const startedAt = Date.now();
    const result = await session.load({
        trackKey,
        songKey: trackKey,
        source: { kind: 'local-path', url: toFileUrl(file) },
        paused: false,
        loopFile: options.loop === true,
        startSec: typeof options.startSec === 'number' ? options.startSec : 0,
    });
    const snap = snapshotView();
    return {
        ok: result ? result.ok === true : null,
        loadMs: Date.now() - startedAt,
        samplerate: snap.audioOutParams ? snap.audioOutParams.samplerate ?? null : null,
        outputMode: snap.outputMode ?? null,
    };
}

async function ensureLoopTone(tag) {
    await loadTrack(`tone-${tag}`, TONE_PATH, { loop: true, startSec: randRange(1, 20) });
    await sleep(1300);
}

let recoverSeq = 0;
async function recoverExclusive(tag) {
    recoverSeq += 1;
    const key = `${tag || 'recover'}-${recoverSeq}`;
    try {
        await loadTrack(key, TONE_PATH, { loop: true, startSec: randRange(1, 20) });
    } catch (error) {
        return { ok: false, error: String((error && error.message) || error) };
    }
    await sleep(1400);
    if (session.getSnapshot().outputMode === 'exclusive') return { ok: true };
    await sleep(1400);
    return { ok: session.getSnapshot().outputMode === 'exclusive' };
}

async function doSeek(targetSec) {
    const startedAt = Date.now();
    await session.seek(targetSec);
    return Date.now() - startedAt;
}

/** 一次迭代的收尾：harvest 该窗口指标；若结束时不在独占，做一次「下一首回独占」的恢复载入。 */
async function finish(m, startedAt, extra = {}) {
    const end = snapshotView();
    const metrics = harvest(m);
    const row = {
        elapsedMs: Date.now() - startedAt,
        end,
        metrics,
        ...extra,
    };
    if (end.outputMode !== 'exclusive') {
        const recoveryMark = mark();
        const recoveryStartedAt = Date.now();
        const recovery = await recoverExclusive(extra.recoveryTag);
        row.recovery = {
            elapsedMs: Date.now() - recoveryStartedAt,
            result: recovery,
            end: snapshotView(),
            metrics: harvest(recoveryMark),
        };
    }
    return row;
}

// ── 七类场景 ─────────────────────────────────────────────────────────────────
async function setupForScene(name) {
    switch (name) {
        case 'random-seek':
            await ensureLoopTone('random');
            break;
        case 'rapid-seek':
            await ensureLoopTone('rapid');
            break;
        case 'seek-then-pause':
            await ensureLoopTone('seek-pause');
            break;
        case 'pause-then-seek':
            await ensureLoopTone('pause-seek');
            break;
        case 'seek-then-pause-then-resume':
            await ensureLoopTone('seek-pause-resume');
            break;
        case 'gapless-then-seek':
            break; // 每轮自己 load gapless-a
        case 'cross-format-then-seek':
            await loadTrack('cross-setup-44', FORMAT_44_PATH, { startSec: 0 });
            await sleep(1300);
            break;
        default:
            throw new Error(`未知场景：${name}`);
    }
}

async function runOne(name, index) {
    switch (name) {
        case 'random-seek':
            return runRandomSeek(index);
        case 'rapid-seek':
            return runRapidSeek(index);
        case 'seek-then-pause':
            return runSeekThenPause(index);
        case 'pause-then-seek':
            return runPauseThenSeek(index);
        case 'seek-then-pause-then-resume':
            return runSeekThenPauseThenResume(index);
        case 'gapless-then-seek':
            return runGaplessThenSeek(index);
        case 'cross-format-then-seek':
            return runCrossFormatThenSeek(index);
        default:
            throw new Error(`未知场景：${name}`);
    }
}

async function runRandomSeek() {
    const target = randRange(1, 27);
    const m = mark();
    const startedAt = Date.now();
    const seekMs = await doSeek(target);
    await sleep(1400);
    return finish(m, startedAt, { positionSec: target, seekMs });
}

async function runRapidSeek() {
    const positions = [randRange(1, 27), randRange(1, 27), randRange(1, 27)];
    const m = mark();
    const startedAt = Date.now();
    const seekDurations = [];
    for (const target of positions) {
        seekDurations.push(await doSeek(target));
        await sleep(120); // 3 次落在 ~1 s 内
    }
    await sleep(1400);
    return finish(m, startedAt, { positions, seekMs: seekDurations });
}

async function runSeekThenPause() {
    const target = randRange(1, 27);
    const m = mark();
    const startedAt = Date.now();
    const seekMs = await doSeek(target);
    const afterSeek = snapshotView();
    await session.pause();
    const afterPause = snapshotView();
    await sleep(2000); // 任务书：seek 后立刻 pause，2 s 后 play
    const afterHold = snapshotView();
    await session.play();
    const afterPlay = snapshotView();
    await sleep(1400);
    return finish(m, startedAt, {
        positionSec: target,
        seekMs,
        checkpoints: { afterSeek, afterPause, afterHold, afterPlay },
        checkpointOrder: ['afterSeek', 'afterPause', 'afterHold', 'afterPlay'],
    });
}

async function runPauseThenSeek() {
    const target = randRange(1, 27);
    const m = mark();
    const startedAt = Date.now();
    await session.pause();
    const afterPause = snapshotView();
    await sleep(300);
    const seekMs = await doSeek(target);
    const afterSeek = snapshotView();
    await sleep(800);
    const afterHold = snapshotView();
    await session.play();
    const afterPlay = snapshotView();
    await sleep(1400);
    return finish(m, startedAt, {
        positionSec: target,
        seekMs,
        checkpoints: { afterPause, afterSeek, afterHold, afterPlay },
        checkpointOrder: ['afterPause', 'afterSeek', 'afterHold', 'afterPlay'],
    });
}

async function runSeekThenPauseThenResume() {
    const target = randRange(1, 27);
    const m = mark();
    const startedAt = Date.now();
    const seekMs = await doSeek(target);
    const afterSeek = snapshotView();
    await session.pause();
    const afterPause = snapshotView();
    await sleep(800);
    const afterHold = snapshotView();
    await session.play();
    const afterPlay = snapshotView();
    await sleep(1400);
    return finish(m, startedAt, {
        positionSec: target,
        seekMs,
        checkpoints: { afterSeek, afterPause, afterHold, afterPlay },
        checkpointOrder: ['afterSeek', 'afterPause', 'afterHold', 'afterPlay'],
    });
}

async function runGaplessThenSeek(index) {
    const keyA = `gapless-${index}-a`;
    const keyB = `gapless-${index}-b`;
    const load = await loadTrack(keyA, GA_PATH, { startSec: 5 }); // 7 s 素材，约 2 s 后切
    await sleep(600);
    const before = snapshotView();
    const generationBefore = before.trackGeneration;
    const m = mark(); // 窗口从「预载后」开始：含 gapless 切换 + seek + settle
    const startedAt = Date.now();
    let preloaded = null;
    let preloadError = null;
    try {
        preloaded = await session.preloadNext({
            trackKey: keyB,
            songKey: keyB,
            source: { kind: 'local-path', url: toFileUrl(GB_PATH) },
        });
    } catch (error) {
        preloadError = String((error && error.message) || error);
    }
    let switched = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
        const snap = session.getSnapshot();
        if (snap && snap.trackGeneration !== generationBefore && snap.trackKey === keyB) {
            switched = true;
            break;
        }
        await sleep(25);
    }
    const switchWaitMs = Date.now() - startedAt;
    const afterSwitch = snapshotView();
    const target = randRange(1, 5); // gapless-b 7 s
    const seekMs = await doSeek(target);
    await sleep(1400);
    return finish(m, startedAt, {
        loadMs: load.loadMs,
        positionSec: target,
        seekMs,
        preloaded,
        preloadError,
        switched,
        switchWaitMs,
        generationBefore,
        generationAfter: afterSwitch.trackGeneration,
        checkpoints: { before, afterSwitch },
        checkpointOrder: ['before', 'afterSwitch'],
    });
}

async function runCrossFormatThenSeek(index) {
    const use96 = index % 2 === 0; // setup 是 44.1k；偶数轮切到 96k
    const file = use96 ? FORMAT_96_PATH : FORMAT_44_PATH;
    const formatLabel = use96 ? '96k' : '44.1k';
    const before = snapshotView();
    const m = mark(); // 窗口含「换格式切歌 + seek + settle」
    const startedAt = Date.now();
    const load = await loadTrack(`cross-${index}-${formatLabel}`, file, { startSec: 0 });
    const target = randRange(1, 6); // 8 s 素材
    const seekMs = await doSeek(target);
    await sleep(1400);
    return finish(m, startedAt, {
        fromSamplerate: before.audioOutParams ? before.audioOutParams.samplerate ?? null : null,
        toSamplerate: load.samplerate,
        loadMs: load.loadMs,
        positionSec: target,
        seekMs,
        format: formatLabel,
    });
}

// ── 聚合与报告 ───────────────────────────────────────────────────────────────
function aggregate(name, rows) {
    const ok = rows.filter(row => row.status !== 'error');
    const sum = key => ok.reduce((total, row) => total + (Number(row.metrics && row.metrics[key]) || 0), 0);
    const seekValues = [];
    for (const row of ok) {
        if (Array.isArray(row.seekMs)) seekValues.push(...row.seekMs.filter(Number.isFinite));
        else if (Number.isFinite(row.seekMs)) seekValues.push(row.seekMs);
    }
    // M3-21 阶段观测：每个 checkpoint 见到的 phase 分布，以及每个窗口内去重后的 phase 序列。
    const checkpointPhases = Object.create(null);
    const observedPhases = Object.create(null);
    const phaseSequences = Object.create(null);
    for (const row of ok) {
        for (const [ckName, snap] of Object.entries(row.checkpoints || {})) {
            if (!snap) continue;
            const phase = snap.phase || 'n/a';
            checkpointPhases[ckName] = checkpointPhases[ckName] || Object.create(null);
            checkpointPhases[ckName][phase] = (checkpointPhases[ckName][phase] || 0) + 1;
        }
        const trace = row.phaseTrace;
        for (const step of (trace && trace.transitions) || []) {
            if (!step || !step.phase) continue;
            observedPhases[step.phase] = (observedPhases[step.phase] || 0) + 1;
        }
        if (trace && trace.sequence) phaseSequences[trace.sequence] = (phaseSequences[trace.sequence] || 0) + 1;
    }
    return {
        scene: name,
        runs: rows.length,
        errors: rows.length - ok.length,
        audioClientInit: sum('audioClientInit'),
        audioClientInitAttempts: sum('audioClientInitAttempts'),
        bufferAlignmentRetry: sum('bufferAlignmentRetry'),
        aoRecreate: sum('aoRecreate'),
        aoReloadCommands: sum('aoReloadCommands'),
        hifiRebuildLogs: sum('hifiRebuildLogs'),
        aoInstances: sum('aoInstances'),
        outputParamsLost: sum('outputParamsLost'),
        underruns: sum('underruns'),
        keptAliveLogs: sum('keptAliveLogs'),
        exclusiveRearmLogs: sum('exclusiveRearmLogs'),
        sharedFallbackLogs: sum('sharedFallbackLogs'),
        sessionErrors: sum('errorCount'),
        exclusiveLost: ok.filter(row => row.end && row.end.outputMode !== 'exclusive').length,
        endModes: countBy(ok.map(row => (row.end && row.end.outputMode) || 'n/a')),
        endPhases: countBy(ok.map(row => (row.end && row.end.phase) || 'n/a')),
        fallbackReasons: countBy(ok.map(row => row.end && row.end.fallbackReason).filter(Boolean)),
        lostStages: countBy(ok.filter(row => row.lostAt).map(row => row.lostAt)),
        seekMs: seekValues.length
            ? { count: seekValues.length, avg: round(avg(seekValues), 1), max: round(Math.max(...seekValues), 1) }
            : null,
        durationSec: round(ok.reduce((total, row) => total + (row.elapsedMs || 0), 0) / 1000, 1),
        audibleGlitch: null,
        // M3-21 阶段观测（旧代码下这些阶段不会出现，字段为空/只有旧阶段）。
        checkpointPhases,
        observedPhases,
        phaseSequences,
    };
}

function fmtEndModes(modes) {
    const entries = Object.entries(modes || {});
    if (!entries.length) return '—';
    return entries.map(([mode, n]) => `${mode}×${n}`).join(', ');
}

function fmtLostStages(stages) {
    const entries = Object.entries(stages || {});
    if (!entries.length) return '—';
    return entries.map(([stage, n]) => `${stage}×${n}`).join(', ');
}

function sceneTableLines() {
    const lines = [
        '| 场景 | 次数 | audioClientInit | bufferAlignmentRetry | aoRecreate | outputParamsLost | exclusiveLost | underruns | 结束输出模式 |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
    ];
    for (const row of summary) {
        lines.push(
            `| ${row.scene} | ${row.runs}${row.errors ? `（错 ${row.errors}）` : ''} | ${row.audioClientInit} | ${row.bufferAlignmentRetry} | ${row.aoRecreate} | ${row.outputParamsLost} | ${row.exclusiveLost} | ${row.underruns} | ${fmtEndModes(row.endModes)} |`,
        );
    }
    const total = summary.reduce(
        (acc, row) => {
            acc.runs += row.runs;
            acc.audioClientInit += row.audioClientInit;
            acc.bufferAlignmentRetry += row.bufferAlignmentRetry;
            acc.aoRecreate += row.aoRecreate;
            acc.outputParamsLost += row.outputParamsLost;
            acc.exclusiveLost += row.exclusiveLost;
            acc.underruns += row.underruns;
            return acc;
        },
        { runs: 0, audioClientInit: 0, bufferAlignmentRetry: 0, aoRecreate: 0, outputParamsLost: 0, exclusiveLost: 0, underruns: 0 },
    );
    lines.push(
        `| **合计** | **${total.runs}** | ${total.audioClientInit} | ${total.bufferAlignmentRetry} | ${total.aoRecreate} | ${total.outputParamsLost} | ${total.exclusiveLost} | ${total.underruns} | — |`,
    );
    return lines;
}

function detailTableLines() {
    const lines = [
        '| 场景 | seek 耗时 avg/max (ms) | keptAlive 日志 | 掉共享发生在哪个 checkpoint | fallbackReason | 场景耗时 |',
        '| --- | ---: | ---: | --- | --- | ---: |',
    ];
    for (const row of summary) {
        const seek = row.seekMs ? `${row.seekMs.avg} / ${row.seekMs.max}（${row.seekMs.count} 次）` : '—';
        const reasons = Object.entries(row.fallbackReasons || {});
        lines.push(
            `| ${row.scene} | ${seek} | ${row.keptAliveLogs} | ${fmtLostStages(row.lostStages)} | ${reasons.length ? reasons.map(([k, n]) => `${k}×${n}`).join(', ') : '—'} | ${row.durationSec}s |`,
        );
    }
    return lines;
}

function evidenceLines(evidence, limit = 8) {
    if (!evidence || !evidence.length) return ['  - （窗口内没有匹配到证据行）'];
    return evidence.slice(0, limit).map(item => `  - [${item.t >= 0 ? `+${item.t}ms` : `${item.t}ms`}] ${item.src}: ${item.text}`);
}

function anomalyRowsFor(scene) {
    const rows = (sceneRows[scene] || []).filter(row => row.status !== 'error');
    return rows.filter(row => {
        const end = row.end || {};
        const metrics = row.metrics || {};
        return end.outputMode !== 'exclusive' || (metrics.aoRecreate || 0) > 0 || (metrics.sharedFallbackLogs || 0) > 0 || (metrics.errorCount || 0) > 0;
    });
}

function anomalySectionLines() {
    const lines = [];
    const scenes = summary.map(row => row.scene);
    const anomalous = scenes.filter(scene => {
        const row = summary.find(item => item.scene === scene);
        return row.exclusiveLost > 0 || row.aoRecreate > 0 || row.errors > 0 || row.sharedFallbackLogs > 0 || row.sessionErrors > 0;
    });
    if (!anomalous.length) {
        lines.push(`没有发现异常格子：${scenes.length} 个场景的 \`exclusiveLost\` 与 \`aoRecreate\` 全部为 0。`, '');
    } else {
        for (const scene of anomalous) {
            const agg = summary.find(item => item.scene === scene);
            lines.push(`### ${scene}（exclusiveLost=${agg.exclusiveLost}, aoRecreate=${agg.aoRecreate}, error=${agg.errors}）`, '');
            const rows = anomalyRowsFor(scene);
            if (!rows.length) {
                lines.push('- 该场景没有逐条的异常迭代记录（可能是聚合层面的 error）。', '');
                continue;
            }
            for (const row of rows.slice(0, 5)) {
                lines.push(
                    `- 第 ${row.index + 1} 次：结束 outputMode=${row.end && row.end.outputMode}，phase=${row.end && row.end.phase}，掉共享发生在 ${row.lostAt || 'end'}` +
                        (row.end && row.end.fallbackReason ? `，fallbackReason=${row.end.fallbackReason}` : '') +
                        (row.recovery ? `；恢复载入 ${row.recovery.result && row.recovery.result.ok ? '回到独占' : '仍未回到独占'}` : ''),
                );
                if (row.checkpoints) {
                    for (const [name, snap] of Object.entries(row.checkpoints)) {
                        if (!snap || !snap.outputMode) continue;
                        lines.push(`  - checkpoint ${name}: outputMode=${snap.outputMode}, phase=${snap.phase}, paused=${snap.paused}`);
                    }
                }
                lines.push(...evidenceLines(row.metrics && row.metrics.evidence, 8));
                lines.push('');
            }
            if (rows.length > 5) lines.push(`- 另有 ${rows.length - 5} 次同类异常，全量见 JSON 的 details。`, '');
        }
    }
    // 预期的非零（不算故障）单独说明
    const expected = summary.filter(row => {
        return row.exclusiveLost === 0 && row.aoRecreate === 0 && (row.audioClientInit > 0 || row.bufferAlignmentRetry > 0 || row.outputParamsLost > 0);
    });
    if (expected.length) {
        lines.push('### 预期内的非零（不算故障）', '');
        for (const row of expected) {
            const notes = [];
            if (row.audioClientInit > 0) notes.push(`audioClientInit=${row.audioClientInit}（每次换输出格式 mpv 必须新开一次 AudioClient）`);
            if (row.bufferAlignmentRetry > 0) notes.push(`bufferAlignmentRetry=${row.bufferAlignmentRetry}（Realtek 每次新开设备都会带 1 条 AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED 无害重试）`);
            if (row.outputParamsLost > 0) notes.push(`outputParamsLost=${row.outputParamsLost}（换格式时旧流参数先失效再报新参数，属正常切换）`);
            if (row.underruns > 0) notes.push(`underruns=${row.underruns}（换格式瞬间新 AO 起步的单条 "Under-run: Device delay: -N ns" warn，同一毫秒内紧跟在 AO 报告之后；无 fallback、无掉独占，属切换瞬态，不判故障）`);
            lines.push(`- **${row.scene}**：${notes.join('；')}。`);
        }
        lines.push('');
    }
    return lines;
}

function buildM321() {
    const names = ['seek-then-pause', 'pause-then-seek', 'seek-then-pause-then-resume'];
    const result = [];
    for (const scene of names) {
        const rows = (sceneRows[scene] || []).filter(row => row.status !== 'error');
        if (!rows.length) continue;
        const lost = rows.filter(row => row.end && row.end.outputMode !== 'exclusive');
        const relevantEvidence = [];
        for (const row of lost) {
            const evidence = ((row.metrics && row.metrics.evidence) || []).filter(item =>
                /keeps falling behind|switching this session to shared|under-?run|rebuild|fallback/i.test(item.text),
            );
            for (const item of evidence) relevantEvidence.push({ index: row.index, ...item });
            if (relevantEvidence.length >= 12) break;
        }
        result.push({
            scene,
            runs: rows.length,
            lost: lost.length,
            lostStages: countBy(lost.map(row => row.lostAt)),
            fallbackReasons: countBy(lost.map(row => (row.end && row.end.fallbackReason) || 'unknown')),
            underrunsInLostWindows: lost.map(row => (row.metrics && row.metrics.underruns) || 0),
            samples: lost.slice(0, 5).map(row => ({
                index: row.index,
                lostAt: row.lostAt,
                endPhase: row.end && row.end.phase,
                fallbackReason: row.end && row.end.fallbackReason,
                underruns: (row.metrics && row.metrics.underruns) || 0,
                checkpoints: Object.fromEntries(
                    Object.entries(row.checkpoints || {}).map(([name, snap]) => [
                        name,
                        snap ? { outputMode: snap.outputMode, phase: snap.phase, paused: snap.paused, fallbackReason: snap.fallbackReason } : null,
                    ]),
                ),
            })),
            evidence: relevantEvidence.slice(0, 10),
        });
    }
    return result;
}

function m321Lines(m321) {
    const lines = [];
    if (!m321.length) return ['（本轮没有跑到 seek→pause 类场景）', ''];
    const totalRuns = m321.reduce((total, item) => total + item.runs, 0);
    const totalLost = m321.reduce((total, item) => total + item.lost, 0);
    lines.push(
        `- seek→pause 三场景合计 **${totalRuns} 次**，结束不在独占 **${totalLost} 次**（${totalRuns ? round((totalLost / totalRuns) * 100, 1) : 0}%）。`,
    );
    for (const item of m321) {
        lines.push(
            `- **${item.scene}**：${item.runs} 次里掉共享 ${item.lost} 次；阶段分布 ${fmtLostStages(item.lostStages)}；fallbackReason ${Object.keys(item.fallbackReasons).length ? Object.entries(item.fallbackReasons).map(([k, n]) => `${k}×${n}`).join(', ') : '—'}。`,
        );
        if (item.samples.length) {
            for (const sample of item.samples) {
                const checkpoints = Object.entries(sample.checkpoints || {})
                    .map(([name, snap]) => (snap ? `${name}=${snap.outputMode}${snap.paused ? '/paused' : ''}` : `${name}=?`))
                    .join(' → ');
                lines.push(
                    `  - 第 ${sample.index + 1} 次：掉在 **${sample.lostAt || 'end'}**；${checkpoints}；under-run ${sample.underruns} 条；phase=${sample.endPhase}；reason=${sample.fallbackReason || '—'}。`,
                );
            }
        }
    }
    const newPhases = Array.from(
        new Set(
            summary.flatMap(row => Object.keys(row.observedPhases || {}).filter(phase => phase === 'SEEK_SETTLING' || phase === 'PAUSED')),
        ),
    );
    const phaseSeenSentence = newPhases.length
        ? `窗口内已观测到 M3-21 新阶段 ${newPhases.join(' / ')}（见下一节「M3-21 阶段观测」）。`
        : '窗口内**没有**观测到 `SEEK_SETTLING` / `PAUSED`——若跑的是 M3-21 之后的代码，说明阶段没有如期进入（看 checkpoint 与 phaseTrace）。';
    if (totalLost === 0) {
        lines.push(
            `- 结论：本轮 seek→pause 三场景没有观测到掉共享；\`streamSilence + keepExclusiveOnSeek\` 在暂停/恢复前后都保住了独占。${phaseSeenSentence}`,
            '',
        );
    } else {
        lines.push(
            `- 结论：仍能观测到 seek→pause 偶发掉共享，与 \`docs/plans/hifi-output-regression.md\` 记录的可接受残余一致（under-run 安全网把正常瞬态判成风暴）。${phaseSeenSentence}`,
            '',
        );
    }
    if (m321.some(item => item.evidence.length)) {
        lines.push('日志证据（从掉共享那几次窗口里截的）：', '');
        for (const item of m321) {
            if (!item.evidence.length) continue;
            lines.push(`- ${item.scene}:`);
            for (const entry of item.evidence.slice(0, 6)) lines.push(`  - [第 ${entry.index + 1} 次 ${entry.t >= 0 ? `+${entry.t}ms` : `${entry.t}ms`}] ${entry.src}: ${entry.text}`);
        }
        lines.push('');
    }
    return lines;
}

function phaseObservationLines() {
    const lines = ['## M3-21 阶段观测（SEEK_SETTLING / PAUSED）', ''];
    if (!summary.length) return lines.concat('（没有跑到场景）', '');
    const observedCounts = Object.create(null);
    for (const row of summary) {
        for (const [phase, count] of Object.entries(row.observedPhases || {})) {
            observedCounts[phase] = (observedCounts[phase] || 0) + count;
        }
    }
    const newPhases = Object.keys(observedCounts).filter(phase => phase === 'SEEK_SETTLING' || phase === 'PAUSED');
    if (!newPhases.length) {
        lines.push('- 本轮没有观测到 `SEEK_SETTLING` / `PAUSED`（若跑的是 M3-21 之后的代码，需要确认阶段是否真的进入）。', '');
    } else {
        lines.push(
            `- 本轮观测到新阶段：${newPhases.map(phase => `\`${phase}\`×${observedCounts[phase]}`).join('、')}（按 20 ms 快照采样的阶段跳变计数）。`,
            '',
        );
    }
    lines.push('| 场景 | 每个 checkpoint 的 phase 分布 | 窗口内 phase 序列（Top 5） |');
    lines.push('| --- | --- | --- |');
    for (const row of summary) {
        const cp = Object.entries(row.checkpointPhases || {})
            .map(([name, counts]) => `${name}: ${Object.entries(counts).map(([phase, n]) => `${phase}×${n}`).join(', ')}`)
            .join('；');
        const sequences = Object.entries(row.phaseSequences || {})
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([sequence, n]) => `\`${sequence}\` ×${n}`)
            .join('<br>');
        lines.push(`| ${row.scene} | ${cp || '—'} | ${sequences || '—'} |`);
    }
    lines.push('');
    const pauseScenes = summary.filter(row => /pause/.test(row.scene));
    if (pauseScenes.length) {
        lines.push('暂停/恢复窗口的判定指标（M3-21 的目标是这里 `sharedFallbackLogs` 与 `exclusiveLost` 保持 0）：', '');
        lines.push('| 场景 | underruns | sharedFallbackLogs | exclusiveLost | 结束 phase 分布 |');
        lines.push('| --- | ---: | ---: | ---: | --- |');
        for (const row of pauseScenes) {
            lines.push(
                `| ${row.scene} | ${row.underruns} | ${row.sharedFallbackLogs} | ${row.exclusiveLost} | ${fmtEndModes(row.endPhases)} |`,
            );
        }
        lines.push('');
        lines.push(
            '> `underruns` 是 mpv 日志行计数，包含 settle/pause 期间照常打印的预期瞬态（M3-21 只挂起风暴判定，不隐藏日志）；是否降级看 `sharedFallbackLogs` 与 `exclusiveLost`。',
            '',
        );
    }
    return lines;
}

function phaseTraceSectionLines() {
    const lines = ['## 阶段序列证据（phaseTrace 采样示例）', ''];
    const samples = [];
    for (const scene of SCENE_ORDER) {
        const rows = (sceneRows[scene] || []).filter(row => row.status !== 'error' && row.phaseTrace);
        const withNewPhase = rows.find(row => (row.phaseTrace.transitions || []).some(item => item.phase === 'SEEK_SETTLING' || item.phase === 'PAUSED'));
        if (withNewPhase) samples.push(withNewPhase);
    }
    if (!samples.length) {
        lines.push('（本轮没有窗口观测到 `SEEK_SETTLING` / `PAUSED` 跳变）');
        lines.push('');
        return lines;
    }
    for (const row of samples) {
        const scene = SCENE_ORDER.find(name => (sceneRows[name] || []).includes(row)) || '?';
        lines.push(
            `- **${scene}** 第 ${row.index + 1} 次：` +
                (row.phaseTrace.transitions || [])
                    .map(item => `+${item.t}ms ${item.phase}${item.paused ? '(paused)' : ''}/${item.outputMode}`)
                    .join(' → '),
        );
    }
    lines.push('');
    return lines;
}

function metricDefinitionLines() {
    return [
        '## 指标口径（都用实际 mpv / 会话日志行定义，不是猜的）',
        '',
        '| 指标 | 定义 | 实际证据行（本机 Realtek） |',
        '| --- | --- | --- |',
        '| `audioClientInit` | mpv 一次成功的 `IAudioClient::Initialize` = 一次输出打开。计 `ao/wasapi` 前缀里 `Buffer frame count:` 开头的行 | `ao/wasapi: Buffer frame count: 444 (10068 us)` |',
        '| `bufferAlignmentRetry` | `AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED` 出现次数（**无害重试**，不等于设备重开，旧报告里叫 deviceReinit 是误称） | `ao/wasapi: Error initializing device: AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED (0x88890019)` + `This appears to require a weird Windows 7 hack. Retrying.` |',
        '| `aoRecreate` | 我们主动发起的 `ao-reload` 命令数 + 会话 `[HiFi]` 重建日志数（`/rebuild|reopening the output/i`） | `[HiFi] the exclusive output keeps falling behind...` / `ao-reload` 命令 |',
        '| `aoInstances` | mpv 真正新建 AO 对象的次数（`AO: [wasapi] ...` 行），跨格式切歌的证据；与 `aoRecreate` 分开看 | `cplayer: AO: [wasapi] 44100Hz stereo 2ch s16` |',
        '| `outputParamsLost` | `audio-out-params` 属性由非空变空/丢失的次数（对属性监听采样） | `audio-out-params` 属性事件 |',
        '| `exclusiveLost` | 每次迭代**结束时** `outputMode !== "exclusive"` 的次数（快照采样） | `getSnapshot().outputMode` |',
        '| `underruns` | mpv 日志里 under-run 相关行数（辅助解释，不单独判故障） | `ao/wasapi: Under-run` 类行 |',
        '| `audibleGlitch` | **程序测不了，恒为 `null`，需人工听感** | — |',
        '',
        '另记 `audioClientInitAttempts`（`Trying buffer duration` 行数）用于区分「重试了几次」与「成功初始化几次」。',
        '',
    ];
}

function criteriaLines() {
    const lines = [];
    if (ARGS.tag) {
        lines.push(
            `## 判据（M3-21 前后对比复跑 · tag=${ARGS.tag}）`,
            '',
            '1. 只复跑与 pause/seek 相关的四组：`seek-then-pause` 30、`pause-then-seek` 30、`seek-then-pause-then-resume` 30、`random-seek` 100（对照：证明 seek 主路径没被 M3-21 改坏）。',
            '2. 新代码应出现 `SEEK_SETTLING` / `PAUSED` 阶段；这两段里的 under-run 只计数、不触发风暴降级（`sharedFallbackLogs=0`、`exclusiveLost=0`）。',
            '3. `aoRecreate` 必须为 0；`outputParamsLost` 不能被新阶段引入噪声（应仍为 0）。',
            '4. `audibleGlitch` 程序测不了（`null`），需人工听感。',
            '',
        );
    } else {
        lines.push(
            '## 判据（来自 docs/plans/hifi-output-regression.md 的 M3-16）',
            '',
            '1. 七场景次数不缩：100 / 50 / 30 / 30 / 30 / 30 / 30。',
            '2. `aoRecreate` 与 `exclusiveLost` 为 0 的格子应占绝大多数；**任何非 0 必须带阶段与日志解释**。',
            '3. `bufferAlignmentRetry` 允许每次新开输出 1 条（Realtek 特性，无害重试），不判故障。',
            '4. 跨格式往返：允许 mpv 每次换格式重建 1 次 AudioClient（`audioClientInit`/`aoInstances` +1），但程序侧主动 `aoRecreate` 必须 0。',
            '5. gapless 同格式切换不应重建 AO（`audioClientInit` 应为 0）。',
            '6. `audibleGlitch` 程序测不了（`null`），需人工听感确认无刺啦/顿挫/从头放。',
            '',
        );
    }
    lines.push('已接受残余：**「刚拖完立刻暂停」偶发掉到共享**（under-run 安全网把正常瞬态判成风暴，M3-21 目标就是把它摘出去），不刺啦、下一首回独占。本轮若出现需按此口径解释。', '');
    return lines;
}

function provenanceLines() {
    const assets = [
        ['tone.wav', TONE_PATH, '44.1k/s16 立体声 30 s（可循环）'],
        ['gapless-a.wav', GA_PATH, '44.1k/s16 立体声 7 s'],
        ['gapless-b.wav', GB_PATH, '44.1k/s16 立体声 7 s'],
        ['format-44100-8s.wav', FORMAT_44_PATH, '本探针自建：44.1k/s16 立体声 8 s 正弦'],
        ['format-96000-8s.wav', FORMAT_96_PATH, '本探针自建：96k/s16 立体声 8 s 正弦'],
    ].map(([name, file, desc]) => {
        const st = safeStat(file);
        return `| ${name} | ${desc} | ${st.exists ? `${(st.size / 1024 / 1024).toFixed(2)} MiB` : '缺失'} |`;
    });
    const usedScenes = new Set(summary.map(row => row.scene));
    const usedAssets = [];
    if (TONE_SCENES.some(scene => usedScenes.has(scene))) usedAssets.push('`tone.wav`');
    if (usedScenes.has('gapless-then-seek')) usedAssets.push('`gapless-a.wav` / `gapless-b.wav`');
    if (usedScenes.has('cross-format-then-seek')) usedAssets.push('`format-44100-8s.wav` / `format-96000-8s.wav`');
    return [
        '## 素材来源',
        '',
        '| 素材 | 说明 | 大小 |',
        '| --- | --- | ---: |',
        ...assets,
        '',
        `> 本轮实际使用：${usedAssets.length ? usedAssets.join('、') : '无'}；其余素材列出仅供复跑参考。`,
        '',
        '> 矩阵开跑时第二项任务的 `hifi-material.mjs`（M3-17）还没生成，所以 **44.1k / 96k 跨格式素材由本探针自建**（同段 1 kHz 正弦、8 s、s16 立体声，20 ms 淡入淡出防爆音）。矩阵跑完后该文件随 M3-19 提交（HEAD `b83a2a694`）出现，它生成的是 24-bit FLAC（`cross-44100-24` / `cross-96000-24`）。若要改用官方素材复跑：`FOLIA_MATRIX_FORMAT_44=<FLAC 路径> FOLIA_MATRIX_FORMAT_96=<FLAC 路径> node dev/perf/app/hifi-output-matrix.mjs --only=cross-format-then-seek`。',
        '',
    ];
}

function environmentLines(meta) {
    const git = meta.git || {};
    const command = `node dev/perf/app/hifi-output-matrix.mjs${ARGS.only ? ` --only=${ARGS.only.join(',')}` : ''}${ARGS.tag ? ` --tag=${ARGS.tag}` : ''}`;
    return [
        '## 环境与可复现命令',
        '',
        `- 时间：${meta.startedAt} → ${meta.finishedAt}（${meta.durationSec}s）`,
        `- 复跑标签：${ARGS.tag ? `\`${ARGS.tag}\`（产物为 matrix-${ARGS.tag}-*，不覆盖全量矩阵的报告/json/done）` : '无（全量矩阵）'}`,
        `- worktree：\`${ROOT}\``,
        `- git：${git.branch || '?'} @ ${git.head || '?'}`,
        `- Node：${meta.host.node}（${meta.host.platform}）`,
        `- mpv：${meta.mpv.path}（${meta.mpv.version || 'version 读取失败'}）`,
        `- 会话：\`createMpvSession\` 平台 win32、独占、muted、softwareVolume=false、dsdMode=pcm、keepExclusiveOnSeek=true、streamSilence=true`,
        `- 设备（来自 mpv 日志）：${meta.device ? `${meta.device.name} ${meta.device.id}` : '未匹配到 Selecting device 行'}`,
        '',
        '```',
        command,
        '```',
        '',
        '本探针只驱动主进程 mpv 会话，不开应用窗口、不跑 e2e/build。报告与 JSON 都落在 `.runtime/hifi-probe/verify/`，不提交。',
        '',
    ];
}

function limitationsLines() {
    const observed = summary.flatMap(row => Object.keys(row.observedPhases || {}));
    const sawM321Phases = observed.includes('SEEK_SETTLING') || observed.includes('PAUSED');
    return [
        '## 局限',
        '',
        '- `audibleGlitch` **无法程序测量**（恒为 `null`）：本报告只能证明「设备没被拆、没掉共享、参数没丢」，刺啦/顿挫/从头放仍需人工听感复核。',
        '- 单会话贯穿全场（与生产一致），设备为板载 Realtek；换 USB DAC / 不同缓冲能力可能改变 `bufferAlignmentRetry` 的分布。',
        '- `exclusiveLost` 是「迭代结束那一刻」的快照；瞬时跌落随后恢复的（例如已在 M3-21 记录的偶发）只有该迭代恰好在掉落窗口结束时才会被计入。',
        sawM321Phases
            ? '- M3-21 阶段观测：本轮已采集到 `SEEK_SETTLING` / `PAUSED`（20 ms 快照采样的 phaseTrace），可据此判断 under-run 是在哪个阶段发生、有没有被摘出风暴判定。'
            : '- M3-21 阶段观测：本轮没有采集到 `SEEK_SETTLING` / `PAUSED`——若跑的是 M3-21 之后的代码，需要确认阶段是否真的进入（旧代码下暂停期间的 under-run 仍按 NORMAL_PLAYBACK 计数）。',
        '',
    ];
}

function buildReport(meta) {
    const title = ARGS.tag
        ? `# HiFi 输出连续性回归矩阵 · ${ARGS.tag} 复跑（M3-21 前后对比）`
        : '# M3-16 · HiFi 输出连续性回归矩阵';
    const lines = [
        title,
        '',
        `**结论：${meta.verdict}**`,
        '',
        `生成时间：${meta.finishedAt}（耗时 ${meta.durationSec}s）；场景数 ${summary.length}；迭代 ${meta.totalIterations} 次；场景：${summary.map(row => row.scene).join(', ') || '—'}。`,
        '',
        ...criteriaLines(),
        '## 场景 × 指标',
        '',
        ...sceneTableLines(),
        '',
        '> `audioClientInit` / `bufferAlignmentRetry` 的非零在跨格式场景里是**预期**的（mpv 每次换格式必须新开 AudioClient）；`aoRecreate` / `exclusiveLost` 才是程序侧故障指标。',
        '',
        '## 场景 × 细节',
        '',
        ...detailTableLines(),
        '',
        '## 异常格子与日志证据',
        '',
        ...anomalySectionLines(),
        '## M3-21 观察：seek→pause 是否会掉共享、掉在哪个阶段',
        '',
        ...m321Lines(meta.m321),
        ...phaseObservationLines(),
        ...phaseTraceSectionLines(),
        ...metricDefinitionLines(),
        ...provenanceLines(),
        ...environmentLines(meta),
        ...limitationsLines(),
        '## 复跑',
        '',
        '- 完整矩阵：`node dev/perf/app/hifi-output-matrix.mjs`（需要独占声卡；脚本自己拿 `.runtime/hifi-probe/verify/audio.lock`）。',
        '- 冒烟：`node dev/perf/app/hifi-output-matrix.mjs --quick --no-lock`。',
        '- 单场景：`node dev/perf/app/hifi-output-matrix.mjs --only=rapid-seek`。',
        '- 对比复跑（不覆盖全量产物）：`node dev/perf/app/hifi-output-matrix.mjs --only=random-seek,seek-then-pause,pause-then-seek,seek-then-pause-then-resume --tag=m321`。',
        '',
    ];
    return lines.join('\n');
}

function gitInfo() {
    try {
        const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
        const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
        return { head, branch };
    } catch {
        return { head: null, branch: null };
    }
}

function mpvVersion() {
    try {
        const out = execFileSync(MPV_PATH, ['--version'], { encoding: 'utf8', timeout: 10000 });
        return String(out).split('\n')[0].trim() || null;
    } catch {
        return null;
    }
}

function findDevice() {
    for (const line of state.mpvLogs) {
        // 设备名里自己带括号（Speaker (Realtek(R) Audio)），所以从第一个 '(' 一直取到行尾的最后一个 ')'。
        const matched = /Selecting device '([^']*)' \((.*)\)/.exec(line.text);
        if (matched) return { id: matched[1], name: matched[2] };
    }
    return null;
}

function computeVerdict() {
    if (fatal) return `运行失败：${String((fatal && fatal.message) || fatal)}`;
    if (!summary.length) return '没有跑任何场景';
    const clean = summary.filter(row => row.exclusiveLost === 0 && row.aoRecreate === 0 && row.errors === 0 && row.sessionErrors === 0);
    const badCells = [];
    for (const row of summary) {
        if (row.exclusiveLost > 0) badCells.push(`${row.scene}.exclusiveLost=${row.exclusiveLost}`);
        if (row.aoRecreate > 0) badCells.push(`${row.scene}.aoRecreate=${row.aoRecreate}`);
        if (row.errors > 0) badCells.push(`${row.scene}.errors=${row.errors}`);
        if (row.sessionErrors > 0) badCells.push(`${row.scene}.sessionErrors=${row.sessionErrors}`);
    }
    const sentence = badCells.length
        ? `${clean.length}/${summary.length} 场景全绿；异常格子：${badCells.join('，')}`
        : `${clean.length}/${summary.length} 场景全绿（exclusiveLost 与 aoRecreate 全部为 0）`;
    return `${sentence}；audibleGlitch 需人工听感（null）`;
}

function writeOutputs() {
    fs.mkdirSync(VERIFY_DIR, { recursive: true });
    const finishedAt = Date.now();
    const totalIterations = Object.values(sceneRows).reduce((total, rows) => total + rows.length, 0);
    const m321 = buildM321();
    const verdict = computeVerdict();
    const meta = {
        task: ARGS.tag
            ? `HiFi 输出连续性回归矩阵 · ${ARGS.tag} 复跑（M3-21 前后对比）`
            : 'M3-16 · HiFi 输出连续性回归矩阵',
        startedAt: startedAtIso,
        finishedAt: isoLocal(finishedAt),
        durationSec: round((finishedAt - startedAtWall) / 1000, 1),
        host: { platform: process.platform, arch: process.arch, node: process.version, root: ROOT },
        git: gitInfo(),
        mpv: { path: MPV_PATH, version: mpvVersion() },
        device: findDevice(),
        config: CONFIG,
        sceneCounts: Object.fromEntries(
            SCENE_ORDER.filter(name => sceneRows[name]).map(name => [name, (sceneRows[name] || []).length]),
        ),
        quick: ARGS.quick,
        tag: ARGS.tag,
        totalIterations,
        warmup,
        verdict,
        m321,
        sessionErrors: state.errors.slice(0, 20),
        rawLogSizes: { mpv: state.mpvLogs.length, infos: state.infos.length, warns: state.warns.length, commands: state.commands.length, paramLosses: state.paramLosses.length },
    };
    writeProgress();
    const jsonPath = path.join(VERIFY_DIR, `matrix${runFileSuffix()}-${stampForFile(finishedAt)}.json`);
    const reportPath = path.join(VERIFY_DIR, `matrix${runFileSuffix()}-report.md`);
    const payload = {
        meta,
        summary,
        details: SCENE_ORDER.filter(name => sceneRows[name]).map(name => ({ scene: name, rows: sceneRows[name] })),
    };
    fs.writeFileSync(jsonPath, JSON.stringify(payload, null, 2), 'utf8');
    fs.writeFileSync(reportPath, buildReport(meta), 'utf8');
    // M3-21 复跑时把观测到的新阶段也写进标记，方便其他 agent 一眼看到
    const observedNewPhases = Array.from(
        new Set(
            summary.flatMap(row => Object.keys(row.observedPhases || {}).filter(phase => phase === 'SEEK_SETTLING' || phase === 'PAUSED')),
        ),
    );
    const phaseNote = ARGS.tag && observedNewPhases.length ? `；观测到阶段 ${observedNewPhases.join('/')}` : '';
    const doneLine = fatal
        ? `${ARGS.tag ? `matrix-${ARGS.tag}` : 'M3-16 matrix'} FAILED ${isoLocal(finishedAt)} | ${verdict}`
        : `${ARGS.tag ? `matrix-${ARGS.tag}` : 'M3-16 matrix'} 完成 ${isoLocal(finishedAt)}（用时 ${meta.durationSec}s，${meta.totalIterations} 次迭代）| ${verdict}${phaseNote}`;
    fs.writeFileSync(donePath(), `${doneLine}\n`, 'utf8');
    // 误暂停时代的占位文件：别再让后来者以为现在还是 paused（只有全量矩阵的产物才清）
    if (!ARGS.tag) {
        try {
            const pausedPath = path.join(VERIFY_DIR, 'matrix-paused.md');
            if (fs.existsSync(pausedPath)) fs.unlinkSync(pausedPath);
        } catch {
            // 删不掉也不影响
        }
    }
    log(`JSON: ${jsonPath}`);
    log(`报告: ${reportPath}`);
    log(`标记: ${donePath()}`);
    log(`结论: ${verdict}`);
}

// ── 主流程 ───────────────────────────────────────────────────────────────────
async function runScene(name, count) {
    progressLines.push(`[${new Date().toISOString()}] ${name}: start 0/${count}`);
    writeProgress();
    let setupError = null;
    try {
        await setupForScene(name);
    } catch (error) {
        setupError = String((error && error.message) || error);
        log(`${name}: 场景准备失败（继续跑迭代）：${setupError}`);
    }
    const rows = [];
    const progressEvery = Math.max(1, Math.ceil(count / 10));
    for (let index = 0; index < count; index += 1) {
        let row;
        const phaseTrace = beginPhaseTrace(); // M3-21：记录这一轮窗口内的阶段序列
        try {
            row = await runOne(name, index);
        } catch (error) {
            row = { status: 'error', error: String((error && error.stack) || error) };
        } finally {
            row.phaseTrace = endPhaseTrace(phaseTrace);
        }
        row.index = index;
        if (row.status !== 'error') row.lostAt = lostStage(row);
        rows.push(row);
        if ((index + 1) % progressEvery === 0 || index + 1 === count) {
            const lostSoFar = rows.filter(item => item.end && item.end.outputMode !== 'exclusive').length;
            progressLines.push(`[${new Date().toISOString()}] ${name}: ${index + 1}/${count}，累计掉共享 ${lostSoFar}`);
            writeProgress();
            log(`${name}: ${index + 1}/${count}（掉共享 ${lostSoFar}）`);
        }
    }
    sceneRows[name] = rows;
    const agg = aggregate(name, rows);
    agg.setupError = setupError;
    summary.push(agg);
    progressLines.push(
        `[${new Date().toISOString()}] ${name}: done ${rows.length} 次，exclusiveLost=${agg.exclusiveLost}，aoRecreate=${agg.aoRecreate}，audioClientInit=${agg.audioClientInit}，耗时 ${agg.durationSec}s`,
    );
    writeProgress();
    log(
        `${name}: done，exclusiveLost=${agg.exclusiveLost}，aoRecreate=${agg.aoRecreate}，audioClientInit=${agg.audioClientInit}，bufferAlignmentRetry=${agg.bufferAlignmentRetry}，outputParamsLost=${agg.outputParamsLost}，耗时 ${agg.durationSec}s`,
    );
    return agg;
}

async function runAll() {
    ensureAssets();
    await prepareSession();
    // warmup：先确认独占 + 44.1k/s16 流已建立，再开始计分
    await loadTrack('warmup-tone', TONE_PATH, { loop: true, startSec: 3 });
    await sleep(1500);
    warmup = { snapshot: snapshotView(), metricsSinceStart: harvest({ at: startedAtWall, mpv: 0, info: 0, warn: 0, cmd: 0, loss: 0, err: 0 }) };
    log(`warmup：outputMode=${warmup.snapshot.outputMode}，params=${JSON.stringify(warmup.snapshot.audioOutParams)}，phase=${warmup.snapshot.phase}`);
    progressLines.push(
        `[${new Date().toISOString()}] warmup done：outputMode=${warmup.snapshot.outputMode}，params=${JSON.stringify(warmup.snapshot.audioOutParams)}，audioClientInit=${warmup.metricsSinceStart.audioClientInit}，bufferAlignmentRetry=${warmup.metricsSinceStart.bufferAlignmentRetry}`,
    );
    writeProgress();

    const wanted = ARGS.only && ARGS.only.length ? ARGS.only : SCENE_ORDER;
    for (const name of wanted) {
        if (!SCENE_ORDER.includes(name)) throw new Error(`未知场景：${name}`);
        const fullCount = SCENE_COUNTS[name];
        const count = ARGS.quick ? Math.max(2, Math.round(fullCount / 20)) : fullCount;
        log(`=== ${name}（${count} 次${ARGS.quick ? '，quick 模式' : ''}）===`);
        await runScene(name, count);
    }
}

async function main() {
    fs.mkdirSync(VERIFY_DIR, { recursive: true });
    progressLines.push(`[${new Date().toISOString()}] init：root=${ROOT}，node=${process.version}`);
    writeProgress();
    let lockHeld = false;
    try {
        ensureAssets();
        if (!ARGS.noLock) {
            lockHeld = await acquireLock();
            if (!lockHeld) throw new Error('等待 audio.lock 超过 40 分钟，放弃');
        }
        await runAll();
    } catch (error) {
        fatal = error;
        console.error('[matrix] 致命错误:', (error && error.stack) || error);
    } finally {
        try {
            await shutdown();
        } catch (error) {
            log('shutdown 失败:', String((error && error.message) || error));
        }
        if (lockHeld) releaseLock();
    }
    try {
        writeOutputs();
    } catch (error) {
        console.error('[matrix] 写产物失败:', (error && error.stack) || error);
        fatal = fatal || error;
    }
    if (lockHeld) log('audio.lock 已释放');
    process.exit(fatal ? 1 : 0);
}

main().catch(error => {
    console.error('[matrix] main 未捕获错误:', (error && error.stack) || error);
    process.exit(1);
});
