#!/usr/bin/env node
// dev/perf/app/hifi-material.mjs
// M3-17 多格式素材生成器：合成 WAV 母带 → mpv 编码 FLAC → 回读逐个核验真实参数；运行：`node dev/perf/app/hifi-material.mjs`（仓库根）。
// 产物（不提交）：.runtime/hifi-probe/verify/media/ 与 manifest.json；结束写 verify/materials.done。
// 只用 mpv 编码 AO 与 --ao=null 解码：不开声卡、不启动应用、不新增依赖；断言容器 rate/bits/帧数与 mpv 解码参数，不符退出码 1。
// 尾垫背景：mpv 编码会把尾样本补到编码器块长整数倍，故先探 1 帧得块长 F，源帧数取 F 的倍数，保证 total == 源帧数。
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const VERIFY_DIR = path.join(ROOT, '.runtime', 'hifi-probe', 'verify');
const MEDIA = path.join(VERIFY_DIR, 'media');
const SCRATCH = path.join(VERIFY_DIR, '_scratch', 'm3-17');
const MANIFEST = path.join(MEDIA, 'manifest.json');
const DONE = path.join(VERIFY_DIR, 'materials.done');
const MPV = process.env.FOLIA_MPV || 'C:\\Program Files\\MPV Player\\mpv.exe';
const PREFIX = 'm3-17-';
const PEAK = 0.891250938; // -1 dBFS
// mpv audio-params 的 format 是解码器输出采样格式；FLAC 16-bit 解成 s16、24-bit 解成 s32，可独立于容器头交叉验证位深。
const DECODED_BITS = { s16: 16, s16p: 16, s32: 24, s32p: 24, flt: 32, fltp: 32, float: 32, floatp: 32 };

const FORMAT_TARGETS = [
    { rate: 44100, bits: 16, format: 's16' },
    { rate: 44100, bits: 24, format: 's32' },
    { rate: 48000, bits: 24, format: 's32' },
    { rate: 88200, bits: 24, format: 's32' },
    { rate: 96000, bits: 24, format: 's32' },
    { rate: 192000, bits: 24, format: 's32' },
];
const SHORT_TARGETS = [
    { name: 'gapless-a-1', rate: 44100, bits: 24, format: 's32', group: 'gapless-a', sequence: 1, signal: 'tail-440' },
    { name: 'gapless-a-2', rate: 44100, bits: 24, format: 's32', group: 'gapless-a', sequence: 2, signal: 'head-880' },
    { name: 'gapless-b-1', rate: 96000, bits: 24, format: 's32', group: 'gapless-b', sequence: 1, signal: 'tail-440' },
    { name: 'gapless-b-2', rate: 96000, bits: 24, format: 's32', group: 'gapless-b', sequence: 2, signal: 'head-880' },
    { name: 'cross-44100-24', rate: 44100, bits: 24, format: 's32', group: 'cross-format', sequence: 1, signal: 'timeline' },
    { name: 'cross-96000-24', rate: 96000, bits: 24, format: 's32', group: 'cross-format', sequence: 2, signal: 'timeline' },
];

const log = (line) => process.stdout.write(`[hifi-material] ${line}\n`);
const round3 = (value) => Math.round(value * 1000) / 1000;
const rel = (file) => path.relative(ROOT, file).split(path.sep).join('/');
const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
const lcm = (a, b) => (a * b) / gcd(a, b);

/** 60 s 时间线：0.5 s 数字静音头 → 5 s 循环（1 kHz 正弦 1 s、静音 0.5 s、40→18 kHz 对数扫频 2 s、静音 0.5 s、1 k+3 k 双音 1 s）。 */
function masterSample(t) {
    const local = t - 0.5;
    if (local < 0) return 0;
    const u = local % 5;
    if (u < 1) return Math.sin(2 * Math.PI * 1000 * u);
    if (u < 1.5) return 0;
    if (u < 3.5) {
        const ratio = 18000 / 40;
        const phase = ((2 * Math.PI * 40 * 2) / Math.log(ratio)) * (Math.pow(ratio, (u - 1.5) / 2) - 1);
        return 0.9 * Math.sin(phase);
    }
    if (u < 4) return 0;
    const v = u - 4;
    return 0.4 * (Math.sin(2 * Math.PI * 1000 * v) + Math.sin(2 * Math.PI * 3000 * v));
}

/** 双声道交错渲染；scaleToPeak 时整体归一到 -1 dBFS（素材内容决定峰值，不改变波形形状）。 */
function render(rate, frames, sample, scaleToPeak) {
    const out = new Float32Array(frames * 2);
    let peak = 0;
    for (let i = 0; i < frames; i += 1) {
        const value = sample(i / rate);
        out[i * 2] = value;
        out[i * 2 + 1] = value;
        peak = Math.max(peak, Math.abs(value));
    }
    if (peak === 0) throw new Error('素材是纯静音，拒绝生成');
    if (scaleToPeak) {
        const scale = PEAK / peak;
        for (let i = 0; i < out.length; i += 1) out[i] *= scale;
    }
    return out;
}

/** 写 32-bit float WAV（tag=3，双声道），母带与 mpv 编码输入都用它。 */
function writeWav32f(file, rate, samples) {
    const dataBytes = samples.length * 4;
    const header = Buffer.alloc(44);
    header.write('RIFF', 0, 'latin1');
    header.writeUInt32LE(36 + dataBytes, 4);
    header.write('WAVEfmt ', 8, 'latin1');
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(3, 20); // IEEE float
    header.writeUInt16LE(2, 22); // stereo
    header.writeUInt32LE(rate, 24);
    header.writeUInt32LE(rate * 8, 28); // byte rate = rate * 2ch * 4B
    header.writeUInt16LE(8, 32); // block align
    header.writeUInt16LE(32, 34); // bits per sample
    header.write('data', 36, 'latin1');
    header.writeUInt32LE(dataBytes, 40);
    const body = Buffer.from(samples.buffer, samples.byteOffset, dataBytes);
    fs.writeFileSync(file, Buffer.concat([header, body]));
}

function readWavHeader(file) {
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(64);
    fs.readSync(fd, head, 0, head.length, 0);
    fs.closeSync(fd);
    const tag = head.readUInt16LE(20);
    const channels = head.readUInt16LE(22);
    const rate = head.readUInt32LE(24);
    const bits = head.readUInt16LE(34);
    const frames = head.readUInt32LE(40) / (channels * (bits / 8));
    return { tag, channels, rate, bits, frames, float: tag === 3 };
}

/** 只读文件头解析 FLAC STREAMINFO（rate / bits / 总样本数），不依赖 mpv。 */
function parseFlac(file) {
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(8192);
    const size = fs.readSync(fd, head, 0, head.length, 0);
    fs.closeSync(fd);
    if (size < 42 || head.toString('latin1', 0, 4) !== 'fLaC') throw new Error(`不是 FLAC：${rel(file)}`);
    const type = head[4] & 0x7f;
    const length = head.readUIntBE(5, 3);
    if (type !== 0 || length !== 34) throw new Error(`不是 STREAMINFO：${rel(file)}`);
    const packed = head.subarray(8, 8 + length).readBigUInt64BE(10);
    const rate = Number(packed >> 44n);
    const channels = Number((packed >> 41n) & 7n) + 1;
    const bits = Number((packed >> 36n) & 31n) + 1;
    const frames = Number(packed & 0xfffffffffn);
    return { rate, channels, bits, frames, durationSec: frames / rate };
}

/** 用 mpv 解码（--ao=null，不碰声卡）读真实 playback 参数。 */
function probeAudio(file) {
    const template = '--term-playing-msg=M3BEGIN ${audio-params} M3END ${duration} ${audio-codec-name}';
    const result = spawnSync(
        MPV,
        ['--no-config', '--no-video', '--ao=null', '--ao-null-untimed=yes', '--length=0.25', template, file],
        { encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024 },
    );
    if (result.error) throw new Error(`mpv 解码探测启动失败：${result.error.message}`);
    const text = `${result.stdout || ''}\n${result.stderr || ''}`;
    const matches = [...text.matchAll(/M3BEGIN ([\s\S]*?) M3END (\S+) (\S+)/g)];
    const section = matches[matches.length - 1];
    if (result.status !== 0 || !section) throw new Error(`mpv 解码探测失败（exit ${result.status}）：${rel(file)}`);
    const params = section[1];
    const ao = /AO: \[null\] (\d+)Hz (\S+) (\d+)ch (\w+)/.exec(text);
    const one = (pattern) => new RegExp(pattern).exec(params)?.[1];
    return {
        rate: Number(one('samplerate=(\\d+)')),
        format: one('format=(\\w+)'),
        channels: Number(one('channel-count=(\\d+)')),
        durationText: section[2],
        codec: section[3],
        aoRate: ao ? Number(ao[1]) : null,
        aoFormat: ao ? ao[4] : null,
    };
}

function parseDurationText(text) {
    const parts = text.split(':').map(Number);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return Number(text) || 0;
}

function encodeFlac(sourceWav, flacFile, audioFormat) {
    const args = ['--no-config', '--no-video', `--o=${flacFile}`, '--of=flac', `--audio-format=${audioFormat}`, sourceWav];
    const result = spawnSync(MPV, args, { encoding: 'utf8', timeout: 900000, maxBuffer: 8 * 1024 * 1024 });
    if (result.error || result.status !== 0) {
        const tail = `${result.stderr || ''}`.trim().split('\n').slice(-4).join(' / ');
        throw new Error(`mpv 编码失败（${audioFormat}，exit ${result.status}）：${result.error?.message || tail}`);
    }
    if (!fs.existsSync(flacFile)) throw new Error(`mpv 没有写出 ${rel(flacFile)}`);
}

/** 探出该 (rate, audioFormat) 下 FLAC 编码器的块长 F：1 帧编码得到的总样本数就是 F；再用 F+1 帧确认。 */
function blockFrames(rate, audioFormat) {
    const probe = (frames) => {
        const wav = path.join(SCRATCH, `block-${rate}-${audioFormat}-${frames}.wav`);
        const flac = wav.replace(/\.wav$/, '.flac');
        writeWav32f(wav, rate, render(rate, frames, (t) => 0.5 * Math.cos(2 * Math.PI * 1000 * t), false));
        encodeFlac(wav, flac, audioFormat);
        return parseFlac(flac).frames;
    };
    const one = probe(1);
    if (one < 2) throw new Error(`块长探测异常：1 帧编码出 ${one} 帧（${rate}/${audioFormat}）`);
    const next = probe(one + 1);
    if (next !== one * 2) throw new Error(`块长探测不稳：1 帧→${one}，${one + 1} 帧→${next}（期望 ${one * 2}）`);
    return one;
}

function sha256(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** 构造一个待核验记录；role/group/sequence 描述它在素材集里的位置。 */
function makeRecord(file, expected, source, container) {
    return {
        path: file,
        relPath: rel(file),
        role: expected.role,
        group: expected.group,
        sequence: expected.sequence,
        declaredRate: expected.rate,
        declaredBits: expected.bits,
        container,
        source,
        status: 'ok',
        problems: [],
    };
}

/** 把容器头与 mpv 解码实测值写进记录：两条证据必须同时成立才算 verified。 */
function fillDecoded(record, box, mpv) {
    record.verifiedRate = mpv.rate;
    record.verifiedBits = DECODED_BITS[mpv.format] ?? (record.container === 'wav' ? record.declaredBits : null);
    record.verifiedBy = `${record.container === 'wav' ? 'wav-header' : 'flac-streaminfo'} + mpv --ao=null audio-params`;
    record.containerRate = box.rate;
    record.containerBits = box.bits;
    record.frames = box.frames;
    record.durationSec = round3(box.frames / box.rate);
    record.channels = box.channels;
    record.mpvFormat = mpv.format;
    record.aoRate = mpv.aoRate;
    record.aoFormat = mpv.aoFormat;
    record.sizeBytes = fs.statSync(record.path).size;
    record.sha256 = sha256(record.path);
}

/** 核验一个产出：容器头（FLAC STREAMINFO / WAV fmt）与 mpv 实测必须同时匹配声明；audioFormat 为空即 WAV 母带。 */
function verify(file, source, audioFormat, expected, failures) {
    const isFlac = Boolean(audioFormat);
    const record = makeRecord(file, expected, isFlac ? path.basename(source) : 'synthesized-60s', isFlac ? 'flac' : 'wav');
    try {
        if (isFlac) encodeFlac(source, file, audioFormat);
        const box = isFlac ? parseFlac(file) : readWavHeader(file);
        const mpv = probeAudio(file);
        fillDecoded(record, box, mpv);
        const bad = record.problems;
        if (box.rate !== expected.rate) bad.push(`容器 ${box.rate} Hz ≠ 声明 ${expected.rate} Hz`);
        if (isFlac && box.bits !== expected.bits) bad.push(`容器 ${box.bits} bit ≠ 声明 ${expected.bits} bit`);
        if (isFlac && box.channels !== 2) bad.push(`容器 ${box.channels} 声道 ≠ 2`);
        if (!isFlac && (!box.float || box.bits !== 32)) bad.push(`WAV fmt tag=${box.tag} bits=${box.bits} ≠ 32-bit float`);
        if (box.frames !== expected.frames) bad.push(`帧数 ${box.frames} ≠ 源/期望 ${expected.frames}（尾垫或截断）`);
        if (mpv.rate !== expected.rate) bad.push(`mpv 解码 ${mpv.rate} Hz ≠ 声明 ${expected.rate} Hz`);
        if (mpv.channels !== 2) bad.push(`mpv 解码 ${mpv.channels} 声道 ≠ 2`);
        if (isFlac && record.verifiedBits !== expected.bits) bad.push(`mpv 解码格式 ${mpv.format} ≠ 声明 ${expected.bits} bit`);
        if (mpv.aoRate !== expected.rate) bad.push(`mpv 输出 ${mpv.aoRate} Hz ≠ 声明 ${expected.rate} Hz`);
        if (isFlac && Math.abs(parseDurationText(mpv.durationText) - box.durationSec) > 1.5) bad.push(`mpv 时长 ${mpv.durationText} 与容器不符`);
    } catch (error) {
        record.problems.push(error.message);
    }
    if (record.problems.length > 0) {
        record.status = 'failed';
        failures.push(record);
    }
    return record;
}

function cleanOutputs() {
    for (const name of fs.readdirSync(MEDIA)) {
        if (name.startsWith(PREFIX)) fs.rmSync(path.join(MEDIA, name), { force: true });
    }
    fs.rmSync(MANIFEST, { force: true });
    for (const name of fs.readdirSync(SCRATCH)) fs.rmSync(path.join(SCRATCH, name), { force: true, recursive: true });
}

function buildPlans() {
    const all = [...FORMAT_TARGETS, ...SHORT_TARGETS];
    const plans = new Map();
    for (const rate of [...new Set(all.map((target) => target.rate))].sort((a, b) => a - b)) {
        const formats = [...new Set(all.filter((target) => target.rate === rate).map((target) => target.format))];
        const block = formats.map((format) => blockFrames(rate, format)).reduce(lcm, 1);
        plans.set(rate, { rate, formats, block, masterFrames: Math.round((60 * rate) / block) * block });
    }
    return plans;
}

function buildMasters(plans, records, failures) {
    for (const plan of plans.values()) {
        const file = path.join(MEDIA, `${PREFIX}master-${plan.rate}-32f.wav`);
        writeWav32f(file, plan.rate, render(plan.rate, plan.masterFrames, masterSample, true));
        const record = verify(file, null, null, { rate: plan.rate, bits: 32, frames: plan.masterFrames, role: 'master' }, failures);
        records.push(record);
        log(`母带 ${path.basename(file)}  ${plan.masterFrames} 帧 / ${record.durationSec} s  ${record.status}`);
    }
}

function buildFormatFiles(plans, records, failures) {
    for (const target of FORMAT_TARGETS) {
        const plan = plans.get(target.rate);
        const file = path.join(MEDIA, `${PREFIX}format-${target.rate}-${target.bits}.flac`);
        const source = path.join(MEDIA, `${PREFIX}master-${target.rate}-32f.wav`);
        const expected = { rate: target.rate, bits: target.bits, frames: plan.masterFrames, role: 'format' };
        const record = verify(file, source, target.format, expected, failures);
        records.push(record);
        log(`格式 ${path.basename(file)}  ${record.durationSec} s  ${record.status}`);
    }
}

function buildShortFiles(plans, records, failures) {
    for (const target of SHORT_TARGETS) {
        const plan = plans.get(target.rate);
        const frames = Math.round((8 * target.rate) / plan.block) * plan.block;
        const source = path.join(SCRATCH, `${target.name}-source.wav`);
        const samples = target.signal === 'timeline'
            ? render(target.rate, frames, masterSample, true)
            : render(target.rate, frames, (t) => 0.5 * Math.sin(2 * Math.PI * (target.signal === 'tail-440' ? 440 : 880) * t), false);
        writeWav32f(source, target.rate, samples);
        const file = path.join(MEDIA, `${PREFIX}${target.name}.flac`);
        const expected = { rate: target.rate, bits: target.bits, frames, role: 'gapless', group: target.group, sequence: target.sequence };
        if (target.group === 'cross-format') expected.role = 'cross-format';
        const record = verify(file, source, target.format, expected, failures);
        records.push(record);
        log(`短素材 ${path.basename(file)}  ${record.durationSec} s  ${record.status}`);
    }
}

function buildManifest(records, failures) {
    const mpv = spawnSync(MPV, ['--no-config', '--version'], { encoding: 'utf8', timeout: 30000 });
    const manifest = {
        generatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        generator: 'dev/perf/app/hifi-material.mjs',
        node: process.version,
        mpv: (mpv.stdout || '').split('\n')[0].trim() || 'unknown',
        mediaDir: MEDIA,
        peakDbfs: -1,
        files: records,
        groups: {
            formats: FORMAT_TARGETS.map((target) => `${target.rate}/${target.bits}`),
            gapless: [
                { group: 'gapless-a', rate: 44100, bits: 24, files: [rel(path.join(MEDIA, `${PREFIX}gapless-a-1.flac`)), rel(path.join(MEDIA, `${PREFIX}gapless-a-2.flac`))], note: 'A 曲尾 440 Hz 持续到最后一个样本，B 曲头即 880 Hz（无静音头），拼接处不中断' },
                { group: 'gapless-b', rate: 96000, bits: 24, files: [rel(path.join(MEDIA, `${PREFIX}gapless-b-1.flac`)), rel(path.join(MEDIA, `${PREFIX}gapless-b-2.flac`))], note: '同 gapless-a，采样率 96 kHz' },
            ],
            crossFormat: { rates: [44100, 96000], files: [rel(path.join(MEDIA, `${PREFIX}cross-44100-24.flac`)), rel(path.join(MEDIA, `${PREFIX}cross-96000-24.flac`))], note: '同一条合成时间线的前 8 s，仅采样率不同' },
        },
        summary: {
            files: records.length,
            flac: records.filter((record) => record.container === 'flac').length,
            masters: records.filter((record) => record.role === 'master').length,
            failed: failures.length,
        },
    };
    fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
    return manifest;
}

function writeDone(records, failures) {
    const flacs = records.filter((record) => record.container === 'flac');
    const lines = failures.length === 0
        ? ['6 格式 + gapless + 跨格式，均验证通过', `FLAC ${flacs.length} 个 + 母带 ${records.length - flacs.length} 个；manifest: ${rel(MANIFEST)}`]
        : ['缺口：', ...failures.map((record) => `- ${record.relPath}: ${record.problems.join('；')}`)];
    fs.writeFileSync(DONE, `${lines.join('\n')}\n`);
}

function main() {
    if (!fs.existsSync(MPV)) throw new Error(`找不到 mpv：${MPV}（可用 FOLIA_MPV 覆盖）`);
    fs.mkdirSync(MEDIA, { recursive: true });
    fs.mkdirSync(SCRATCH, { recursive: true });
    cleanOutputs();
    const records = [];
    const failures = [];
    const plans = buildPlans();
    buildMasters(plans, records, failures);
    buildFormatFiles(plans, records, failures);
    buildShortFiles(plans, records, failures);
    for (const record of records) {
        if (record.status !== 'ok') log(`失败 ${record.relPath}：${record.problems.join('；')}`);
    }
    const manifest = buildManifest(records, failures);
    writeDone(records, failures);
    log(`完成：${manifest.summary.files} 个文件，失败 ${manifest.summary.failed}；manifest ${rel(MANIFEST)}；${rel(DONE)}`);
    if (failures.length > 0) process.exitCode = 1;
}

try {
    main();
} catch (error) {
    process.stderr.write(`[hifi-material] 中止：${error.message}\n`);
    process.exitCode = 1;
}
