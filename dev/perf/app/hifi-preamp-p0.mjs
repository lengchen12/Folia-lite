#!/usr/bin/env node
/**
 * 均衡器静态 preamp 的 Phase 0 离线复现：真实 mpv 渲染 vs Chromium Web Audio。
 *
 * 直接调用生产 `electron/hifi/equalizerFilter.cjs` 的 `buildEqualizerAf`，用 mpv 的
 * `--ao=pcm` 导出 float WAV 后做 DFT，再与 `OfflineAudioContext` 的同一串 preamp + 十段
 * 滤波渲染逐频点比较；同时验证满幅削波、preamp-only、6 声道保持，并重算报告里的门禁。
 *
 * 用法（仓库根目录）：
 *   node dev/perf/app/hifi-preamp-p0.mjs
 *   node dev/perf/app/hifi-preamp-p0.mjs --mpv="C:\Program Files\MPV Player\mpv.exe" --out=docs/plans/equalizer-preamp-p0-data.json
 *
 * 默认产物：`.runtime/hifi-preamp-p0/`（合成音频与中间 WAV，不提交）和
 * `docs/plans/equalizer-preamp-p0-data.json`（原始数据，随报告提交）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { buildEqualizerAf } = require('../../../electron/hifi/equalizerFilter.cjs');
const { chromium } = require('playwright-core');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const args = new Map();
for (const raw of process.argv.slice(2)) {
    const [key, value = 'true'] = raw.replace(/^--/, '').split('=');
    args.set(key, value);
}

const MPV = args.get('mpv') || process.env.FOLIA_P0_MPV || 'C:\\Program Files\\MPV Player\\mpv.exe';
const AUDIO_DIR = path.resolve(args.get('audio-dir') || path.join(ROOT, '.runtime', 'hifi-preamp-p0', 'audio'));
const OUT_DIR = path.join(ROOT, '.runtime', 'hifi-preamp-p0', 'out');
const OUT_JSON = path.resolve(args.get('out') || path.join(ROOT, 'docs', 'plans', 'equalizer-preamp-p0-data.json'));

function findBrowser(explicit) {
    const candidates = [];
    if (explicit) candidates.push(path.resolve(explicit));
    if (process.env.FOLIA_P0_BROWSER) candidates.push(path.resolve(process.env.FOLIA_P0_BROWSER));
    const pwRoot = path.join(ROOT, '.runtime', 'pw-browsers');
    if (fs.existsSync(pwRoot)) {
        for (const name of fs.readdirSync(pwRoot).filter(entry => entry.startsWith('chromium-')).sort().reverse()) {
            for (const rel of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe']) {
                candidates.push(path.join(pwRoot, name, rel));
            }
        }
    }
    candidates.push(
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    );
    const found = candidates.find(candidate => fs.existsSync(candidate));
    if (!found) {
        throw new Error('找不到 Chromium/Chrome/Edge；请用 --browser=<chrome.exe> 或 FOLIA_P0_BROWSER 指定。');
    }
    return found;
}

const BROWSER = findBrowser(args.get('browser'));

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

function ensureAudioFixtures() {
    fs.mkdirSync(AUDIO_DIR, { recursive: true });
    const rates = [44100, 48000, 96000, 192000];
    for (const rate of rates) {
        const file = path.join(AUDIO_DIR, `impulse-${rate}.wav`);
        if (fs.existsSync(file)) continue;
        const n = rate >= 192000 ? 32768 : 16384;
        const data = new Float32Array(n * 2);
        for (let c = 0; c < 2; c += 1) data[512 * 2 + c] = 0.5;
        writeWavFloat32(file, data, rate, 2);
    }
    const hot = path.join(AUDIO_DIR, 'hottone-fullscale-48000.wav');
    if (!fs.existsSync(hot)) {
        const rate = 48000;
        const seconds = 3;
        const frames = rate * seconds;
        const data = new Float32Array(frames * 2);
        const partials = [[60, 0.22], [250, 0.2], [1000, 0.2], [4000, 0.18], [12000, 0.18]];
        let peak = 0;
        for (let i = 0; i < frames; i += 1) {
            const t = i / rate;
            let v = 0;
            for (const [freq, amp] of partials) v += amp * Math.sin(2 * Math.PI * freq * t);
            data[i * 2] = v;
            data[i * 2 + 1] = v;
            peak = Math.max(peak, Math.abs(v));
        }
        for (let i = 0; i < data.length; i += 1) data[i] /= peak;
        writeWavFloat32(hot, data, rate, 2);
    }
    const six = path.join(AUDIO_DIR, 'sixch-48000.wav');
    if (!fs.existsSync(six)) {
        const rate = 48000;
        const frames = rate * 2;
        const channels = 6;
        const freqs = [100, 200, 400, 800, 2000, 5000];
        const data = new Float32Array(frames * channels);
        for (let i = 0; i < frames; i += 1) {
            const t = i / rate;
            for (let c = 0; c < channels; c += 1) data[i * channels + c] = 0.1 * Math.sin(2 * Math.PI * freqs[c] * t);
        }
        writeWavFloat32(six, data, rate, channels);
    }
}

const FREQS = [20, 31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 12000, 16000];
const BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const PRESETS = {
    loudness: { gains: [12, 7.6, 3.9, 2.4, 0.7, -0.2, -0.5, -0.9, 0.5, 12], preampDb: -12.6 },
    harman: { gains: [8.3, 5.6, 1.1, -0.3, 0, 0, 0, 0, 0, 0], preampDb: -8.9 },
    gentle: { gains: [-7.5, -4.8, -0.6, 0.7, 0, 0, 0.1, -0.1, -1.2, 0.9], preampDb: -1.4 },
    live: { gains: [0.2, 0.4, -0.2, -0.6, 0.1, -0.3, 1.9, -1.2, 0.9, 12], preampDb: -12.6 },
    classical: { gains: [-8.3, -5.6, -1.1, 0.3, 0, 0, 0, 0, 0, 0], preampDb: 0 },
    electronic: { gains: [12, 8.4, 1.7, -0.5, 0, 0, 0, 0, 0, 0], preampDb: -12.6 },
    'all-boost': { gains: Array(10).fill(12), preampDb: -19.0 },
    'all-cut': { gains: Array(10).fill(-12), preampDb: 0 },
    'preamp-only': { gains: Array(10).fill(0), preampDb: -3.0 },
};
const RATES = [44100, 48000, 96000, 192000];

function readWav(file) {
    const b = fs.readFileSync(file);
    if (b.toString('ascii', 0, 4) !== 'RIFF') throw new Error('not RIFF');
    let i = 12;
    let fmt = null;
    let off = -1;
    let len = 0;
    while (i + 8 <= b.length) {
        const id = b.toString('ascii', i, i + 4);
        const sz = b.readUInt32LE(i + 4);
        if (id === 'fmt ') {
            fmt = { tag: b.readUInt16LE(i + 8), ch: b.readUInt16LE(i + 10), rate: b.readUInt32LE(i + 12), bits: b.readUInt16LE(i + 22) };
        } else if (id === 'data') {
            off = i + 8;
            len = Math.min(sz, b.length - off);
            break;
        }
        i += 8 + sz + (sz & 1);
    }
    if (!fmt || off < 0) throw new Error('bad wav');
    if (fmt.bits !== 32) throw new Error('need float32');
    const frames = Math.floor(len / (4 * fmt.ch));
    const channels = Array.from({ length: fmt.ch }, () => new Float64Array(frames));
    for (let n = 0; n < frames; n += 1) {
        for (let c = 0; c < fmt.ch; c += 1) channels[c][n] = b.readFloatLE(off + (n * fmt.ch + c) * 4);
    }
    return { ...fmt, frames, channels };
}

function runMpv(label, rate, af, input) {
    const outFile = path.join(OUT_DIR, `${label}-${rate}.wav`);
    const mpvArgs = ['--no-config', '--no-video', '--ao=pcm', `--ao-pcm-file=${outFile}`, '--audio-format=float',
        '--replaygain=no', '--volume=100', '--volume-max=100', '--audio-pitch-correction=no',
        '--audio-normalize-downmix=no', '--audio-channels=auto', '--msg-level=all=error'];
    if (af) mpvArgs.push(`--af=${af}`);
    mpvArgs.push(input);
    const r = spawnSync(MPV, mpvArgs, { encoding: 'utf8', timeout: 30000 });
    if (r.status !== 0) return { label, rate, error: `${r.error?.message || ''}${r.stderr || ''}`.slice(-400) };
    return { label, rate, wav: readWav(outFile), outFile };
}

function responseDb(samples, rate) {
    const out = [];
    for (const freq of FREQS) {
        const w = (2 * Math.PI * freq) / rate;
        let re = 0;
        let im = 0;
        for (let n = 0; n < samples.length; n += 1) {
            const v = samples[n];
            if (!v) continue;
            const a = w * n;
            re += v * Math.cos(a);
            im -= v * Math.sin(a);
        }
        out.push(20 * Math.log10(Math.hypot(re, im) / 0.5 + 1e-30));
    }
    return out;
}

function peakAndClip(wav) {
    let peak = 0;
    let clipped = 0;
    let total = 0;
    for (const channel of wav.channels) {
        for (const value of channel) {
            const abs = Math.abs(value);
            if (abs > peak) peak = abs;
            if (abs >= 0.999) clipped += 1;
            total += 1;
        }
    }
    return { peak, peakDb: 20 * Math.log10(peak || 1e-30), clippedPercent: (clipped / total) * 100 };
}

async function webResponses() {
    const browser = await chromium.launch({ executablePath: BROWSER, headless: true });
    try {
        const page = await browser.newPage();
        await page.goto('about:blank');
        return await page.evaluate(async ({ presets, bands, freqs, rates }) => {
            const out = {};
            const length = 16384;
            for (const rate of rates) {
                out[rate] = {};
                for (const [name, preset] of Object.entries(presets)) {
                    const ctx = new OfflineAudioContext(1, length, rate);
                    const buffer = ctx.createBuffer(1, length, rate);
                    const data = buffer.getChannelData(0);
                    data[0] = 0.5;
                    const source = ctx.createBufferSource();
                    source.buffer = buffer;
                    const preamp = ctx.createGain();
                    preamp.gain.value = 10 ** (preset.preampDb / 20);
                    source.connect(preamp);
                    let tail = preamp;
                    bands.forEach((freq, index) => {
                        const filter = ctx.createBiquadFilter();
                        filter.type = index === 0 ? 'lowshelf' : index === bands.length - 1 ? 'highshelf' : 'peaking';
                        filter.frequency.value = Math.min(freq, rate * 0.475);
                        filter.Q.value = 1.4;
                        filter.gain.value = preset.gains[index];
                        tail.connect(filter);
                        tail = filter;
                    });
                    tail.connect(ctx.destination);
                    source.start(0);
                    const rendered = await ctx.startRendering();
                    const samples = rendered.getChannelData(0);
                    const response = [];
                    for (const freq of freqs) {
                        const w = (2 * Math.PI * freq) / rate;
                        let re = 0;
                        let im = 0;
                        for (let n = 0; n < samples.length; n += 1) {
                            const v = samples[n];
                            if (!v) continue;
                            const a = w * n;
                            re += v * Math.cos(a);
                            im -= v * Math.sin(a);
                        }
                        response.push(20 * Math.log10(Math.hypot(re, im) / 0.5 + 1e-30));
                    }
                    let peak = 0;
                    for (const v of samples) if (Math.abs(v) > peak) peak = Math.abs(v);
                    out[rate][name] = { response, peak };
                }
            }
            return out;
        }, { presets: PRESETS, bands: BANDS, freqs: FREQS, rates: RATES });
    } finally {
        await browser.close();
    }
}

async function webHotPeak(input) {
    const browser = await chromium.launch({ executablePath: BROWSER, headless: true });
    try {
        const page = await browser.newPage();
        await page.goto('about:blank');
        return await page.evaluate(async ({ samples, preset, bands }) => {
            const rate = 48000;
            const ctx = new OfflineAudioContext(1, samples.length, rate);
            const buffer = ctx.createBuffer(1, samples.length, rate);
            buffer.getChannelData(0).set(samples);
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            const preamp = ctx.createGain();
            preamp.gain.value = 10 ** (preset.preampDb / 20);
            source.connect(preamp);
            let tail = preamp;
            for (let i = 0; i < bands.length; i += 1) {
                const filter = ctx.createBiquadFilter();
                filter.type = i === 0 ? 'lowshelf' : i === bands.length - 1 ? 'highshelf' : 'peaking';
                filter.frequency.value = bands[i];
                filter.Q.value = 1.4;
                filter.gain.value = preset.gains[i];
                tail.connect(filter);
                tail = filter;
            }
            tail.connect(ctx.destination);
            source.start(0);
            const rendered = await ctx.startRendering();
            let peak = 0;
            for (const v of rendered.getChannelData(0)) if (Math.abs(v) > peak) peak = Math.abs(v);
            return peak;
        }, { samples: Array.from(input), preset: PRESETS['all-boost'], bands: BANDS });
    } finally {
        await browser.close();
    }
}

async function main() {
    if (!fs.existsSync(MPV)) throw new Error(`找不到 mpv：${MPV}；请用 --mpv=<mpv.exe> 或 FOLIA_P0_MPV 指定。`);
    ensureAudioFixtures();
    fs.mkdirSync(OUT_DIR, { recursive: true });

    const web = await webResponses();
    const report = {
        generatedAt: new Date().toISOString(),
        script: 'dev/perf/app/hifi-preamp-p0.mjs',
        mpvPath: MPV,
        browserPath: BROWSER,
        freqs: FREQS,
        rates: [],
        clipping: {},
        preampOnly: {},
        sixChannel: {},
        doppler: {},
    };

    for (const rate of RATES) {
        const input = path.join(AUDIO_DIR, `impulse-${rate}.wav`);
        const base = runMpv('base', rate, 'lavfi=[anull]', input);
        if (base.error) {
            report.rates.push({ rate, error: base.error });
            continue;
        }
        const baseResp = responseDb(base.wav.channels[0], rate);
        const row = { rate, presets: {} };
        for (const [name, preset] of Object.entries(PRESETS)) {
            const af = buildEqualizerAf({ enabled: true, gains: preset.gains, preampDb: preset.preampDb });
            const run = runMpv(name, rate, af, input);
            if (run.error) {
                row.presets[name] = { error: run.error };
                continue;
            }
            const mpvResp = responseDb(run.wav.channels[0], rate);
            const normalized = mpvResp.map((value, index) => value - baseResp[index]);
            const webResponse = web[rate][name].response;
            const diffs = normalized.map((value, index) => value - webResponse[index]);
            const maxDiff = Math.max(...diffs.map(Math.abs));
            const noPreAf = buildEqualizerAf({ enabled: true, gains: preset.gains, preampDb: 0 });
            const noPre = runMpv(`${name}-nopre`, rate, noPreAf, input);
            let at1k = null;
            if (!noPre.error) {
                const npResp = responseDb(noPre.wav.channels[0], rate);
                const idx = FREQS.indexOf(1000);
                at1k = normalized[idx] - (npResp[idx] - baseResp[idx]);
            }
            row.presets[name] = {
                af,
                preampDb: preset.preampDb,
                maxWebDiffDb: Number(maxDiff.toFixed(4)),
                attenuationAt1kDb: at1k === null ? null : Number(at1k.toFixed(4)),
                webPeak: web[rate][name].peak,
                mpvPeak: peakAndClip(run.wav).peak,
            };
        }
        report.rates.push(row);
    }

    const hot = path.join(AUDIO_DIR, 'hottone-fullscale-48000.wav');
    const hotBase = runMpv('hot-base', 48000, 'lavfi=[anull]', hot);
    if (hotBase.error) throw new Error(`满幅输入渲染失败：${hotBase.error}`);
    const hotFull = runMpv('hot-allboost', 48000, buildEqualizerAf({ enabled: true, gains: Array(10).fill(12), preampDb: 0 }), hot);
    const hotPre = runMpv('hot-allboost-pre', 48000, buildEqualizerAf({ enabled: true, gains: Array(10).fill(12), preampDb: -19 }), hot);
    if (hotFull.error || hotPre.error) throw new Error(`削波测试渲染失败：${hotFull.error || hotPre.error}`);
    report.clipping = {
        base: peakAndClip(hotBase.wav),
        allBoostNoPreamp: peakAndClip(hotFull.wav),
        allBoostPreampMinus19: peakAndClip(hotPre.wav),
    };
    const hotInput = readWav(hot);
    report.clipping.webAllBoostPreampMinus19Peak = Number((await webHotPeak(hotInput.channels[0])).toFixed(6));
    report.clipping.webInputFrames = hotInput.frames;

    const hotPreOnly = runMpv('hot-preamp-only', 48000, buildEqualizerAf({ enabled: true, gains: Array(10).fill(0), preampDb: -3 }), hot);
    if (hotPreOnly.error) throw new Error(`preamp-only 渲染失败：${hotPreOnly.error}`);
    const peakRatioDb = (out, baseWav) => 20 * Math.log10(peakAndClip(out).peak / peakAndClip(baseWav).peak);
    report.preampOnly = {
        preset: { preampDb: -3, gains: Array(10).fill(0) },
        basePeak: peakAndClip(hotBase.wav).peak,
        outPeak: peakAndClip(hotPreOnly.wav).peak,
        ratioDb: Number(peakRatioDb(hotPreOnly.wav, hotBase.wav).toFixed(4)),
    };

    const six = path.join(AUDIO_DIR, 'sixch-48000.wav');
    const sixBase = runMpv('six-base', 48000, 'lavfi=[anull]', six);
    const sixPre = runMpv('six-pre', 48000, buildEqualizerAf({ enabled: true, gains: Array(10).fill(0), preampDb: -6 }), six);
    if (sixBase.error || sixPre.error) throw new Error(`6 声道渲染失败：${sixBase.error || sixPre.error}`);
    const rms = samples => Math.sqrt(samples.reduce((acc, value) => acc + value * value, 0) / samples.length);
    report.sixChannel = {
        baseChannels: sixBase.wav.ch,
        outChannels: sixPre.wav.ch,
        perChannelRatioDb: sixPre.wav.channels.map((channel, index) => Number((20 * Math.log10(rms(channel) / rms(sixBase.wav.channels[index]))).toFixed(4))),
    };
    report.doppler = { note: 'DoP clears af via existing hifiMpvSession tests; not runnable without an exclusive DSD device in P0.' };

    let maxWebDiffDb = 0;
    let maxPreampErrorDb = 0;
    const failedCells = [];
    for (const row of report.rates) {
        if (row.error) {
            failedCells.push(`${row.rate}: ${row.error}`);
            continue;
        }
        for (const [name, data] of Object.entries(row.presets)) {
            if (data.error) {
                failedCells.push(`${row.rate}/${name}: ${data.error}`);
                continue;
            }
            if (data.maxWebDiffDb > maxWebDiffDb) maxWebDiffDb = data.maxWebDiffDb;
            const expected = PRESETS[name].preampDb;
            if (data.attenuationAt1kDb === null) {
                failedCells.push(`${row.rate}/${name}: 无 preamp=0 对照`);
                continue;
            }
            const err = Math.abs(data.attenuationAt1kDb - expected);
            if (err > maxPreampErrorDb) maxPreampErrorDb = err;
        }
    }
    const sixOk = report.sixChannel.outChannels === 6
        && report.sixChannel.perChannelRatioDb.length === 6
        && report.sixChannel.perChannelRatioDb.every(value => Math.abs(value + 6) <= 0.05);
    const checks = {
        allMpvRendersOk: failedCells.length === 0,
        maxWebDiffLe0_2Db: maxWebDiffDb <= 0.2,
        maxPreampErrorLe0_1Db: maxPreampErrorDb <= 0.1,
        fullScaleNoPreampClips: report.clipping.allBoostNoPreamp.clippedPercent > 0,
        fullScaleAutoPreampHeadroom: report.clipping.allBoostPreampMinus19.peak < 0.999
            && report.clipping.allBoostPreampMinus19.clippedPercent === 0
            && report.clipping.webAllBoostPreampMinus19Peak < 0.999,
        preampOnlyMinus3Db: Math.abs(report.preampOnly.ratioDb + 3) <= 0.05,
        sixChannelPreserved: sixOk,
    };
    report.checks = {
        maxWebDiffDb,
        maxPreampErrorDb,
        failedCells,
        ...checks,
        passed: Object.values(checks).every(Boolean),
    };
    fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2), 'utf8');
    console.log(`[preamp-p0] maxWebDiffDb=${maxWebDiffDb.toFixed(4)} maxPreampErrorDb=${maxPreampErrorDb.toFixed(4)} clippingPreampPeak=${report.clipping.allBoostPreampMinus19.peak.toFixed(6)} preampOnly=${report.preampOnly.ratioDb} sixChannel=${JSON.stringify(report.sixChannel.perChannelRatioDb)}`);
    console.log(`[preamp-p0] passed=${report.checks.passed} json=${OUT_JSON}`);
    if (!report.checks.passed) {
        console.log(`[preamp-p0] failed checks: ${Object.entries(checks).filter(([, value]) => !value).map(([key]) => key).join(', ')}`);
        process.exitCode = 1;
    }
}

main().catch(error => {
    console.error(`[preamp-p0] 失败：${(error && error.stack) || error}`);
    process.exitCode = 1;
});
