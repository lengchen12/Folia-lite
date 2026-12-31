const fs = require('fs');
const path = require('path');

// 人工听感验收用的只读探针：只在 FOLIA_HIFI_EQ_PROBE 非空时安装。
// 不改变会话行为，不写设置，不接触网络；把会话方法调用与 100 ms 状态快照写成 JSONL，
// 供 dev/perf/app/hifi-equalizer-listen-report.mjs 汇总。平常运行没有这个文件参与。
//
//   FOLIA_HIFI_EQ_PROBE=1              写到 <userData>/hifi-eq-probe-<stamp>.jsonl
//   FOLIA_HIFI_EQ_PROBE=<绝对路径>      写到指定文件

const isoLocal = date => {
    const d = new Date(date);
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

const numberOrNull = value => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null);

const snapshotLine = snapshot => ({
    type: 'sample',
    at: Date.now(),
    status: snapshot?.status ?? null,
    positionSec: numberOrNull(snapshot?.positionSec),
    paused: snapshot?.paused === true,
    outputMode: snapshot?.outputMode ?? null,
    phase: snapshot?.phase ?? null,
    currentAo: snapshot?.currentAo ?? null,
    audioDevice: snapshot?.audioDevice ?? null,
    fallbackReason: snapshot?.fallbackReason ?? null,
    fallbackScope: snapshot?.fallbackScope ?? null,
    spdif: snapshot?.spdif ?? null,
    trackKey: snapshot?.trackKey ?? null,
    trackGeneration: snapshot?.trackGeneration ?? null,
    audioOutParams: snapshot?.audioOutParams
        ? {
            samplerate: snapshot.audioOutParams.samplerate ?? null,
            format: snapshot.audioOutParams.format ?? null,
            channels: snapshot.audioOutParams.channels ?? null,
        }
        : null,
    errorCode: snapshot?.errorCode ?? null,
    circuitOpen: snapshot?.circuitOpen === true,
    outputParamsLost: snapshot?.outputParamsLost ?? null,
    ignoredUnderrunBursts: snapshot?.ignoredUnderrunBursts ?? null,
    longestIgnoredUnderrunMs: snapshot?.longestIgnoredUnderrunMs ?? null,
    exclusiveRebuilds: snapshot?.exclusiveRebuilds ?? null,
    exclusiveRebuildFailures: snapshot?.exclusiveRebuildFailures ?? null,
});

const methodLine = (name, args) => {
    if (name === 'configure') {
        const config = args[0] && typeof args[0] === 'object' ? args[0] : {};
        return {
            type: 'call',
            at: Date.now(),
            name,
            equalizer: config.equalizer ?? null,
            effects: config.effects ?? null,
            channels: numberOrNull(config.channels),
            exclusive: config.exclusive === true,
            dsdMode: config.dsdMode ?? null,
            softwareVolume: config.softwareVolume === true,
            volume: numberOrNull(config.volume),
            muted: config.muted === true,
            audioDevice: config.audioDevice ?? null,
        };
    }
    if (name === 'load') {
        const entry = args[0] && typeof args[0] === 'object' ? args[0] : {};
        return { type: 'call', at: Date.now(), name, trackKey: entry.trackKey ?? null, songKey: entry.songKey ?? null, channels: numberOrNull(entry.channels), paused: entry.paused === true, loopFile: entry.loopFile === true, startSec: numberOrNull(entry.startSec) };
    }
    if (name === 'seek') return { type: 'call', at: Date.now(), name, positionSec: numberOrNull(args[0]) };
    if (name === 'pause' || name === 'play') return { type: 'call', at: Date.now(), name, paused: args[0] === true };
    if (name === 'stop' || name === 'reopenOutput') return { type: 'call', at: Date.now(), name };
    if (name === 'setLoopFile') return { type: 'call', at: Date.now(), name, loopFile: args[0] === true };
    return null;
};

const resolveProbeFile = (envValue, defaultDir, now) => {
    if (typeof envValue !== 'string' || envValue.trim() === '') return null;
    const value = envValue.trim();
    if (value === '1') return path.join(defaultDir, `hifi-eq-probe-${isoLocal(now)}.jsonl`);
    return path.resolve(value);
};

/**
 * 安装只读探针。envValue 为空时直接返回 null（应用完全不知道它存在）。
 * 返回 { filePath, stop }；调用方在退出时 stop()。
 */
const installEqualizerListenProbe = (session, {
    envValue = process.env.FOLIA_HIFI_EQ_PROBE,
    defaultDir,
    sampleIntervalMs = 100,
    now = Date.now,
    timeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
} = {}) => {
    if (!session || typeof session.getSnapshot !== 'function' || typeof session.configure !== 'function') return null;
    const filePath = resolveProbeFile(envValue, defaultDir, now());
    if (!filePath) return null;

    let directoryReady = false;
    let timer = null;
    let stopped = false;
    let failed = false;
    const write = record => {
        if (stopped || failed) return;
        try {
            if (!directoryReady) {
                fs.mkdirSync(path.dirname(filePath), { recursive: true });
                directoryReady = true;
            }
            fs.appendFileSync(filePath, `${JSON.stringify(record)}\n`, 'utf8');
        } catch {
            failed = true;
        }
    };

    write({
        type: 'start',
        at: now(),
        pid: process.pid,
        platform: process.platform,
        filePath,
        sampleIntervalMs,
        note: 'read-only HiFi equalizer listening probe; no session behavior is changed',
    });

    const names = ['configure', 'load', 'play', 'pause', 'seek', 'prepareSeek', 'stop', 'reopenOutput', 'setLoopFile', 'preloadNext', 'clearNext'];
    for (const name of names) {
        const original = session[name];
        if (typeof original !== 'function') continue;
        session[name] = function wrappedSessionMethod(...args) {
            try {
                const line = methodLine(name, args);
                if (line) write(line);
            } catch {
                // 探针永远不改变会话行为
            }
            return original.apply(session, args);
        };
    }

    const sample = () => {
        if (stopped) return;
        try {
            const snapshot = session.getSnapshot();
            const active = snapshot && snapshot.status !== 'idle';
            if (active) {
                write(snapshotLine(snapshot));
            }
        } catch {
            // 忽略单次采样失败
        }
        if (!stopped) timer = timeoutFn(sample, sampleIntervalMs);
    };
    timer = timeoutFn(sample, sampleIntervalMs);

    write({ type: 'ready', at: now(), filePath });
    return {
        filePath,
        stop: () => {
            if (stopped) return;
            if (timer) clearTimeoutFn(timer);
            timer = null;
            try {
                write({ type: 'stop', at: now(), failed });
            } catch {
                // 退出阶段不抛
            }
            stopped = true;
        },
    };
};

module.exports = { installEqualizerListenProbe, resolveProbeFile, snapshotLine };
