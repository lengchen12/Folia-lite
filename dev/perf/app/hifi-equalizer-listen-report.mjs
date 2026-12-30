// 读 FOLIA_HIFI_EQ_PROBE 产出的 JSONL，汇总一次人工听感验收里自动能看见的异常。
// 用法：node dev/perf/app/hifi-equalizer-listen-report.mjs <listen.jsonl>
// 没有参数时取 .runtime/hifi-probe/verify/ 下最新的 listen-*.jsonl。
// 只读日志，不启动应用，不碰声卡。

import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', '..', '..');
const verifyDir = path.join(root, '.runtime', 'hifi-probe', 'verify');

const latestLog = () => {
    if (!fs.existsSync(verifyDir)) return null;
    const files = fs.readdirSync(verifyDir)
        .filter(name => /^listen-.*\.jsonl$/i.test(name))
        .map(name => ({ name, mtime: fs.statSync(path.join(verifyDir, name)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
    return files.length ? path.join(verifyDir, files[0].name) : null;
};

const input = process.argv[2] ? path.resolve(process.cwd(), process.argv[2]) : latestLog();
if (!input || !fs.existsSync(input)) {
    console.error('找不到监听探针日志。用法：node dev/perf/app/hifi-equalizer-listen-report.mjs <listen.jsonl>');
    process.exit(2);
}

const records = [];
let brokenLines = 0;
for (const line of fs.readFileSync(input, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
        records.push(JSON.parse(line));
    } catch {
        brokenLines += 1;
    }
}

const samples = records.filter(r => r.type === 'sample').sort((a, b) => a.at - b.at);
const calls = records.filter(r => r.type === 'call').sort((a, b) => a.at - b.at);
const timeOf = record => new Date(record.at).toLocaleTimeString('zh-CN', { hour12: false });
const round = (value, digits = 3) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : null);
const percentile = (values, p) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))];
};

const firstAt = samples[0]?.at ?? records[0]?.at ?? 0;
const lastAt = samples.at(-1)?.at ?? records.at(-1)?.at ?? firstAt;

const nonExclusive = [];
const aoChanges = [];
const paramLosses = [];
const paramChanges = [];
const errors = [];
const sampleGaps = [];
let newUnderrunBursts = 0;
let maxLongestIgnored = 0;
let previousUnderruns = null;
let previous = null;
for (const sample of samples) {
    if (sample.status !== 'idle' && sample.outputMode && sample.outputMode !== 'exclusive' && !['idle', 'loading'].includes(sample.status)) {
        nonExclusive.push({ at: sample.at, outputMode: sample.outputMode, fallbackReason: sample.fallbackReason, status: sample.status });
    }
    if (sample.errorCode || sample.circuitOpen) errors.push({ at: sample.at, errorCode: sample.errorCode ?? null, circuitOpen: sample.circuitOpen === true });
    if (typeof sample.longestIgnoredUnderrunMs === 'number' && sample.longestIgnoredUnderrunMs > maxLongestIgnored) {
        maxLongestIgnored = sample.longestIgnoredUnderrunMs;
    }
    if (typeof sample.ignoredUnderrunBursts === 'number') {
        if (previousUnderruns !== null && sample.ignoredUnderrunBursts > previousUnderruns) {
            newUnderrunBursts += sample.ignoredUnderrunBursts - previousUnderruns;
        }
        previousUnderruns = sample.ignoredUnderrunBursts;
    }
    if (previous) {
        const dt = (sample.at - previous.at) / 1000;
        if (dt > 1) sampleGaps.push({ at: sample.at, seconds: round(dt, 2) });
        if (previous.currentAo && sample.currentAo && previous.currentAo !== sample.currentAo) {
            aoChanges.push({ at: sample.at, from: previous.currentAo, to: sample.currentAo });
        }
        if (previous.audioOutParams && !sample.audioOutParams) {
            paramLosses.push({ at: sample.at, before: previous.audioOutParams });
        }
        if (previous.audioOutParams && sample.audioOutParams) {
            const a = JSON.stringify(previous.audioOutParams);
            const b = JSON.stringify(sample.audioOutParams);
            if (a !== b) paramChanges.push({ at: sample.at, from: previous.audioOutParams, to: sample.audioOutParams });
        }
    }
    previous = sample;
}

const userActionNear = (at, windowMs = 500) => calls.some(call => ['load', 'play', 'pause', 'seek', 'prepareSeek', 'stop'].includes(call.name) && Math.abs(call.at - at) <= windowMs);
const rates = [];
const backwards = [];
const stalls = [];
const jumps = [];
for (let index = 1; index < samples.length; index += 1) {
    const before = samples[index - 1];
    const after = samples[index];
    if (before.trackKey !== after.trackKey || before.paused || after.paused) continue;
    if (before.status !== 'playing' || after.status !== 'playing' || after.phase !== 'NORMAL_PLAYBACK') continue;
    if (typeof before.positionSec !== 'number' || typeof after.positionSec !== 'number') continue;
    const dt = (after.at - before.at) / 1000;
    if (dt < 0.05 || dt > 0.5 || userActionNear(after.at)) continue;
    const delta = after.positionSec - before.positionSec;
    const rate = delta / dt;
    rates.push(rate);
    if (delta < -0.25) backwards.push({ at: after.at, delta: round(delta) });
    else if (Math.abs(delta) < 0.02) stalls.push({ at: after.at, positionSec: round(after.positionSec), dt: round(dt) });
    else if (Math.abs(delta - dt) > 0.6) jumps.push({ at: after.at, delta: round(delta), dt: round(dt) });
}

const configureCalls = calls.filter(call => call.name === 'configure');
const eqStates = configureCalls.map(call => {
    const gains = Array.isArray(call.equalizer?.gains) ? call.equalizer.gains : null;
    const nonzero = gains ? gains.some(gain => Math.abs(gain) > 0.05) : false;
    return {
        at: call.at,
        enabled: call.equalizer?.enabled === true,
        nonzero,
        active: call.equalizer?.enabled === true && nonzero,
        gains: gains ? gains.map(gain => Number(Number(gain).toFixed(2))) : null,
        exclusive: call.exclusive,
        dsdMode: call.dsdMode,
        audioDevice: call.audioDevice,
    };
});
let eqChanges = 0;
let eqChangesBetweenActive = 0;
for (let index = 1; index < eqStates.length; index += 1) {
    const before = eqStates[index - 1];
    const after = eqStates[index];
    if (JSON.stringify([before.enabled, before.gains]) !== JSON.stringify([after.enabled, after.gains])) {
        eqChanges += 1;
        if (before.active && after.active) eqChangesBetweenActive += 1;
    }
}
const switches = { load: 0, seek: 0, pause: 0, play: 0, stop: 0 };
for (const call of calls) if (call.name in switches) switches[call.name] += 1;

const failures = [];
if (!samples.length) failures.push('没有活动采样');
if (brokenLines) failures.push(`日志损坏行 ${brokenLines} 行`);
if (nonExclusive.length) failures.push(`非独占采样 ${nonExclusive.length} 个`);
if (aoChanges.length) failures.push(`currentAo 变化 ${aoChanges.length} 次`);
if (paramLosses.length) failures.push(`输出参数丢失 ${paramLosses.length} 次`);
if (paramChanges.length) failures.push(`输出参数变化 ${paramChanges.length} 次`);
if (newUnderrunBursts) failures.push(`新增 under-run burst ${newUnderrunBursts} 次`);
if (errors.length) failures.push(`错误采样 ${errors.length} 个`);
if (stalls.length) failures.push(`播放位置停顿 ${stalls.length} 次`);
if (backwards.length) failures.push(`播放位置倒退 ${backwards.length} 次`);
if (jumps.length) failures.push(`播放位置跳变 ${jumps.length} 次`);

const summary = {
    file: input,
    generatedAt: new Date().toISOString(),
    failed: failures.length > 0,
    failures,
    durationSec: round((lastAt - firstAt) / 1000, 1),
    brokenLines,
    samples: samples.length,
    calls: calls.length,
    configureCalls: configureCalls.length,
    equalizer: {
        changes: eqChanges,
        changesBetweenActive: eqChangesBetweenActive,
        activeSamples: eqStates.filter(state => state.active).length,
        final: eqStates.at(-1) ?? null,
    },
    actions: switches,
    outputMode: {
        values: [...new Set(samples.map(sample => sample.outputMode).filter(Boolean))],
        final: samples.at(-1)?.outputMode ?? null,
        nonExclusiveSamples: nonExclusive.length,
        firstNonExclusive: nonExclusive[0] ?? null,
    },
    audioOut: {
        aoChanges: aoChanges.length,
        firstAoChange: aoChanges[0] ?? null,
        paramLosses: paramLosses.length,
        paramChanges: paramChanges.length,
        firstParamLoss: paramLosses[0] ?? null,
        firstParamChange: paramChanges[0] ?? null,
    },
    underruns: { newBursts: newUnderrunBursts, maxLongestIgnoredMs: maxLongestIgnored },
    errors: { count: errors.length, first: errors[0] ?? null },
    position: {
        sampleCount: rates.length,
        rateMean: round(rates.length ? rates.reduce((sum, value) => sum + value, 0) / rates.length : null, 4),
        rateP5: round(percentile(rates, 0.05), 4),
        rateMin: round(Math.min(...rates), 4),
        rateMax: round(Math.max(...rates), 4),
        backwards: backwards.length,
        firstBackwards: backwards[0] ?? null,
        stalls: stalls.length,
        firstStall: stalls[0] ?? null,
        unrequestedJumps: jumps.length,
        firstJump: jumps[0] ?? null,
    },
    sampleGapsOver1s: sampleGaps.length,
    totalStart: samples[0] ?? null,
    totalEnd: samples.at(-1) ?? null,
};

const outBase = input.replace(/\.jsonl$/i, '');
fs.writeFileSync(`${outBase}-report.json`, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

const line = text => console.log(text);
line(`# HiFi 均衡器人工听感验收 · 自动日志汇总`);
line('');
line(`日志：${input}`);
line(`窗口：${summary.durationSec} s，活动采样 ${samples.length}，调用 ${calls.length}，损坏行 ${brokenLines}`);
line(`结论：${summary.failed ? `有自动异常（${failures.join('；')}）` : '自动部分全部通过（人工听感仍需自己判断）'}`);
line('');
line(`## 操作`);
line(`- 均衡器配置变化 ${eqChanges} 次（其中开启状态下相邻两次增益修改 ${eqChangesBetweenActive} 次），生效状态采样 ${summary.equalizer.activeSamples} 个`);
line(`- 切歌 ${switches.load}、拖动 ${switches.seek}、暂停 ${switches.pause}、继续 ${switches.play}、停止 ${switches.stop}`);
line('');
line(`## 输出路径`);
line(`- 输出模式：${summary.outputMode.values.join(' / ') || '（无）'}；末尾：${summary.outputMode.final ?? '（无）'}；非独占采样：${nonExclusive.length}`);
line(`- currentAo 变化：${aoChanges.length}${aoChanges[0] ? `（首次 ${timeOf(aoChanges[0])}）` : ''}`);
line(`- 输出参数：丢失 ${paramLosses.length}，变化 ${paramChanges.length}`);
line(`- under-run：新增 burst ${newUnderrunBursts}，最长忽略 burst ${maxLongestIgnored} ms；错误采样 ${errors.length}`);
line('');
line(`## 位置连续性`);
line(`- 有效区间 ${rates.length}，速率均值 ${summary.position.rateMean ?? '—'}，p5 ${summary.position.rateP5 ?? '—'}，范围 ${summary.position.rateMin ?? '—'}–${summary.position.rateMax ?? '—'}`);
line(`- 倒退 ${backwards.length}，停顿 ${stalls.length}，未由 seek/切歌解释的跳变 ${jumps.length}`);
if (backwards[0]) line(`  - 首次倒退：${timeOf(backwards[0])} Δ${backwards[0].delta}s`);
if (stalls[0]) line(`  - 首次停顿：${timeOf(stalls[0])} @ ${stalls[0].positionSec}s`);
if (jumps[0]) line(`  - 首次跳变：${timeOf(jumps[0])} Δ${jumps[0].delta}s / dt ${jumps[0].dt}s`);
line('');
line(`JSON：${outBase}-report.json`);
