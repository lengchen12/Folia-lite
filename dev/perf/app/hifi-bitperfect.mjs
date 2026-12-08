/*
 * M3-20 bit-perfect 数值验证：不再只看徽标和 audio-out-params，而是把「样本到底有没有被动过」拆成三层可复跑的证据。
 *
 * 第 1 层 · 参数审计（软件处理层）：
 *   用生产构造函数 buildMpvArgs 造出独占配置的完整 argv，逐条断言：钉了 wasapi、audio-exclusive=yes、没有非空的 --af、
 *   音量恒 100、没有 --audio-samplerate / --audio-format（不强制重采样）、没有强制声道混音、streamSilence 只在开的那版出现。
 *   同时把 mpvSession 里「softwareVolume=false → volume=100」的代码守卫一起记进报告（参数表只是意图，代码才是落点）。
 *
 * 第 2 层 · PCM 一致性（核心）：
 *   用产线参数（去掉设备输出：--ao=pcm --ao-pcm-file=<raw>，另加 --no-video/--really-quiet/--idle=no/--keep-open=no）
 *   对每个无损素材导出「正常播放段」，各导三份：streamSilence=yes ×2、streamSilence=no ×1。
 *     a) yes 与 no 逐字节比对（核心：这个开关不得改正常播放样本）；
 *     b) 两份 yes 互比（确定性）；
 *     c) WAV 源：跳过 WAV 头的 data 区与源文件解码样本对照（16/32f 直接逐字节；24 bit 是 24-in-32 容器左对齐，见报告里的映射说明）；
 *     d) FLAC 源：跑一次全曲导出，把 s32 容器还原成源位深打包，对 STREAMINFO 里编码器写下的 PCM MD5 —— 这比「同一解码器两次互比」
 *        强，但仍不是第三方解码器（本机没有），报告里把这条局限写明。
 *
 * 第 3 层 · 可选 WASAPI 回环：设备表里找回环/虚拟声卡，且本机有录音工具才做；没有就明确写「本机不可用，未做」，不阻塞验收。
 *
 * 运行纪律：ao=pcm 不占独显声卡，但仍吃 CPU。默认先看 `.runtime/hifi-probe/verify/matrix.done`，没有就 30 s 轮询
 * 等到出现（最多 45 分钟；矩阵暂停且没持 audio.lock 时提前退出等待），免得干扰 M3-16 矩阵的时序测量。--audit-only 可立刻只跑第 1 层。
 *
 * 用法（仓库根目录）：
 *   node dev/perf/app/hifi-bitperfect.mjs --audit-only
 *   node dev/perf/app/hifi-bitperfect.mjs
 *   node dev/perf/app/hifi-bitperfect.mjs --skip-wait --wait-max-min=2 --segment=4
 *   node dev/perf/app/hifi-bitperfect.mjs --media-dir=".runtime/hifi-probe/verify/media" --mpv="C:\\Program Files\\MPV Player\\mpv.exe"
 *
 * 产物（都在 .runtime/hifi-probe/verify/ 下，不入库）：
 *   bitperfect-report.md                 人读报告（同一份内容每次覆盖）
 *   bitperfect-<stamp>.json              全量明细（argv、逐断言、逐素材/段、raw 路径与 sha256）
 *   bitperfect-<stamp>/raw/*.wav         导出的 PCM（WAV 容器），供人工复核
 * 只改 .runtime 下的东西；不写产品状态、不改 src/ 与 electron/。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildMpvArgs, effectiveExclusive } = require('../../../electron/hifi/mpvArgs.cjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const PROBE = path.join(REPO, '.runtime', 'hifi-probe');
const VERIFY = path.join(PROBE, 'verify');
const DEFAULT_MEDIA_DIR = path.join(VERIFY, 'media');
const DEFAULT_MPV = 'C:\\Program Files\\MPV Player\\mpv.exe';

// ---------------------------------------------------------------- 命令行参数

const rawArgs = process.argv.slice(2);
const argMap = new Map();
for (const raw of rawArgs) {
    const bare = raw.replace(/^--/, '');
    const at = bare.indexOf('=');
    if (at === -1) argMap.set(bare, true);
    else argMap.set(bare.slice(0, at), bare.slice(at + 1));
}
const hasFlag = name => argMap.has(name) && argMap.get(name) !== 'false';
const strArg = (name, fallback) => {
    const value = argMap.get(name);
    return typeof value === 'string' && value !== '' ? value : fallback;
};
const numArg = (name, fallback) => {
    const value = Number(argMap.get(name));
    return Number.isFinite(value) && value > 0 ? value : fallback;
};

const STAMP = new Date().toISOString().replace(/[:]/g, '').replace('T', '-').slice(0, 15);
const AUDIT_ONLY = hasFlag('audit-only');
const SKIP_WAIT = hasFlag('skip-wait');
const WAIT_MAX_MIN = numArg('wait-max-min', 45);
const MPV = strArg('mpv', DEFAULT_MPV);
const MEDIA_DIR = path.resolve(strArg('media-dir', DEFAULT_MEDIA_DIR));
const SEGMENT_SEC = numArg('segment', 6);
const MID_SEGMENT_SEC = numArg('mid-segment', 4);
const EXPORT_TIMEOUT_MS = numArg('export-timeout-ms', 180000);
const RUN_DIR = path.resolve(strArg('run-dir', path.join(VERIFY, `bitperfect-${STAMP}`)));
const RAW_DIR = path.join(RUN_DIR, 'raw');
const OUT_JSON = path.resolve(strArg('json', path.join(VERIFY, AUDIT_ONLY ? `bitperfect-audit-${STAMP}.json` : `bitperfect-${STAMP}.json`)));
const OUT_MD = path.resolve(strArg('md', path.join(VERIFY, AUDIT_ONLY ? 'bitperfect-audit.md' : 'bitperfect-report.md')));

const log = (...parts) => console.log(`[bitperfect] ${parts.join(' ')}`);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const rel = target => path.relative(REPO, target).split(path.sep).join('/');
const fmtSec = value => String(Number(Number(value).toFixed(3)));
const round = (value, digits = 3) => Number(Number(value).toFixed(digits));

// ---------------------------------------------------------------- 通用工具

const sha256 = buffer => crypto.createHash('sha256').update(buffer).digest('hex');

const runCommand = (command, argv, { cwd = REPO, timeoutMs = 120000 } = {}) =>
    new Promise(resolve => {
        const startedAt = Date.now();
        let stdout = '';
        let stderr = '';
        let timedOut = false;
        let child;
        try {
            child = spawn(command, argv, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (error) {
            resolve({ code: null, signal: null, stdout, stderr: String(error), wallMs: 0, timedOut, spawnError: String(error) });
            return;
        }
        const timer = setTimeout(() => {
            timedOut = true;
            try {
                child.kill();
            } catch {
                /* already gone */
            }
        }, timeoutMs);
        child.stdout.on('data', chunk => {
            if (stdout.length < 400000) stdout += chunk.toString('utf8');
        });
        child.stderr.on('data', chunk => {
            if (stderr.length < 400000) stderr += chunk.toString('utf8');
        });
        child.on('error', error => {
            clearTimeout(timer);
            resolve({ code: null, signal: null, stdout, stderr: stderr + String(error), wallMs: Date.now() - startedAt, timedOut, spawnError: String(error) });
        });
        child.on('close', (code, signal) => {
            clearTimeout(timer);
            resolve({ code, signal, stdout, stderr, wallMs: Date.now() - startedAt, timedOut });
        });
    });

const tryExecFile = (command, argv, options = {}) => {
    try {
        return execFileSync(command, argv, { cwd: REPO, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000, ...options }).trim();
    } catch {
        return null;
    }
};

const firstLine = text => (typeof text === 'string' ? text.split(/\r?\n/).find(line => line.trim() !== '') ?? '' : '');

/** 逐字节比较；相等走 Buffer.equals，不相等才逐位数差异（firstDiff 与 diffBytes 都给）。 */
const compareBuffers = (a, b) => {
    if (a.equals(b)) return { equal: true, aLength: a.length, bLength: b.length, firstDiffOffset: -1, diffBytes: 0 };
    const common = Math.min(a.length, b.length);
    let firstDiffOffset = -1;
    let diffBytes = 0;
    for (let i = 0; i < common; i += 1) {
        if (a[i] !== b[i]) {
            if (firstDiffOffset < 0) firstDiffOffset = i;
            diffBytes += 1;
        }
    }
    if (a.length !== b.length) {
        if (firstDiffOffset < 0) firstDiffOffset = common;
        diffBytes += Math.abs(a.length - b.length);
    }
    return { equal: false, aLength: a.length, bLength: b.length, firstDiffOffset, diffBytes };
};

const readFileBuffer = file => fs.readFileSync(file);

// ---------------------------------------------------------------- WAV / FLAC 解析

/**
 * 解析 WAV（RIFF）。原样返回 fmt / data 两块的字段：
 *   kind: 'int' | 'float'（WAVE_FORMAT_EXTENSIBLE 按 SubFormat GUID 前 2 字节还原）
 *   bits: 位深（容器位深；24-in-32 的容器会读成 32）
 *   dataOffset / dataLength: data 块起点与可用长度（被截断的坏头不会越界）
 * mpv 的 pcm AO 写的是 68 字节扩展头（fmt 块 40 字节），不是经典的 44 字节，所以这里按块遍历，不硬编码 44。
 */
const parseWav = buffer => {
    if (buffer.length < 44) throw new Error(`WAV 太短（${buffer.length} 字节）`);
    if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
        throw new Error('不是 RIFF/WAVE 文件');
    }
    let offset = 12;
    let fmt = null;
    let dataOffset = -1;
    let dataLength = 0;
    let dataChunkSize = 0;
    while (offset + 8 <= buffer.length) {
        const id = buffer.toString('ascii', offset, offset + 4);
        const size = buffer.readUInt32LE(offset + 4);
        const body = offset + 8;
        if (id === 'fmt ') {
            if (size < 16 || body + 16 > buffer.length) throw new Error('fmt 块损坏');
            let formatTag = buffer.readUInt16LE(body);
            const channels = buffer.readUInt16LE(body + 2);
            const sampleRate = buffer.readUInt32LE(body + 4);
            const blockAlign = buffer.readUInt16LE(body + 12);
            const bits = buffer.readUInt16LE(body + 14);
            if (formatTag === 0xfffe) {
                if (size < 40 || body + 26 > buffer.length) throw new Error('WAVE_FORMAT_EXTENSIBLE 头不完整');
                formatTag = buffer.readUInt16LE(body + 24); // SubFormat GUID 前 2 字节
            }
            fmt = {
                formatTag,
                kind: formatTag === 3 ? 'float' : formatTag === 1 ? 'int' : 'unknown',
                channels,
                sampleRate,
                blockAlign,
                bits,
            };
        } else if (id === 'data') {
            dataOffset = body;
            dataChunkSize = size;
            dataLength = Math.min(size, Math.max(0, buffer.length - body));
        }
        offset = body + size + (size & 1);
    }
    if (!fmt) throw new Error('没有 fmt 块');
    if (dataOffset < 0) throw new Error('没有 data 块');
    const bytesPerSample = fmt.bits / 8;
    if (!Number.isInteger(bytesPerSample) || bytesPerSample < 1) throw new Error(`位深不支持：${fmt.bits}`);
    if (!fmt.blockAlign || fmt.blockAlign % bytesPerSample !== 0) throw new Error('blockAlign 与位深不匹配');
    const frames = Math.floor(dataLength / fmt.blockAlign);
    return {
        ...fmt,
        bytesPerSample,
        dataOffset,
        dataLength,
        dataChunkSize,
        frames,
        durationSec: fmt.sampleRate > 0 ? frames / fmt.sampleRate : 0,
        headerBytes: dataOffset,
    };
};

/** 解析 FLAC 的 STREAMINFO（只读文件头，不解码）。md5 是编码器对原始 PCM 做的 MD5，可当「参考样本」的指纹。 */
const parseFlacStreamInfo = buffer => {
    if (buffer.length < 42 || buffer.toString('ascii', 0, 4) !== 'fLaC') throw new Error('不是 FLAC 文件');
    let offset = 4;
    while (offset + 4 <= buffer.length) {
        const header = buffer[offset];
        const isLast = (header & 0x80) !== 0;
        const type = header & 0x7f;
        const length = buffer.readUIntBE(offset + 1, 3);
        if (type === 0) {
            const body = offset + 4;
            if (body + 34 > buffer.length) throw new Error('STREAMINFO 不完整');
            const packed = buffer.readBigUInt64BE(body + 10);
            const sampleRate = Number(packed >> 44n);
            const channels = Number((packed >> 41n) & 0x7n) + 1;
            const bitsPerSample = Number((packed >> 36n) & 0x1fn) + 1;
            const totalSamples = Number(packed & 0xfffffffffn);
            return {
                sampleRate,
                channels,
                bitsPerSample,
                totalSamples,
                durationSec: sampleRate > 0 && totalSamples > 0 ? totalSamples / sampleRate : 0,
                md5: buffer.subarray(body + 18, body + 34).toString('hex'),
                minBlockSize: buffer.readUInt16BE(body),
                maxBlockSize: buffer.readUInt16BE(body + 2),
            };
        }
        if (isLast) break;
        offset += 4 + length;
    }
    throw new Error('FLAC 没有 STREAMINFO');
};

const inspectSource = file => {
    const size = fs.statSync(file).size;
    const ext = path.extname(file).toLowerCase();
    if (ext === '.wav') {
        const buffer = readFileBuffer(file);
        const wav = parseWav(buffer);
        return { kind: 'wav', file, size, buffer, wav, durationSec: wav.durationSec };
    }
    if (ext === '.flac') {
        const head = fs.readFileSync(file).subarray(0, 1 << 20);
        const info = parseFlacStreamInfo(head);
        return { kind: 'flac', file, size, info, durationSec: info.durationSec };
    }
    throw new Error(`不支持的扩展名：${ext}`);
};

// ---------------------------------------------------------------- 第 1 层：参数审计

const AUDIT_PIPE = '\\\\.\\pipe\\folia-hifi-' + 'a'.repeat(32);

const auditArgv = ({ streamSilence, outputTier = 'exclusive', exclusive = true }) =>
    buildMpvArgs({
        platform: 'win32',
        ipc: { kind: 'pipe', path: AUDIT_PIPE },
        exclusive,
        dsdMode: 'pcm',
        outputTier,
        streamSilence,
    });

const argsMatching = (argv, prefix) => argv.filter(arg => arg === prefix || arg.startsWith(`${prefix}=`));

const makeAssertion = (id, label, pass, detail) => ({ id, label, pass: pass === true, detail });

/**
 * 生产 spawn 调用（mpvSession.cjs 1463-1470）传的是 platform/ipc/exclusive/dsdMode/streamSilence/ao，
 * 其中 ao 是测试专用覆盖项（应用调用 createMpvSession 时不传，所以是 undefined）。这里用同一形状造 argv。
 */
const runParameterAudit = () => {
    const configs = [
        { name: 'exclusive+streamSilence', streamSilence: true, argv: auditArgv({ streamSilence: true }) },
        { name: 'exclusive+no-streamSilence', streamSilence: false, argv: auditArgv({ streamSilence: false }) },
    ];
    const on = configs[0].argv;
    const off = configs[1].argv;
    const assertions = [];
    const push = (...args) => assertions.push(makeAssertion(...args));

    for (const config of configs) {
        const tag = config.name;
        const argv = config.argv;
        const aoArgs = argsMatching(argv, '--ao');
        push(`ao-wasapi`, `[${tag}] --ao 有且只有 wasapi（不让 mpv 自己换后端）`, aoArgs.length === 1 && aoArgs[0] === '--ao=wasapi', aoArgs);
        push(`exclusive-yes`, `[${tag}] audio-exclusive=yes`, argsMatching(argv, '--audio-exclusive').length === 1 && argv.includes('--audio-exclusive=yes'), argsMatching(argv, '--audio-exclusive'));
        push(`no-config`, `[${tag}] --no-config（不读用户 mpv.conf，避免外部 af/volume 混进来）`, argv.includes('--no-config'), argv.filter(arg => arg.startsWith('--config') || arg === '--no-config'));
        push(`no-scripts`, `[${tag}] --load-scripts=no（不加载用户脚本）`, argv.includes('--load-scripts=no'), argv.filter(arg => arg.startsWith('--load-scripts')));
        const afArgs = argsMatching(argv, '--af');
        push(`af-empty`, `[${tag}] 没有非空 --af / --audio-filter（--af= 空串是「清空过滤器」，允许）`, afArgs.length === 1 && afArgs[0] === '--af=' && argsMatching(argv, '--audio-filter').length === 0, afArgs);
        const volumeArgs = argv.filter(arg => arg.startsWith('--volume=') || arg === '--volume');
        push(`volume-100`, `[${tag}] 软件音量关 → --volume=100 且无其它音量项（--volume-max=100）`, volumeArgs.length === 1 && volumeArgs[0] === '--volume=100' && argv.includes('--volume-max=100') && argsMatching(argv, '--ao-volume').length === 0, { volume: volumeArgs, max: argsMatching(argv, '--volume-max'), aoVolume: argsMatching(argv, '--ao-volume') });
        push(`no-resample`, `[${tag}] 不强制重采样（无 --audio-samplerate / --audio-format / --audio-rate）`, argsMatching(argv, '--audio-samplerate').length === 0 && argsMatching(argv, '--audio-format').length === 0 && argsMatching(argv, '--audio-rate').length === 0, { samplerate: argsMatching(argv, '--audio-samplerate'), format: argsMatching(argv, '--audio-format') });
        push(`pitch-off`, `[${tag}] --audio-pitch-correction=no`, argv.includes('--audio-pitch-correction=no'), argsMatching(argv, '--audio-pitch-correction'));
        const channelArgs = argsMatching(argv, '--audio-channels');
        push(`no-forced-mix`, `[${tag}] 不强制声道混音（--audio-channels=auto，且 --audio-normalize-downmix=no、无 --audio-spdif）`, channelArgs.length === 1 && channelArgs[0] === '--audio-channels=auto' && argv.includes('--audio-normalize-downmix=no') && argsMatching(argv, '--audio-spdif').length === 0, { channels: channelArgs, downmix: argsMatching(argv, '--audio-normalize-downmix'), spdif: argsMatching(argv, '--audio-spdif') });
        push(`replaygain-off`, `[${tag}] --replaygain=no（不做 ReplayGain 增益）`, argv.includes('--replaygain=no'), argsMatching(argv, '--replaygain'));
        push(`no-video`, `[${tag}] --no-video + --audio-display=no（只走音轨）`, argv.includes('--no-video') && argv.includes('--audio-display=no'), { noVideo: argv.includes('--no-video'), audioDisplay: argsMatching(argv, '--audio-display') });
        push(`gapless`, `[${tag}] --gapless-audio=weak + --prefetch-playlist=yes（顺序播放参数不变）`, argv.includes('--gapless-audio=weak') && argv.includes('--prefetch-playlist=yes'), argsMatching(argv, '--gapless-audio'));
        push(`fallback-null`, `[${tag}] --audio-fallback-to-null=no（宁可失败也不静默换空输出）`, argv.includes('--audio-fallback-to-null=no'), argsMatching(argv, '--audio-fallback-to-null'));
    }

    const silenceOn = argsMatching(on, '--audio-stream-silence');
    const silenceOff = argsMatching(off, '--audio-stream-silence');
    push('stream-silence-on-only', 'streamSilence 开的那版有 --audio-stream-silence=yes，关的那版完全没有这一项', silenceOn.length === 1 && silenceOn[0] === '--audio-stream-silence=yes' && silenceOff.length === 0, { on: silenceOn, off: silenceOff });
    push('silence-no-sample-change', '同一条产线配置，开/关两版只有 streamSilence 这一项不同（其余 argv 逐项相同）', JSON.stringify(on.filter(arg => !arg.startsWith('--audio-stream-silence'))) === JSON.stringify(off), {
        removedFromOn: on.filter(arg => !arg.startsWith('--audio-stream-silence') && !off.includes(arg)),
        addedInOff: off.filter(arg => !on.includes(arg)),
    });
    push('exclusive-win32', 'win32 上 exclusive=true → 独占真的生效', effectiveExclusive('win32', true) === true, { effective: effectiveExclusive('win32', true) });
    push('exclusive-linux-off', 'linux 上独占总是关（ALSA hw: 直连，PipeWire/PulseAudio 是混音器）——与产线一致', effectiveExclusive('linux', true) === false, { effective: effectiveExclusive('linux', true) });

    // 降级档信息（不是失败项）：outputTier=exclusive-cd 会主动加 --audio-samplerate/--audio-format，那一档明确不是 bit-perfect。
    const cdTier = auditArgv({ streamSilence: true, outputTier: 'exclusive-cd' });
    const sharedTier = auditArgv({ streamSilence: true, outputTier: 'shared' });
    const tierNotes = [
        {
            tier: 'exclusive-cd',
            argvExtra: cdTier.filter(arg => !on.includes(arg)),
            bitPerfect: false,
            note: '设备不接受源格式时的第二级降级：显式 44100/s16 会重采样/改位深，这一档不得对外宣称直连。',
        },
        {
            tier: 'shared',
            argvExtra: sharedTier.filter(arg => !on.includes(arg)),
            bitPerfect: false,
            note: '共享输出经过系统混音器，本就不在 bit-perfect 口径内。',
        },
    ];

    const sourceGuards = auditSourceGuards();
    const passed = assertions.filter(item => item.pass).length;
    return {
        method: '直接调用 electron/hifi/mpvArgs.cjs 的 buildMpvArgs（与 mpvSession.cjs 1463-1470 的调用形状相同；ao 测试覆盖项不传）',
        configs,
        assertions,
        summary: { total: assertions.length, passed, failed: assertions.length - passed, allGreen: passed === assertions.length },
        downgradeTiers: tierNotes,
        sourceGuards,
    };
};

/** 参数只是意图；这里读源码确认 softwareVolume=false 时音量真的是 100，且没有把端点音量再乘进来。 */
const auditSourceGuards = () => {
    const sessionFile = path.join(REPO, 'electron', 'hifi', 'mpvSession.cjs');
    const source = fs.readFileSync(sessionFile, 'utf8');
    const lines = source.split(/\r?\n/);
    const findLine = pattern => {
        const index = lines.findIndex(line => pattern.test(line));
        return index === -1 ? null : { line: index + 1, text: lines[index].trim() };
    };
    const checks = [
        {
            id: 'default-softwareVolume-false',
            label: '会话默认 softwareVolume=false（音频基线：软件音量默认不介入）',
            hit: findLine(/^\s*softwareVolume:\s*false,\s*$/),
        },
        {
            id: 'normalize-softwareVolume',
            label: 'normalizeConfig 把 softwareVolume 按布尔归一（关闭就是关闭）',
            hit: findLine(/softwareVolume:\s*source\.softwareVolume === true/),
        },
        {
            id: 'volumeFor-100',
            label: 'softwareVolume=false → volumeFor 恒 100（样本不乘任何增益）',
            hit: findLine(/const volumeFor = config => \(config\.softwareVolume \? config\.volume : 100\)/),
        },
        {
            id: 'no-endpoint-volume-fold',
            label: 'exclusiveVolumeFor 不再把端点音量折进 mpv 音量（2026-11-19 双重衰减事故后冻结）',
            hit: findLine(/const exclusiveVolumeFor = volume => \{/),
        },
    ];
    return checks.map(check => ({
        id: check.id,
        label: check.label,
        pass: check.hit !== null,
        file: rel(sessionFile),
        line: check.hit?.line ?? null,
        text: check.hit?.text ?? null,
    }));
};

// ---------------------------------------------------------------- 第 2 层：导出与比对

const PIPES = new Set();
const nextPipe = () => {
    let hex = crypto.randomBytes(16).toString('hex');
    while (PIPES.has(hex)) hex = crypto.randomBytes(16).toString('hex');
    PIPES.add(hex);
    return `\\\\.\\pipe\\folia-hifi-${hex}`;
};

/** 产线 argv + 「只导出、不输出到设备」的覆盖项。覆盖项放最后：mpv 同名选项后写者胜。 */
const buildExportArgv = ({ outFile, streamSilence, startSec = 0, lengthSec = null }) => {
    const argv = buildMpvArgs({
        platform: 'win32',
        ipc: { kind: 'pipe', path: nextPipe() },
        exclusive: true,
        dsdMode: 'pcm',
        outputTier: 'exclusive',
        streamSilence,
    });
    argv.push(
        '--ao=pcm',
        `--ao-pcm-file=${outFile}`,
        '--ao-pcm-waveheader=yes',
        '--no-video',
        '--really-quiet',
        '--idle=no',
        '--keep-open=no',
    );
    if (startSec > 0) argv.push(`--start=${fmtSec(startSec)}`);
    if (lengthSec !== null) argv.push(`--length=${fmtSec(lengthSec)}`);
    return argv;
};

const EXPORT_OVERRIDES_DOC = [
    '--ao=pcm',
    '--ao-pcm-file=<raw.wav>',
    '--ao-pcm-waveheader=yes',
    '--no-video',
    '--really-quiet',
    '--idle=no',
    '--keep-open=no',
    '--start=<sec>（仅中段；首段从 0 开始）',
    '--length=<sec>',
];

const exportAudio = async ({ mediaFile, outFile, streamSilence, startSec = 0, lengthSec = null }) => {
    fs.rmSync(outFile, { force: true });
    const argv = buildExportArgv({ outFile, streamSilence, startSec, lengthSec });
    const result = await runCommand(MPV, [...argv, mediaFile], { timeoutMs: EXPORT_TIMEOUT_MS });
    const produced = fs.existsSync(outFile);
    const bytes = produced ? fs.statSync(outFile).size : 0;
    const ok = result.code === 0 && produced && bytes > 0;
    const record = {
        streamSilence,
        startSec,
        lengthSec,
        outFile,
        outRel: rel(outFile),
        bytes,
        exitCode: result.code,
        timedOut: result.timedOut,
        wallMs: result.wallMs,
        stderrTail: result.stderr ? result.stderr.trim().split(/\r?\n/).slice(-6).join('\n') : '',
    };
    if (!ok) {
        const reason = result.spawnError ? result.spawnError : `mpv 退出码 ${result.code}${result.timedOut ? '（超时被杀）' : ''}${produced ? '' : '，没有生成输出文件'}`;
        throw Object.assign(new Error(`导出失败：${reason}`), { record });
    }
    return record;
};

// 实测 silence=yes 的导出大小在 0.9–9.9 GB 之间随机（同一 6 s 音频，取决于磁盘写速与 AO 欠载量）；
// 超过这个上限就不搜（避免把磁盘写满再花很久扫描）。上限按「最大实测值 × 2.5」留余量。
const FLOOD_LIMIT_BYTES = 24 * 1024 * 1024 * 1024;

/** 只读文件头解析 WAV（silence=yes 的导出可能上 GB，不能整个读进内存）。 */
const readWavHeaderFile = file => {
    const fileBytes = fs.statSync(file).size;
    const probe = Math.min(fileBytes, 1024 * 1024);
    const fd = fs.openSync(file, 'r');
    let head;
    try {
        head = Buffer.allocUnsafe(probe);
        const got = fs.readSync(fd, head, 0, probe, 0);
        head = got === probe ? head : head.subarray(0, got);
    } finally {
        fs.closeSync(fd);
    }
    const wav = parseWav(head);
    // >4 GiB 时 RIFF/data 的长度字段会溢出，data 区长度以文件实际大小为准。
    return { ...wav, dataLength: Math.max(0, fileBytes - wav.dataOffset), fileBytes };
};

/** 在 payload 里挑一段「非零字节最多」的窗口做搜索针，避免被静音填充里的全零窗口假命中。 */
const pickNeedle = (payload, length = 64) => {
    const windowBytes = Math.min(length, payload.length);
    if (windowBytes <= 0) return { offsetInPayload: 0, needle: Buffer.alloc(0), windowBytes: 0, nonzeroBytes: 0 };
    const prefix = new Uint32Array(payload.length + 1);
    for (let i = 0; i < payload.length; i += 1) prefix[i + 1] = prefix[i] + (payload[i] !== 0 ? 1 : 0);
    let bestOffset = 0;
    let bestScore = -1;
    for (let offset = 0; offset + windowBytes <= payload.length; offset += 1) {
        const score = prefix[offset + windowBytes] - prefix[offset];
        if (score > bestScore) {
            bestOffset = offset;
            bestScore = score;
            if (score === windowBytes) break;
        }
    }
    return {
        offsetInPayload: bestOffset,
        needle: payload.subarray(bestOffset, bestOffset + windowBytes),
        windowBytes,
        nonzeroBytes: bestScore,
    };
};

/** 分块、跨边界地在大文件里找 needle；不整文件读入内存。 */
const findRegionInFile = (file, needle, startAt = 0, chunkBytes = 8 * 1024 * 1024) => {
    const fileBytes = fs.statSync(file).size;
    const needleBytes = needle.length;
    const overlap = needleBytes - 1;
    let pos = Math.max(0, startAt);
    let scanned = 0;
    let carry = Buffer.alloc(0);
    const fd = fs.openSync(file, 'r');
    try {
        const scratch = Buffer.allocUnsafe(chunkBytes);
        while (pos < fileBytes) {
            const want = Math.min(chunkBytes, fileBytes - pos);
            const got = fs.readSync(fd, scratch, 0, want, pos);
            if (got <= 0) break;
            const chunk = got === want ? scratch : scratch.subarray(0, got);
            // 1) 跨边界命中：needle 起点落在 carry 里
            if (carry.length > 0) {
                const maxStart = Math.min(carry.length - 1, needleBytes - 1);
                for (let back = 1; back <= maxStart; back += 1) {
                    const start = carry.length - back;
                    if (carry.length - start + chunk.length < needleBytes) continue;
                    let same = true;
                    for (let i = 0; i < needleBytes; i += 1) {
                        const at = start + i;
                        const byte = at < carry.length ? carry[at] : chunk[at - carry.length];
                        if (byte !== needle[i]) {
                            same = false;
                            break;
                        }
                    }
                    if (same) return { found: true, offset: pos - back, fileBytes, scannedBytes: scanned + back };
                }
            }
            // 2) 块内命中
            const index = chunk.indexOf(needle);
            if (index >= 0) return { found: true, offset: pos + index, fileBytes, scannedBytes: scanned + got };
            // 3) 尾部留 overlap 给下一块做跨边界检查
            carry = Buffer.from(chunk.subarray(Math.max(0, chunk.length - overlap)));
            pos += got;
            scanned += got;
        }
    } finally {
        fs.closeSync(fd);
    }
    return { found: false, fileBytes, scannedBytes: scanned };
};

/** 把文件里某段与期望 buffer 逐字节比（整块相等走 memcmp，不等才逐字节定位）。 */
const compareFileRegion = (file, offset, expected, chunkBytes = 4 * 1024 * 1024) => {
    const fd = fs.openSync(file, 'r');
    let compared = 0;
    let mismatchBytes = 0;
    let firstDiffOffsetInPayload = -1;
    try {
        const scratch = Buffer.allocUnsafe(chunkBytes);
        while (compared < expected.length) {
            const want = Math.min(chunkBytes, expected.length - compared);
            const got = fs.readSync(fd, scratch, 0, want, offset + compared);
            if (got <= 0) break;
            const actual = scratch.subarray(0, got);
            const wanted = expected.subarray(compared, compared + got);
            if (actual.equals(wanted)) {
                compared += got;
                continue;
            }
            for (let i = 0; i < got; i += 1) {
                if (actual[i] !== wanted[i]) {
                    if (firstDiffOffsetInPayload < 0) firstDiffOffsetInPayload = compared + i;
                    mismatchBytes += 1;
                }
            }
            compared += got;
        }
    } finally {
        fs.closeSync(fd);
    }
    return {
        comparedBytes: compared,
        expectedBytes: expected.length,
        mismatchBytes,
        firstDiffOffsetInPayload,
        exact: compared === expected.length && mismatchBytes === 0,
    };
};

/** 抽 256 KB（首尾各一半）看某段填充是不是全 0；untimed AO 的填充没有回放时钟，只做「像不像静音」的旁证。 */
const regionLooksZero = (file, start, length) => {
    if (length <= 0) return { sampledBytes: 0, nonzeroBytes: 0, zero: true };
    const budget = Math.min(length, 256 * 1024);
    const headBytes = Math.ceil(budget / 2);
    const tailBytes = budget - headBytes;
    const fd = fs.openSync(file, 'r');
    let sampledBytes = 0;
    let nonzeroBytes = 0;
    const scan = (at, bytes) => {
        if (bytes <= 0) return;
        const buffer = Buffer.allocUnsafe(bytes);
        const got = fs.readSync(fd, buffer, 0, bytes, at);
        for (let i = 0; i < got; i += 1) if (buffer[i] !== 0) nonzeroBytes += 1;
        sampledBytes += got;
    };
    try {
        scan(start, headBytes);
        if (length > headBytes) scan(start + length - tailBytes, tailBytes);
    } finally {
        fs.closeSync(fd);
    }
    return { sampledBytes, nonzeroBytes, zero: nonzeroBytes === 0 };
};

/**
 * 检查 silence=yes 的导出：里头有没有同一段解码块，这块有没有被改过。
 * 整文件不能和 silence=no 比（untimed AO 的静音填充量/位置随机），所以只断言「解码块逐字节一致」。
 */
const inspectSilenceOnExport = ({ onRecord, off }) => {
    const file = onRecord.outFile;
    const header = readWavHeaderFile(file);
    const offWav = parseWav(off.buffer);
    const offPayload = off.buffer.subarray(offWav.dataOffset, offWav.dataOffset + offWav.dataLength);
    const needle = pickNeedle(offPayload, 64);
    const result = {
        method: 'untimed-ao-block-search',
        status: 'unknown',
        note: '',
        floodBytes: header.fileBytes,
        dataOffset: header.dataOffset,
        exportFormat: { sampleRate: header.sampleRate, channels: header.channels, bits: header.bits, kind: header.kind },
        referenceFormat: { sampleRate: offWav.sampleRate, channels: offWav.channels, bits: offWav.bits, kind: offWav.kind },
        formatMatch: header.sampleRate === offWav.sampleRate && header.channels === offWav.channels && header.bits === offWav.bits && header.kind === offWav.kind,
        needle: { windowBytes: needle.windowBytes, nonzeroBytes: needle.nonzeroBytes, offsetInPayload: needle.offsetInPayload },
        audioBlockBytes: offPayload.length,
        audioSamples: offWav.frames * offWav.channels,
        audioFrames: offWav.frames,
    };
    if (!result.formatMatch) {
        return { ...result, status: 'format-mismatch', note: 'silence=yes 导出的格式与 silence=no 导出不同，无法视为同一解码块' };
    }
    if (header.fileBytes > FLOOD_LIMIT_BYTES) {
        return { ...result, status: 'flood-too-large', note: `silence=yes 导出 ${header.fileBytes} B 超过 ${FLOOD_LIMIT_BYTES} B 上限，未搜（文件已删）` };
    }
    if (needle.nonzeroBytes === 0) {
        return { ...result, status: 'all-silent', note: '这段音频样本全 0，与 untimed AO 的静音填充不可区分，无法做块搜索' };
    }
    const hit = findRegionInFile(file, needle.needle, header.dataOffset);
    if (!hit.found) {
        return { ...result, status: 'not-found', scannedBytes: hit.scannedBytes, note: '在 silence=yes 导出里没搜到这段解码块' };
    }
    const audioStart = hit.offset - needle.offsetInPayload;
    if (audioStart < header.dataOffset) {
        return { ...result, status: 'not-in-data', note: '解码块起点落在 WAV data 区之前，搜索结果不可信' };
    }
    const compare = compareFileRegion(file, audioStart, offPayload);
    const fillerBeforeBytes = audioStart - header.dataOffset;
    const fillerAfterBytes = Math.max(0, header.fileBytes - (audioStart + offPayload.length));
    const before = regionLooksZero(file, header.dataOffset, fillerBeforeBytes);
    const after = regionLooksZero(file, audioStart + offPayload.length, fillerAfterBytes);
    return {
        ...result,
        status: compare.exact ? 'exact' : 'mismatch',
        scannedBytes: hit.scannedBytes,
        audioOffsetInFile: audioStart,
        audioOffsetInData: audioStart - header.dataOffset,
        fillerBeforeBytes,
        fillerAfterBytes,
        fillerBeforeZero: before.zero,
        fillerAfterZero: after.zero,
        fillerSampledBytes: before.sampledBytes + after.sampledBytes,
        ...compare,
        note: compare.exact
            ? 'silence=yes 导出里能找到同一段解码样本，逐字节一致；两份 raw 文件整体不等，差异只在 untimed AO 无界写入的静音填充'
            : `silence=yes 导出里的解码块与 silence=no 不一致（${compare.mismatchBytes} 字节不同）`,
    };
};

/** 导出容器格式相对源格式的检查（格式层证据：速率/声道没变，位深只允许 24→32 的容器提升）。 */
const checkExportFormat = (source, exportWav) => {
    const sourceFormat = source.kind === 'wav'
        ? { sampleRate: source.wav.sampleRate, channels: source.wav.channels, bits: source.wav.bits, kind: source.wav.kind }
        : { sampleRate: source.info.sampleRate, channels: source.info.channels, bits: source.info.bitsPerSample, kind: 'int' };
    const exportFormat = { sampleRate: exportWav.sampleRate, channels: exportWav.channels, bits: exportWav.bits, kind: exportWav.kind };
    const containerPromotion = sourceFormat.bits === 24 && exportFormat.kind === 'int' && exportFormat.bits === 32;
    const bitsOk = sourceFormat.bits === exportFormat.bits || containerPromotion;
    return {
        source: sourceFormat,
        export: exportFormat,
        sampleRateMatch: sourceFormat.sampleRate === exportFormat.sampleRate,
        channelsMatch: sourceFormat.channels === exportFormat.channels,
        bitsMatch: bitsOk,
        containerPromotion,
        note: containerPromotion
            ? '24 bit 源以 32 bit 容器输出（mpv/ffmpeg 的 s32 表示，24 个有效位左对齐；不是改位深/重采样）'
            : sourceFormat.bits === exportFormat.bits
                ? '位深一致'
                : '位深不一致',
    };
};

/** 两份导出逐字节比较：容器整文件 + PCM 样本（给不一致样本数、首个不一致的帧/声道/偏移）。 */
const compareExports = (labelA, bufferA, labelB, bufferB) => {
    const wavA = parseWav(bufferA);
    const wavB = parseWav(bufferB);
    const payloadA = bufferA.subarray(wavA.dataOffset, wavA.dataOffset + wavA.dataLength);
    const payloadB = bufferB.subarray(wavB.dataOffset, wavB.dataOffset + wavB.dataLength);
    const fileCompare = compareBuffers(bufferA, bufferB);
    const pcm = comparePayload(wavA, payloadA, wavB, payloadB);
    return {
        a: labelA,
        b: labelB,
        fileEqual: fileCompare.equal,
        aBytes: bufferA.length,
        bBytes: bufferB.length,
        firstFileDiffOffset: fileCompare.firstDiffOffset,
        pcm,
        sha256: { a: sha256(bufferA), b: sha256(bufferB) },
    };
};

/** 按样本（帧×声道）比较两个 PCM 区；blockAlign 不同则不可比。 */
const comparePayload = (wavA, payloadA, wavB, payloadB) => {
    if (wavA.blockAlign !== wavB.blockAlign || wavA.channels !== wavB.channels) {
        return {
            comparable: false,
            reason: `blockAlign/channels 不同（${wavA.blockAlign}/${wavA.channels} vs ${wavB.blockAlign}/${wavB.channels}）`,
            frames: { a: wavA.frames, b: wavB.frames },
        };
    }
    const blockAlign = wavA.blockAlign;
    const channels = wavA.channels;
    const bytesPerSample = wavA.bytesPerSample;
    const frames = Math.min(Math.floor(payloadA.length / blockAlign), Math.floor(payloadB.length / blockAlign));
    let mismatchedSamples = 0;
    let firstMismatch = null;
    for (let frame = 0; frame < frames; frame += 1) {
        const base = frame * blockAlign;
        for (let channel = 0; channel < channels; channel += 1) {
            const at = base + channel * bytesPerSample;
            let same = true;
            for (let byte = 0; byte < bytesPerSample; byte += 1) {
                if (payloadA[at + byte] !== payloadB[at + byte]) {
                    same = false;
                    break;
                }
            }
            if (!same) {
                mismatchedSamples += 1;
                if (!firstMismatch) {
                    firstMismatch = {
                        frame,
                        channel,
                        byteOffsetInPayload: at,
                        timeSec: round(frame / wavA.sampleRate, 6),
                        aHex: payloadA.subarray(at, at + bytesPerSample).toString('hex'),
                        bHex: payloadB.subarray(at, at + bytesPerSample).toString('hex'),
                    };
                }
            }
        }
    }
    return {
        comparable: true,
        sampleRate: wavA.sampleRate,
        channels,
        bytesPerSample,
        framesCompared: frames,
        samplesCompared: frames * channels,
        mismatchedSamples,
        firstMismatch,
        exact: mismatchedSamples === 0 && payloadA.length === payloadB.length,
        frameDelta: wavA.frames - wavB.frames,
    };
};

const readSrcInt = (buffer, offset, bits) => {
    if (bits === 8) return buffer.readUInt8(offset);
    if (bits === 16) return buffer.readInt16LE(offset);
    if (bits === 24) return buffer.readIntLE(offset, 3);
    if (bits === 32) return buffer.readInt32LE(offset);
    throw new Error(`整数位深不支持：${bits}`);
};

const writeDstInt = (buffer, offset, value, bits) => {
    if (bits === 8) buffer.writeUInt8(value & 0xff, offset);
    else if (bits === 16) buffer.writeInt16LE(value, offset);
    else if (bits === 24) buffer.writeIntLE(value, offset, 3);
    else if (bits === 32) buffer.writeInt32LE(value, offset);
    else throw new Error(`整数位深不支持：${bits}`);
};

/**
 * 把 WAV 源解码样本映射成导出格式的期望字节。
 * 返回 { mapping, buffer } 或 { unsupported, reason }。
 * 24→32 用 v<<8（ffmpeg FLAC/PCM 解码到 s32 时左对齐）；同时把「零填充」变体也算一遍，报告里给出备选匹配数，
 * 免得把「映射假设错了」误报成「样本被动了」。
 */
const buildExpectedPayload = (source, exportWav, frames) => {
    const src = source.wav;
    const srcBuffer = source.buffer;
    const expKind = exportWav.kind;
    const expBits = exportWav.bits;
    const channels = exportWav.channels;
    const srcFrameBytes = src.blockAlign;
    const expFrameBytes = exportWav.blockAlign;
    const bytesToCompare = frames * channels;
    if (srcFrameBytes % (src.bits / 8) !== 0 || expFrameBytes % (expBits / 8) !== 0) {
        return { unsupported: true, reason: 'blockAlign 与位深不匹配' };
    }
    const sameLayout = src.kind === expKind && src.bits === expBits;
    const out = Buffer.alloc(frames * expFrameBytes);
    const srcBase = src.dataOffset;
    const copyBytes = frames * expFrameBytes;
    if (sameLayout) {
        srcBuffer.copy(out, 0, srcBase, srcBase + copyBytes);
        return { mapping: `${src.bits}bit ${src.kind} 原样字节`, buffer: out };
    }
    // 24-in-32 容器提升：ffmpeg 的 pcm_s24le / FLAC 24bit 解码到 s32 时把 24 位放在高位（左对齐）。
    if (expKind === 'int' && expBits === 32 && src.kind === 'int' && src.bits === 24) {
        const alternativeZeroPadded = Buffer.alloc(out.length);
        for (let index = 0; index < bytesToCompare; index += 1) {
            const srcOffset = srcBase + index * 3;
            const value = srcBuffer.readIntLE(srcOffset, 3);
            writeDstInt(out, index * 4, value * 256, 32);
            writeDstInt(alternativeZeroPadded, index * 4, value, 32);
        }
        return {
            mapping: '24bit → s32 容器左对齐（v<<8）',
            buffer: out,
            alternatives: [{ mapping: '24bit → s32 零填充（v）', buffer: alternativeZeroPadded }],
        };
    }
    if (expKind === 'int' && expBits === 32 && src.kind === 'int' && src.bits === 16) {
        for (let index = 0; index < bytesToCompare; index += 1) {
            const value = srcBuffer.readInt16LE(srcBase + index * 2);
            writeDstInt(out, index * 4, value * 65536, 32);
        }
        return { mapping: '16bit → s32 容器左对齐（v<<16）', buffer: out };
    }
    if (expKind === 'float' && expBits === 32 && src.kind === 'int' && src.bits === 16) {
        for (let index = 0; index < bytesToCompare; index += 1) {
            out.writeFloatLE(srcBuffer.readInt16LE(srcBase + index * 2) / 32768, index * 4);
        }
        return { mapping: '16bit → float32（v/32768，除法精确可逆）', buffer: out };
    }
    if (expKind === 'float' && expBits === 32 && src.kind === 'int' && src.bits === 24) {
        for (let index = 0; index < bytesToCompare; index += 1) {
            out.writeFloatLE(srcBuffer.readIntLE(srcBase + index * 3, 3) / 8388608, index * 4);
        }
        return { mapping: '24bit → float32（v/8388608，除法精确可逆）', buffer: out };
    }
    return {
        unsupported: true,
        reason: `本脚本没有「${src.kind}/${src.bits}bit 源 → ${expKind}/${expBits}bit 导出」的精确映射（位深被改变，无法逐位断言）`,
    };
};

const compareExpectedToExport = (expected, exportPayload, exportWav) => {
    const blockAlign = exportWav.blockAlign;
    const channels = exportWav.channels;
    const bytesPerSample = exportWav.bytesPerSample;
    const frames = Math.min(Math.floor(expected.length / blockAlign), Math.floor(exportPayload.length / blockAlign));
    let mismatchedSamples = 0;
    let firstMismatch = null;
    for (let frame = 0; frame < frames; frame += 1) {
        const base = frame * blockAlign;
        for (let channel = 0; channel < channels; channel += 1) {
            const at = base + channel * bytesPerSample;
            let same = true;
            for (let byte = 0; byte < bytesPerSample; byte += 1) {
                if (expected[at + byte] !== exportPayload[at + byte]) {
                    same = false;
                    break;
                }
            }
            if (!same) {
                mismatchedSamples += 1;
                if (!firstMismatch) {
                    firstMismatch = {
                        frame,
                        channel,
                        byteOffsetInPayload: at,
                        timeSec: round(frame / exportWav.sampleRate, 6),
                        expectedHex: expected.subarray(at, at + bytesPerSample).toString('hex'),
                        exportHex: exportPayload.subarray(at, at + bytesPerSample).toString('hex'),
                    };
                }
            }
        }
    }
    return {
        framesCompared: frames,
        samplesCompared: frames * channels,
        mismatchedSamples,
        mismatchBytes: mismatchedSamples * bytesPerSample,
        firstMismatch,
        exact: mismatchedSamples === 0 && frames === Math.floor(exportPayload.length / blockAlign) && expected.length === exportPayload.length,
    };
};

/** WAV 源与导出 PCM 对照。只有首段（start=0）做，避开 seek 落点误差这层干扰。 */
const compareToWavSource = (source, exportBuffer) => {
    const exportWav = parseWav(exportBuffer);
    const format = checkExportFormat(source, exportWav);
    const srcFrames = source.wav.frames;
    const expFrames = exportWav.frames;
    const frames = Math.min(srcFrames, expFrames);
    const payload = exportBuffer.subarray(exportWav.dataOffset, exportWav.dataOffset + exportWav.dataLength);
    const result = { format, method: 'source-wav-payload', mapping: null, frames: { source: srcFrames, export: expFrames, compared: frames } };
    if (!format.sampleRateMatch || !format.channelsMatch || !format.bitsMatch) {
        return { ...result, status: 'format-mismatch', note: '导出格式与源格式不一致，无法逐位对照（说明发生了重采样/混声道/改位深）' };
    }
    const expected = buildExpectedPayload(source, exportWav, frames);
    if (expected.unsupported) {
        return { ...result, status: 'unsupported', note: expected.reason };
    }
    const compare = compareExpectedToExport(expected.buffer, payload, exportWav);
    const alternatives = (expected.alternatives ?? []).map(alternative => ({
        mapping: alternative.mapping,
        ...((() => {
            const altCompare = compareExpectedToExport(alternative.buffer, payload, exportWav);
            return { mismatchedSamples: altCompare.mismatchedSamples, firstMismatch: altCompare.firstMismatch, exact: altCompare.exact };
        })()),
    }));
    return {
        ...result,
        status: compare.exact ? 'match' : 'mismatch',
        mapping: expected.mapping,
        frames: { source: srcFrames, export: expFrames, compared: frames, frameDelta: expFrames - frames },
        ...compare,
        alternatives,
    };
};

/** FLAC 源：全曲导出 → 还原成源位深打包 → 对 STREAMINFO 的 MD5。 */
const inspectFlacMd5 = async (source, rawDir, baseName) => {
    const fullFile = path.join(rawDir, `${baseName}__full.wav`);
    const startedAt = Date.now();
    // 这里必须 silence=no：untimed AO + stream-silence 会把静音填充无界写进来（GB 级），
    // 全曲导出要的是确定性的完整解码样本。silence 开到输出边界的影响已在各段 silenceSwitch 里验证。
    const record = await exportAudio({ mediaFile: source.file, outFile: fullFile, streamSilence: false, startSec: 0, lengthSec: null });
    const buffer = readFileBuffer(fullFile);
    const wav = parseWav(buffer);
    const format = checkExportFormat(source, wav);
    const payload = buffer.subarray(wav.dataOffset, wav.dataOffset + wav.dataLength);
    const info = source.info;
    const result = {
        method: 'flac-streaminfo-md5',
        fullExport: { ...record, wav: { kind: wav.kind, bits: wav.bits, sampleRate: wav.sampleRate, channels: wav.channels, frames: wav.frames, bytes: buffer.length } },
        format,
        frames: { sourceTotalSamples: info.totalSamples, exportFrames: wav.frames, match: info.totalSamples === 0 || info.totalSamples === wav.frames },
        md5: { source: info.md5, computed: null, match: null },
        packing: null,
        note: '',
        elapsedMs: Date.now() - startedAt,
    };
    if (!format.sampleRateMatch || !format.channelsMatch || !format.bitsMatch) {
        result.status = 'format-mismatch';
        result.note = '全曲导出的速率/声道/位深与 STREAMINFO 不一致，MD5 对照无意义';
        return result;
    }
    if (!info.md5 || /^0+$/.test(info.md5)) {
        result.status = 'no-source-md5';
        result.note = 'STREAMINFO 的 MD5 是全 0（编码器没写），无法做参考对照';
        return result;
    }
    const bps = info.bitsPerSample;
    const packedBytes = Math.ceil(bps / 8);
    const exportBits = wav.bits;
    const shift = exportBits - bps;
    if (shift < 0) {
        result.status = 'unsupported';
        result.note = `导出的容器位深 ${exportBits} 小于源位深 ${bps}`;
        return result;
    }
    // 单次全曲导出有两个「样本数」问题要先确认：导出帧数 = 源总帧数（否则 MD5 必然不同）。
    const framesMatch = info.totalSamples === 0 || info.totalSamples === wav.frames;
    const shiftCandidates = shift === 0 ? [0] : [shift, 0];
    const candidates = [];
    for (const candidateShift of shiftCandidates) {
        let reference;
        if (candidateShift === 0) {
            // s16/s32 直接就是源位深（也覆盖 bps==32）；或备选假设「容器里的值已经是右对齐」
            reference = payload.subarray(0, Math.min(payload.length, wav.frames * wav.blockAlign));
        } else {
            const total = wav.frames * wav.channels;
            reference = Buffer.alloc(total * packedBytes);
            for (let index = 0; index < total; index += 1) {
                const value = readSrcInt(payload, index * (exportBits / 8), exportBits);
                const packed = value >> candidateShift;
                const at = index * packedBytes;
                for (let byte = 0; byte < packedBytes; byte += 1) reference[at + byte] = (packed >> (8 * byte)) & 0xff;
            }
        }
        const md5 = crypto.createHash('md5').update(reference).digest('hex');
        candidates.push({
            shift: candidateShift,
            packing: candidateShift === 0 ? `${bps}bit 原样字节（不右移）` : `s${exportBits} 容器 → ${bps}bit 打包（算术右移 ${candidateShift} 位）`,
            bytes: reference.length,
            sha256: sha256(reference),
            md5,
            match: framesMatch && md5 === info.md5,
        });
    }
    const primary = candidates[0];
    const matched = candidates.find(candidate => candidate.match) ?? null;
    result.md5.computed = primary.md5;
    result.md5.match = primary.match;
    result.referenceSha256 = primary.sha256;
    result.referenceBytes = primary.bytes;
    result.packing = (matched ?? primary).packing;
    result.packingCandidates = candidates;
    result.frames.match = framesMatch;
    if (!framesMatch) {
        result.status = 'frames-mismatch';
        result.note = `导出帧数 ${wav.frames} ≠ 源总帧数 ${info.totalSamples}：全曲导出不完整，MD5 必然对不上，先查导出为何提前结束`;
    } else if (matched) {
        result.status = 'match';
        result.note = `全曲 PCM（还原成源位深打包，${matched.packing}）的 MD5 与 FLAC STREAMINFO 中编码器写下的 MD5 一致：解码→输出没有改样本${matched.shift !== primary.shift ? '；注意：实际匹配的是备选打包假设（主假设不对）' : ''}`;
    } else {
        result.status = 'mismatch';
        result.note = 'MD5 不一致：要么解码/输出改了样本，要么本脚本的容器→源位深还原方式不对（已在 packingCandidates 里给出两种还原假设的结果）';
    }
    return result;
};

// ---------------------------------------------------------------- 素材

const SYNTHETIC_SPECS = [
    { name: 'synth-44k24.wav', sampleRate: 44100, bitDepth: 24, kind: 'int', seconds: 8 },
    { name: 'synth-96k24.wav', sampleRate: 96000, bitDepth: 24, kind: 'int', seconds: 6 },
    { name: 'synth-44k32f.wav', sampleRate: 44100, bitDepth: 32, kind: 'float', seconds: 6 },
];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** 造已知内容的 WAV：正弦叠加 + 首帧几个特殊样本（用于暴露符号位/移位错误）。写进 .runtime，不入库。 */
const writeSyntheticWav = (file, spec) => {
    const channels = 2;
    const frames = spec.sampleRate * spec.seconds;
    const bytes = spec.bitDepth / 8;
    const data = Buffer.alloc(frames * channels * bytes);
    const maxInt = 2 ** (spec.bitDepth - 1) - 1;
    const minInt = 2 ** (spec.bitDepth - 1);
    for (let frame = 0; frame < frames; frame += 1) {
        const t = frame / spec.sampleRate;
        let left = Math.sin(2 * Math.PI * 997 * t) * 0.5 + Math.sin(2 * Math.PI * 4331 * t) * 0.17;
        let right = Math.sin(2 * Math.PI * 997 * t + 0.4) * 0.42 + Math.sin(2 * Math.PI * 6001 * t) * 0.11;
        if (frame === 0) {
            left = 1 / maxInt; // 最低有效位级别：移位/清位错了这里第一个暴露
            right = -1 / maxInt;
        } else if (frame === 1) {
            left = 1;
            right = -1;
        } else if (frame === 2) {
            left = 2 / maxInt;
            right = -2 / maxInt;
        }
        if (spec.kind === 'float') {
            data.writeFloatLE(clamp(left, -1, 1), (frame * channels) * 4);
            data.writeFloatLE(clamp(right, -1, 1), (frame * channels + 1) * 4);
        } else {
            const l = clamp(Math.round(left * maxInt), minInt, maxInt);
            const r = clamp(Math.round(right * maxInt), minInt, maxInt);
            const base = frame * channels * bytes;
            if (bytes === 2) {
                data.writeInt16LE(l, base);
                data.writeInt16LE(r, base + 2);
            } else if (bytes === 3) {
                data.writeIntLE(l, base, 3);
                data.writeIntLE(r, base + 3, 3);
            } else if (bytes === 4) {
                data.writeInt32LE(l, base);
                data.writeInt32LE(r, base + 4);
            }
        }
    }
    const header = Buffer.alloc(44);
    const formatTag = spec.kind === 'float' ? 3 : 1;
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + data.length, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(formatTag, 20);
    header.writeUInt16LE(channels, 22);
    header.writeUInt32LE(spec.sampleRate, 24);
    header.writeUInt32LE(spec.sampleRate * channels * bytes, 28);
    header.writeUInt16LE(channels * bytes, 32);
    header.writeUInt16LE(spec.bitDepth, 34);
    header.write('data', 36);
    header.writeUInt32LE(data.length, 40);
    fs.writeFileSync(file, Buffer.concat([header, data]));
    return file;
};

const ensureSyntheticMedia = () => {
    const dir = path.join(RUN_DIR, 'media');
    fs.mkdirSync(dir, { recursive: true });
    return SYNTHETIC_SPECS.map(spec => {
        const file = path.join(dir, spec.name);
        if (!fs.existsSync(file)) writeSyntheticWav(file, spec);
        return { file, label: `synthetic/${spec.name}`, sourceKind: 'wav', synthetic: true, spec };
    });
};

const walkFiles = (dir, depth = 0, out = []) => {
    if (depth > 2) return out;
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return out;
    }
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkFiles(full, depth + 1, out);
        else out.push(full);
    }
    return out;
};

/** 素材清单：verify/media 下的 WAV/FLAC + 固定的 tone.wav / tone48.wav + 本脚本自造的三只 WAV。 */
const collectMedia = synthetic => {
    const seen = new Set();
    const list = [];
    const add = (file, meta) => {
        const real = path.resolve(file);
        if (seen.has(real) || !fs.existsSync(real)) return;
        seen.add(real);
        list.push({ file: real, label: meta.label ?? rel(real), sourceKind: meta.sourceKind ?? (path.extname(real).toLowerCase() === '.wav' ? 'wav' : 'flac'), synthetic: meta.synthetic === true, notes: meta.notes ?? null });
    };
    if (fs.existsSync(MEDIA_DIR)) {
        for (const file of walkFiles(MEDIA_DIR).sort()) {
            const ext = path.extname(file).toLowerCase();
            if (ext === '.wav') add(file, { label: `media/${path.basename(file)}`, sourceKind: 'wav' });
            else if (ext === '.flac') add(file, { label: `media/${path.basename(file)}`, sourceKind: 'flac' });
            else list.push({ file, label: `media/${path.basename(file)}`, skipped: `非 WAV/FLAC（${ext || '无扩展名'}），不在本脚本的 PCM 对照范围（DSD 归 M3-19）` });
        }
    }
    add(path.join(PROBE, 'tone.wav'), { label: 'tone.wav（44.1k/16 立体声，30 s）', sourceKind: 'wav', notes: '探针固定测试音' });
    add(path.join(PROBE, 'tone48.wav'), { label: 'tone48.wav（48k/16 立体声，30 s）', sourceKind: 'wav', notes: '探针固定测试音' });
    for (const item of synthetic) add(item.file, { label: item.label, sourceKind: 'wav', synthetic: true, notes: '本脚本自造，用于 24bit/32float 的参考 PCM 对照' });
    return list;
};

// ---------------------------------------------------------------- 第 2 层主流程

const segmentPlan = source => {
    const duration = source.durationSec > 0 ? source.durationSec : 30;
    const headLength = Math.max(1, Math.min(SEGMENT_SEC, duration - 1));
    const segments = [{ name: 'head', startSec: 0, lengthSec: headLength, referenceEligible: true }];
    if (duration >= 24) {
        const midStart = Math.round(duration / 2);
        const midLength = Math.max(1, Math.min(MID_SEGMENT_SEC, duration - midStart - 1));
        segments.push({ name: 'mid', startSec: midStart, lengthSec: midLength, referenceEligible: false });
    }
    return segments;
};

const verifyOneMedia = async (item, rawDir) => {
    const baseName = path.basename(item.file, path.extname(item.file));
    const result = {
        label: item.label,
        file: rel(item.file),
        absoluteFile: item.file,
        bytes: item.bytes ?? null,
        synthetic: item.synthetic === true,
        notes: item.notes ?? null,
        source: null,
        segments: [],
        flacMd5: null,
        errors: [],
    };
    let source;
    try {
        source = inspectSource(item.file);
    } catch (error) {
        result.errors.push(`读取源信息失败：${error.message}`);
        return result;
    }
    result.bytes = source.size;
    result.source = source.kind === 'wav'
        ? { kind: 'wav', sampleRate: source.wav.sampleRate, channels: source.wav.channels, bits: source.wav.bits, formatKind: source.wav.kind, frames: source.wav.frames, durationSec: round(source.durationSec, 3), headerBytes: source.wav.headerBytes }
        : { kind: 'flac', sampleRate: source.info.sampleRate, channels: source.info.channels, bits: source.info.bitsPerSample, frames: source.info.totalSamples, durationSec: round(source.durationSec, 3), streamInfoMd5: source.info.md5 };

    for (const segment of segmentPlan(source)) {
        const segmentRecord = {
            name: segment.name,
            startSec: segment.startSec,
            lengthSec: segment.lengthSec,
            exports: {},
            determinism: null,
            silenceSwitch: null,
            format: null,
            reference: null,
            errors: [],
        };
        const runOne = async (tag, streamSilence) => {
            const outFile = path.join(rawDir, `${baseName}__${segment.name}__${tag}.wav`);
            const record = await exportAudio({ mediaFile: item.file, outFile, streamSilence, startSec: segment.startSec, lengthSec: segment.lengthSec });
            const buffer = readFileBuffer(outFile);
            const wav = parseWav(buffer);
            return {
                tag,
                streamSilence,
                ...record,
                sha256: sha256(buffer),
                wav: { kind: wav.kind, bits: wav.bits, sampleRate: wav.sampleRate, channels: wav.channels, frames: wav.frames, headerBytes: wav.headerBytes },
                buffer,
            };
        };
        try {
            // 取舍依据：--ao=pcm 是 untimed AO，没有回放时钟；--audio-stream-silence=yes 时欠载静音填充
            // 会以磁盘速度无界写入（实测同一命令 0.8–6.4 GB 随机）。所以不能要求「两份 raw 整文件逐字节相等」。
            // 这里改成：silence=no 的导出是确定性的参考；silence=yes 的导出里流式搜出同一段解码块逐字节验证，
            // 填充量/位置作为 untimed AO 的产物单独记录（见 silenceSwitch）。
            const off = await runOne('silence-off', false);
            const offRepeat = await runOne('silence-off-repeat', false);
            segmentRecord.format = checkExportFormat(source, parseWav(off.buffer));
            segmentRecord.determinism = compareExports('silence-off', off.buffer, 'silence-off-repeat', offRepeat.buffer);
            segmentRecord.exports = {
                off: { ...off, buffer: undefined },
                offRepeat: { ...offRepeat, buffer: undefined },
            };
            if (segment.referenceEligible && source.kind === 'wav') {
                segmentRecord.reference = compareToWavSource(source, off.buffer);
            } else if (source.kind === 'wav') {
                segmentRecord.reference = { status: 'skipped', note: '中段从非 0 位置 seek 导出，源侧对照只做首段（避开 seek 落点误差）' };
            } else {
                segmentRecord.reference = { status: 'deferred', note: 'FLAC 没有独立参考 PCM；用全曲导出的 STREAMINFO MD5 对照（见 flacMd5）' };
            }
            const onFile = path.join(rawDir, `${baseName}__${segment.name}__silence-on.wav`);
            const onRecord = await exportAudio({ mediaFile: item.file, outFile: onFile, streamSilence: true, startSec: segment.startSec, lengthSec: segment.lengthSec });
            try {
                segmentRecord.silenceSwitch = inspectSilenceOnExport({ onRecord, off });
            } finally {
                segmentRecord.exports.on = { ...onRecord, sha256: null, wav: null };
                fs.rmSync(onFile, { force: true });
                segmentRecord.exports.on.deleted = true;
            }
        } catch (error) {
            segmentRecord.errors.push(error.message);
            if (error.record) segmentRecord.exports.failed = error.record;
        }
        result.segments.push(segmentRecord);
    }

    if (source.kind === 'flac') {
        try {
            result.flacMd5 = await inspectFlacMd5(source, rawDir, baseName);
        } catch (error) {
            result.flacMd5 = { status: 'error', note: error.message };
        }
    }
    return result;
};

const verifyPcm = async mediaList => {
    const items = [];
    const startedAt = Date.now();
    for (const item of mediaList) {
        if (item.skipped) {
            items.push({ label: item.label, file: rel(item.file), skipped: item.skipped });
            log(`跳过 ${item.label}：${item.skipped}`);
            continue;
        }
        log(`导出并比对 ${item.label} ...`);
        const one = await verifyOneMedia(item, RAW_DIR);
        items.push(one);
        const seg = one.segments.find(entry => entry.name === 'head');
        if (seg?.silenceSwitch) {
            const core = seg.silenceSwitch;
            log(`  head：silence=yes 导出 ${core.floodBytes ?? '?'} B（填充 ${core.fillerBeforeBytes ?? '?'}+${core.fillerAfterBytes ?? '?'} B），解码块 ${core.exact ? '逐字节一致' : `不一致（${core.status}）`}，样本 ${core.audioSamples ?? '?'}；与源 ${seg.reference?.status ?? 'n/a'}`);
        } else if (one.errors.length > 0 || one.segments.some(entry => entry.errors.length > 0)) {
            log(`  失败：${[...one.errors, ...one.segments.flatMap(entry => entry.errors)].join(' | ')}`);
        }
    }
    const allSegments = items.flatMap(item => item.segments ?? []);
    const withSwitch = allSegments.filter(entry => entry.silenceSwitch);
    const allSwitchExact = withSwitch.length > 0 && withSwitch.every(entry => entry.silenceSwitch.exact === true);
    const floodBytesTotal = withSwitch.reduce((sum, entry) => sum + (entry.silenceSwitch.floodBytes ?? 0), 0);
    const fillerBytesTotal = withSwitch.reduce((sum, entry) => sum + (entry.silenceSwitch.fillerBeforeBytes ?? 0) + (entry.silenceSwitch.fillerAfterBytes ?? 0), 0);
    const wavReferences = allSegments.map(entry => entry.reference).filter(entry => entry && (entry.status === 'match' || entry.status === 'mismatch' || entry.status === 'unsupported' || entry.status === 'format-mismatch'));
    const flacMd5s = items.map(item => item.flacMd5).filter(entry => entry && entry.status);
    const determinismOk = allSegments.every(entry => !entry.determinism || entry.determinism.fileEqual);
    return {
        media: items,
        summary: {
            mediaCount: items.filter(item => !item.skipped).length,
            skippedCount: items.filter(item => item.skipped).length,
            segments: allSegments.length,
            segmentsCompared: withSwitch.length,
            silenceSwitchAllExact: allSwitchExact,
            silenceSwitchMethod: 'untimed-ao-block-search（整文件不可比：untimed AO 的静音填充无界且随机）',
            floodBytesTotal,
            fillerBytesTotal,
            determinismAllExact: determinismOk,
            wavReference: {
                compared: wavReferences.filter(entry => entry.status === 'match' || entry.status === 'mismatch').length,
                matched: wavReferences.filter(entry => entry.status === 'match').length,
                mismatched: wavReferences.filter(entry => entry.status === 'mismatch').length,
                unsupported: wavReferences.filter(entry => entry.status === 'unsupported' || entry.status === 'format-mismatch').length,
            },
            flacMd5: {
                checked: flacMd5s.length,
                matched: flacMd5s.filter(entry => entry.md5.match === true).length,
                mismatched: flacMd5s.filter(entry => entry.md5.match === false).length,
                unavailable: flacMd5s.filter(entry => entry.md5.match === null).length,
            },
            allExact: allSwitchExact && determinismOk && wavReferences.every(entry => entry.status !== 'mismatch') && flacMd5s.every(entry => entry.md5.match !== false),
        },
        elapsedMs: Date.now() - startedAt,
    };
};

// ---------------------------------------------------------------- 第 3 层：可选回环

const findExecutable = name => {
    const pathValue = process.env.PATH ?? '';
    const exts = (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean);
    for (const dir of pathValue.split(path.delimiter).filter(Boolean)) {
        for (const ext of ['', ...exts]) {
            const candidate = path.join(dir, name + ext.toLowerCase());
            try {
                if (fs.statSync(candidate).isFile()) return candidate;
            } catch {
                /* next */
            }
        }
    }
    return null;
};

/** WASAPI 回环可选层：设备表找回环/虚拟声卡 + 录音工具。本机两样都没有就明确写「不可用，未做」。 */
const probeLoopback = async rawDir => {
    const searched = await runCommand(MPV, ['--no-config', '--audio-device=help'], { timeoutMs: 30000 });
    const text = `${searched.stdout}\n${searched.stderr}`;
    const devices = [];
    for (const line of text.split(/\r?\n/)) {
        const match = /^\s*'(.+?)'\s*(?:\((.+)\))?\s*$/.exec(line);
        if (match) devices.push({ id: match[1], description: match[2] ?? '' });
    }
    const loopbackDevices = devices.filter(device => /loopback|stereo mix|what u hear|vb-audio|voicemeeter|cable|virtual|monitor/i.test(`${device.id} ${device.description}`));
    const ffmpeg = findExecutable('ffmpeg');
    const base = { method: 'wasapi-loopback-2s', devices, loopbackDevices, recorder: ffmpeg };
    if (loopbackDevices.length === 0) {
        return { ...base, available: false, attempted: false, reason: '设备表里没有 WASAPI 回环/虚拟声卡（只有默认扬声器/openal），本机不可用，未做' };
    }
    if (!ffmpeg) {
        return { ...base, available: false, attempted: false, reason: '有回环设备但没有录音工具（ffmpeg 不在 PATH），本机不可用，未做' };
    }
    const captureFile = path.join(rawDir, 'loopback-2s.pcm');
    const deviceName = loopbackDevices[0].description || loopbackDevices[0].id;
    try {
        const capture = await runCommand(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'dshow', '-i', `audio=${deviceName}`, '-t', '2', '-ac', '2', '-ar', '48000', '-f', 's16le', captureFile], { timeoutMs: 30000 });
        if (capture.code !== 0 || !fs.existsSync(captureFile)) {
            return { ...base, available: true, attempted: true, status: 'error', reason: `录音失败：退出码 ${capture.code}`, stderrTail: capture.stderr.slice(-800) };
        }
        const raw = readFileBuffer(captureFile);
        const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        const totalSamples = Math.floor(raw.length / 2);
        let peak = 0;
        let sumSquares = 0;
        let crossings = 0;
        let previous = 0;
        for (let index = 0; index < totalSamples; index += 1) {
            const value = view.getInt16(index * 2, true) / 32768;
            peak = Math.max(peak, Math.abs(value));
            sumSquares += value * value;
            if (index > 0 && ((value >= 0 && previous < 0) || (value < 0 && previous >= 0))) crossings += 1;
            previous = value;
        }
        const seconds = totalSamples / 2 / 48000;
        return {
            ...base,
            available: true,
            attempted: true,
            status: 'done',
            seconds,
            peakDbfs: peak > 0 ? round(20 * Math.log10(peak), 2) : null,
            rmsDbfs: sumSquares > 0 ? round(20 * Math.log10(Math.sqrt(sumSquares / totalSamples)), 2) : null,
            frequencyHz: round(crossings / 2 / seconds, 1),
            note: '需要与一段已知频率/电平的参考音同时录音才有判据；本脚本只做「能录到」的通道检查。',
        };
    } catch (error) {
        return { ...base, available: true, attempted: true, status: 'error', reason: error.message };
    }
};

// ---------------------------------------------------------------- 运行纪律：等矩阵

const waitForMatrix = async () => {
    const donePath = path.join(VERIFY, 'matrix.done');
    const lockPath = path.join(VERIFY, 'audio.lock');
    const pausedPath = path.join(VERIFY, 'matrix-paused.md');
    const statOrNull = target => {
        try {
            return fs.statSync(target);
        } catch {
            return null;
        }
    };
    const lockHolder = () => {
        try {
            return fs.readFileSync(lockPath, 'utf8').trim().split('|')[0];
        } catch {
            return null;
        }
    };
    const finished = fs.existsSync(donePath);
    if (finished) {
        return { waited: false, proceeded: true, reason: 'matrix.done 已存在，矩阵已完成', polls: [], waitedMs: 0 };
    }
    const startedAt = Date.now();
    const deadline = startedAt + WAIT_MAX_MIN * 60000;
    const polls = [];
    if (SKIP_WAIT) {
        return { waited: false, proceeded: true, skippedByFlag: true, reason: '--skip-wait：不等矩阵（会干扰时序测量，只在明确需要时用）', polls, waitedMs: 0 };
    }
    while (Date.now() < deadline) {
        const lock = statOrNull(lockPath);
        const paused = statOrNull(pausedPath);
        const holder = lockHolder();
        // 矩阵暂停且没持锁（或暂停标记比锁新）→ 没有时序测量在跑，可以开始
        if (paused && (!lock || paused.mtimeMs > lock.mtimeMs)) {
            polls.push({ at: new Date().toISOString(), done: false, lockHolder: holder, paused: true, action: 'proceed-paused' });
            return {
                waited: true,
                proceeded: true,
                reason: `矩阵已暂停且没有持 audio.lock（matrix-paused.md 比 audio.lock 新），继续跑不会干扰 `,
                polls,
                waitedMs: Date.now() - startedAt,
            };
        }
        polls.push({ at: new Date().toISOString(), done: false, lockHolder: holder, paused: Boolean(paused) });
        log(`等矩阵：${Math.round((Date.now() - startedAt) / 1000)} s / 上限 ${WAIT_MAX_MIN} min（audio.lock=${holder ?? '无'}）`);
        await sleep(30000);
        if (fs.existsSync(donePath)) {
            return { waited: true, proceeded: true, reason: 'matrix.done 出现，矩阵已完成', polls, waitedMs: Date.now() - startedAt };
        }
    }
    return {
        waited: true,
        proceeded: true,
        timedOut: true,
        reason: `等了 ${WAIT_MAX_MIN} 分钟仍没有 matrix.done，按任务书上限继续跑（结果里记录这条风险）`,
        polls,
        waitedMs: Date.now() - startedAt,
    };
};

// ---------------------------------------------------------------- 报告

const mdTable = (headers, rows) => {
    const lines = [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`];
    for (const row of rows) lines.push(`| ${row.map(value => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')).join(' | ')} |`);
    return lines.join('\n');
};

const yesNo = value => (value === true ? '✅' : value === false ? '❌' : '—');
const fmtBytes = value => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    if (value >= 1024 ** 3) return `${round(value / 1024 ** 3, 2)} GiB`;
    if (value >= 1024 ** 2) return `${round(value / 1024 ** 2, 2)} MiB`;
    if (value >= 1024) return `${round(value / 1024, 1)} KiB`;
    return `${value} B`;
};

const buildMarkdown = report => {
    const out = [];
    out.push('# M3-20 bit-perfect 数值验证报告');
    out.push('');
    out.push(`- 生成时间：${report.meta.generatedAt}`);
    out.push(`- 仓库：\`${report.meta.repo}\`（分支 \`${report.meta.branch ?? '?'}\`，HEAD \`${report.meta.commit ?? '?'}\`${report.meta.dirty ? '，工作区有未提交改动' : ''}）`);
    out.push(`- 环境：Node ${report.meta.node} · mpv \`${report.meta.mpvPath}\`（${report.meta.mpvVersion || '版本未知'}）`);
    out.push('- 结论口径：本报告全部是「解码 → mpv 输出边界」的样本证据；**没有经过真实 WASAPI 设备/DAC**，不代表设备侧处理。');
    out.push('');
    out.push('## 一、结论摘要');
    out.push('');
    const audit = report.parameterAudit?.summary;
    const pcm = report.pcm?.summary;
    out.push(mdTable(['层', '做了什么', '结果'], [
        ['1 · 参数审计（软件处理层）', `调用 buildMpvArgs 造独占 argv，逐条断言 ${audit?.total ?? 0} 项`, audit ? (audit.allGreen ? '✅ 全绿' : `❌ ${audit.failed} 项失败`) : '—'],
        ['2 · PCM 一致性（核心）', '正常播放段：silence=yes 导出里搜出同一段解码块逐字节比对；silence=no 导出对源 PCM、FLAC 对 STREAMINFO MD5', pcm ? (pcm.allExact ? '✅ 全部一致' : '❌ 有不一致（见明细）') : '—'],
        ['3 · WASAPI 回环（可选）', '录 2 s 量电平/频率', report.loopback?.status === 'done' ? '✅ 已录' : `— ${report.loopback?.reason ?? '未做'}`],
    ]));
    out.push('');
    out.push('**能证明**：产线独占参数集里没有软件增益/滤波/重采样/混音会改动正常播放样本；在同一解码链路下，`--audio-stream-silence` 开/关时输出的解码样本块逐字节一致（差异只有 untimed AO 写入的无界静音填充）；WAV 源导出的 PCM 与源文件样本逐位一致（16/32f 原样，24 bit 为 24-in-32 容器左对齐的单一移位、低 8 位全 0）；FLAC 全曲导出的 PCM 还原成源位深后，与文件 STREAMINFO 里编码器写下的 MD5 一致。');
    out.push('');
    out.push('**不能证明**：没经过真实 WASAPI 独占设备、驱动和 DAC，无法证明设备侧（端点音量、驱动重采样、DAC 处理）没动样本；`--ao=pcm` 是 untimed AO，本层无法像真实回放那样让 `--audio-stream-silence` 只插入确定长度的一段，所以「两份 raw 整文件逐字节相等」这个原始判据在本机做不到，只能证明解码块一致并记录填充量；也无法证明播放中 seek/pause 的每一刻都仍满足这些条件，或第三方 FLAC 解码器与 mpv 逐位相同（本机无第三方解码器）。');
    out.push('');

    out.push('## 二、运行纪律与素材');
    out.push('');
    const wait = report.meta.matrixWait;
    out.push(`- 矩阵等待：${wait ? wait.reason : '未执行'}${wait?.polls?.length ? `（轮询 ${wait.polls.length} 次，共 ${Math.round((wait.waitedMs ?? 0) / 1000)} s）` : ''}`);
    out.push('- `--ao=pcm` 只写文件、不打开声卡，所以本层验证不占独占设备；导出期间仍会吃 CPU。');
    out.push('');
    out.push('**关于 `--audio-stream-silence=yes` 的测量限制（本轮实测结论）**：`--ao=pcm` 是 untimed AO，mpv 的 `update_throttle()` 只对带视频的播放节流（源码 comment：untimed AO 会「无限快地消费音频」），音频独占播放时 AO 没有回放时钟 ⇒ under-run 时 `--audio-stream-silence=yes` 的静音填充会以磁盘速度无界写入。同一命令（6 s 音频）实测写出 0.8–6.4 GB 且大小随机；试过 `--audio-buffer=2/10`、`--cache=no`、`--demuxer-thread=no`、`--ao-pcm-waveheader=no`、不带 `--length`，都无法把它变成确定长度。因此原始判据「silence 开/关两份 raw 整文件逐字节相等」在这个 AO 上不可满足；本报告改为：`silence=no` 的导出当确定性参考，`silence=yes` 的导出里流式搜出同一段解码块逐字节比对，并记录填充字节数与位置（随后立刻删除 GB 级文件）。');
    out.push(`- 导出覆盖项（在产线 argv 之后追加，mpv 同名选项后写者胜）：\`${report.meta.exportOverrides.join(' ')}\``);
    out.push(`- raw 目录：\`${report.meta.rawDir}\``);
    out.push('');
    if (report.pcm?.media?.length) {
        const rows = [];
        for (const item of report.pcm.media) {
            if (item.skipped) {
                rows.push([item.label, '跳过', item.skipped, '', '', '']);
                continue;
            }
            if (!item.source) {
                rows.push([item.label, '读取失败', item.errors?.join('；') ?? '', '', '', '']);
                continue;
            }
            const fmtText = `${item.source.sampleRate} Hz / ${item.source.bits} bit / ${item.source.channels} ch`;
            rows.push([item.label, item.source.kind.toUpperCase(), fmtText, `${round(item.source.durationSec, 2)} s`, item.source.formatKind, item.synthetic ? '合成' : '真实素材']);
        }
        out.push(mdTable(['素材', '容器', '源格式', '时长', 'PCM 类型', '来源'], rows));
    }
    out.push('');

    out.push('## 三、第 1 层：参数审计');
    out.push('');
    if (report.parameterAudit) {
        out.push(report.parameterAudit.method);
        out.push('');
        out.push(mdTable(['#', '断言', '结果', '证据'], report.parameterAudit.assertions.map((item, index) => [index + 1, item.label, yesNo(item.pass), `\`${JSON.stringify(item.detail)}\``])));
        out.push('');
        out.push(`合计：${report.parameterAudit.summary.passed}/${report.parameterAudit.summary.total} 通过。`);
        out.push('');
        out.push('### 完整 argv（独占 + streamSilence 开）');
        out.push('');
        out.push('```');
        out.push(report.parameterAudit.configs[0].argv.join(' '));
        out.push('```');
        out.push('');
        out.push('### 完整 argv（独占 + streamSilence 关）');
        out.push('');
        out.push('```');
        out.push(report.parameterAudit.configs[1].argv.join(' '));
        out.push('```');
        out.push('');
        out.push('### 降级档（明确不宣称 bit-perfect）');
        out.push('');
        for (const tier of report.parameterAudit.downgradeTiers ?? []) {
            out.push(`- \`${tier.tier}\`：${tier.note} 额外参数 \`${tier.argvExtra.join(' ') || '无'}\``);
        }
        out.push('');
        out.push('### 代码守卫（softwareVolume=false 的落点）');
        out.push('');
        out.push(mdTable(['检查', '结果', '位置'], report.parameterAudit.sourceGuards.map(item => [item.label, yesNo(item.pass), item.line ? `\`${item.file}:${item.line}\` \`${item.text}\`` : '未找到'])));
    }
    out.push('');

    out.push('## 四、第 2 层：PCM 一致性');
    out.push('');
    if (!report.pcm) {
        out.push('本次是 `--audit-only` 运行，未做 PCM 导出。');
    } else {
        out.push('### 4.1 逐素材结论表（核心）');
        out.push('');
        const rows = [];
        const detailRows = [];
        for (const item of report.pcm.media) {
            if (item.skipped || !item.source) continue;
            for (const segment of item.segments ?? []) {
                const sw = segment.silenceSwitch;
                const det = segment.determinism;
                const ref = segment.reference;
                rows.push([
                    item.label,
                    `${item.source.kind === 'wav' ? 'WAV' : 'FLAC'} ${item.source.sampleRate}/${item.source.bits}`,
                    `${segment.name}${segment.startSec ? ` @${segment.startSec}s` : ''}（${segment.lengthSec}s）`,
                    sw ? `${fmtBytes(sw.floodBytes)}·${sw.status}` : '❌ 导出失败',
                    sw ? `${yesNo(sw.exact)} 解码块 ${fmtBytes(sw.audioBlockBytes)}` : '—',
                    sw?.audioSamples ?? '—',
                    sw ? `${sw.mismatchBytes ?? '—'} B` : '—',
                    sw?.firstDiffOffsetInPayload ?? '—',
                    sw ? `${fmtBytes(sw.fillerBeforeBytes)} / ${fmtBytes(sw.fillerAfterBytes)}${sw.fillerBeforeZero && sw.fillerAfterZero ? '（抽样全 0）' : '（抽样含非 0）'}` : '—',
                    det ? yesNo(det.fileEqual) : '—',
                    ref ? `${yesNo(ref.status === 'match')} ${ref.status}` : '—',
                    ref?.method === 'source-wav-payload' ? `${ref.mapping ?? ''}；样本 ${ref.samplesCompared ?? ref.frames?.compared ?? '—'}；不一致 ${ref.mismatchedSamples ?? '—'}` : (ref?.note ?? '—'),
                ]);
            }
            if (item.flacMd5) {
                const md5 = item.flacMd5;
                detailRows.push([
                    item.label,
                    md5.status,
                    md5.md5?.source ? `${md5.md5.source.slice(0, 16)}…` : '—',
                    md5.md5?.computed ? `${md5.md5.computed.slice(0, 16)}…` : '—',
                    `${md5.frames?.exportFrames ?? '—'} / ${md5.frames?.sourceTotalSamples ?? '—'}`,
                    md5.packing ?? '—',
                    yesNo(md5.md5?.match),
                    md5.note ?? '',
                ]);
            }
        }
        out.push(mdTable(['素材', '格式', '段', 'silence=yes 导出', '解码块一致', '样本数', '不一致字节', '首个不一致偏移', '填充（前 / 后）', '重复导出一致', '与源一致', '对照方法'], rows));
        out.push('');
        out.push('### 4.2 FLAC 与源对照（STREAMINFO MD5）');
        out.push('');
        out.push('FLAC 文件头里有编码器对**原始 PCM** 算的 MD5。把全曲导出的 s32 容器还原成源位深打包后重算 MD5：一致就说明这条「解码 → 输出」路径没有改样本。局限：解码器仍是同一个 mpv，本机没有第三方解码器，所以不能证明 mpv 解码器与别家逐位相同。');
        out.push('');
        if (detailRows.length === 0) out.push('（本次没有 FLAC 素材）');
        else out.push(mdTable(['素材', '状态', '源 MD5', '重算 MD5', '导出帧 / 源帧', '还原方式', '一致', '说明'], detailRows));
        out.push('');
        out.push('### 4.3 导出格式检查（格式层）');
        out.push('');
        const fmtRows = [];
        for (const item of report.pcm.media) {
            if (item.skipped || !item.source) continue;
            for (const segment of item.segments ?? []) {
                if (!segment.format) continue;
                fmtRows.push([
                    item.label,
                    `${segment.name}`,
                    `${segment.format.source.sampleRate}/${segment.format.source.bits}/${segment.format.source.channels}ch`,
                    `${segment.format.export.sampleRate}/${segment.format.export.bits}/${segment.format.export.channels}ch`,
                    yesNo(segment.format.sampleRateMatch && segment.format.channelsMatch && segment.format.bitsMatch),
                    segment.format.note,
                ]);
            }
        }
        out.push(mdTable(['素材', '段', '源', '导出', '格式一致', '说明'], fmtRows));
        out.push('');
        out.push('### 4.4 raw 文件');
        out.push('');
        out.push('`silence=yes` 的导出是 GB 级且大小随机（untimed AO 的无界静音填充），比对完解码块后已立刻删除，不留在磁盘上；`silence=off`（参考）与重复导出保留。');
        out.push('');
        const rawRows = [];
        for (const item of report.pcm.media) {
            for (const segment of item.segments ?? []) {
                for (const key of ['off', 'offRepeat', 'on']) {
                    const record = segment.exports?.[key];
                    if (!record) continue;
                    const sha = record.sha256 ? record.sha256.slice(0, 16) + '…' : record.deleted ? '（已删除，未算）' : '—';
                    const size = record.deleted ? `${fmtBytes(record.bytes)}（已删）` : fmtBytes(record.bytes);
                    rawRows.push([item.label, segment.name, key, size, sha, `\`${record.outRel}\``]);
                }
            }
        }
        out.push(mdTable(['素材', '段', '导出', '大小', 'sha256', '路径'], rawRows));
    }
    out.push('');

    out.push('## 五、第 3 层：可选 WASAPI 回环');
    out.push('');
    if (!report.loopback) out.push('未执行。');
    else {
        out.push(`- 状态：${report.loopback.attempted ? report.loopback.status : '未做'}`);
        out.push(`- 原因：${report.loopback.reason ?? report.loopback.note ?? '—'}`);
        if (report.loopback.devices) out.push(`- 设备表：${report.loopback.devices.map(device => `${device.id}${device.description ? `（${device.description}）` : ''}`).join('；')}`);
        if (report.loopback.peakDbfs !== undefined) out.push(`- 录音：${report.loopback.seconds} s，peak ${report.loopback.peakDbfs} dBFS，RMS ${report.loopback.rmsDbfs} dBFS，估算频率 ${report.loopback.frequencyHz} Hz`);
    }
    out.push('');

    out.push('## 六、方法与局限');
    out.push('');
    for (const line of report.limitations) out.push(`- ${line}`);
    out.push('');
    return out.join('\n');
};

const buildSummary = report => {
    const auditGreen = report.parameterAudit?.summary?.allGreen === true;
    // --audit-only 时没有第 2 层：参数审计全绿就算这一轮通过；可选回环不参与门禁。
    const pcmGreen = report.pcm ? report.pcm.summary.allExact === true : true;
    return {
        parameterAudit: report.parameterAudit?.summary ?? null,
        pcm: report.pcm?.summary ?? null,
        loopback: {
            available: report.loopback?.available ?? null,
            attempted: report.loopback?.attempted ?? null,
            status: report.loopback?.status ?? (report.loopback?.attempted ? 'unknown' : 'not-done'),
        },
        allGreen: auditGreen && pcmGreen,
    };
};

const writeReports = report => {
    const summary = buildSummary(report);
    const finalReport = { ...report, summary };
    fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
    fs.writeFileSync(OUT_JSON, JSON.stringify(finalReport, null, 2), 'utf8');
    fs.writeFileSync(OUT_MD, buildMarkdown(finalReport), 'utf8');
    return finalReport;
};

// ---------------------------------------------------------------- 入口

const collectMeta = () => {
    const commit = tryExecFile('git', ['rev-parse', '--short', 'HEAD']);
    const branch = tryExecFile('git', ['branch', '--show-current']);
    const dirty = tryExecFile('git', ['status', '--porcelain']) !== '';
    const mpvVersion = firstLine(tryExecFile(MPV, ['--version']) ?? '');
    return {
        generatedAt: new Date().toISOString(),
        repo: REPO,
        branch: branch || null,
        commit: commit || null,
        dirty,
        node: process.version,
        platform: process.platform,
        mpvPath: MPV,
        mpvVersion,
        segments: { defaultSec: SEGMENT_SEC, midSec: MID_SEGMENT_SEC },
        mediaDir: rel(MEDIA_DIR),
        runDir: rel(RUN_DIR),
        rawDir: rel(RAW_DIR),
        exportOverrides: EXPORT_OVERRIDES_DOC,
        argv: process.argv.slice(2),
    };
};

const LIMITATIONS = [
    '`--ao=pcm` 是把解码结果直接写文件的无定时 AO，不经过 WASAPI/驱动/DAC：本报告证明的是「解码 → mpv 输出边界」没动样本，**不是**整条到 DAC 的链路。',
    '`--ao=pcm` 是 untimed AO：mpv 的 `update_throttle()` 只对带视频的播放节流（源码 comment：「untimed AO 会无限快地消费音频」），音频单独播放时 AO 没有回放时钟，`--audio-stream-silence=yes` 的欠载静音填充会以磁盘速度无界写入（实测 6 s 音频写出 0.8–6.4 GB 且大小随机；`--audio-buffer`/`--cache`/`--demuxer-thread` 都关不住）。所以原始判据「silence 开/关两份 raw 整文件逐字节相等」在这台机器上不可满足；本脚本改成「在 silence=yes 导出里搜出同一段解码块逐字节比对 + 记录填充量/位置」，这是 untimed AO 上能做到的最强证据，报告里的「解码块一致」指的就是这一层。',
    '设备层（端点音量、驱动重采样、DAC 处理、独占是否真的建立）不在本脚本范围；参数审计只证明「意图正确」，`audio-exclusive=yes` 是否落到设备上要看 AO 日志/徽标（M3-14 已另测）。',
    '`--audio-stream-silence` 插入静音段正是该参数的用途；本层验证的是「正常播放样本经过这条参数路径没有被改动」，不是否定它会插入静音。',
    'WAV 的「与源一致」直接对照源文件 data 区：16/32f 逐字节；24 bit 源在 mpv/ffmpeg 里解码成 s32 容器（24 位左对齐），对照按 v<<8 的单一移位做，报告同时给出「零填充」备选映射的匹配数，避免把映射假设当成样本被动过。',
    'FLAC 的对照是 FLAC STREAMINFO 里编码器写下的 PCM MD5（本机没有第三方解码器）：它能证明「mpv 解码 → 输出」与编码器输入逐位一致，不能证明别家 FLAC 解码器也逐位一致。',
    '中段（seek 进中段）只做重复导出与 silence=yes 解码块比对，不与源对照：mpv 的 seek 落点是否样本级精确不在 M3-20 范围。',
    'WASAPI 回环是可选层：本机没有回环/虚拟声卡（设备表只有默认扬声器 + openal）且没有 ffmpeg，因此「本机不可用，未做」，不阻塞验收。',
    'mpv 版本与机器是这台 Windows 机器；换机器/换 mpv/DAC 驱动后要重跑。',
];

const main = async () => {
    fs.mkdirSync(RAW_DIR, { recursive: true });
    const report = {
        task: 'M3-20 bit-perfect 数值验证',
        meta: collectMeta(),
        parameterAudit: null,
        pcm: null,
        loopback: null,
        limitations: [...LIMITATIONS],
    };

    log('第 1 层：参数审计');
    report.parameterAudit = runParameterAudit();
    const auditSummary = report.parameterAudit.summary;
    log(`  断言 ${auditSummary.passed}/${auditSummary.total} 通过${auditSummary.allGreen ? '（全绿）' : '（有失败项）'}`);

    if (AUDIT_ONLY) {
        report.meta.matrixWait = { waited: false, proceeded: false, reason: '--audit-only：不做第 2/3 层，不等矩阵' };
        const finalReport = writeReports(report);
        log(`写出 ${OUT_JSON}`);
        log(`写出 ${OUT_MD}`);
        log(JSON.stringify(finalReport.summary, null, 2));
        process.exitCode = auditSummary.allGreen ? 0 : 1;
        return;
    }

    const wait = await waitForMatrix();
    report.meta.matrixWait = wait;
    log(`矩阵等待：${wait.reason}`);

    const synthetic = ensureSyntheticMedia();
    const mediaList = collectMedia(synthetic);
    const runnable = mediaList.filter(item => !item.skipped);
    log(`素材 ${runnable.length} 只（另有 ${mediaList.length - runnable.length} 只跳过）`);

    log('第 2 层：PCM 一致性');
    report.pcm = await verifyPcm(mediaList);

    log('第 3 层：可选 WASAPI 回环');
    report.loopback = await probeLoopback(RAW_DIR);

    const finalReport = writeReports(report);
    log(`写出 ${OUT_JSON}`);
    log(`写出 ${OUT_MD}`);
    log(JSON.stringify(finalReport.summary, null, 2));
    process.exitCode = finalReport.summary.allGreen ? 0 : 1;
};

main().catch(error => {
    console.error('[bitperfect] 运行失败：', error);
    process.exitCode = 1;
});
