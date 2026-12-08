/*
 * M3-19 DSD 测试素材：在 Node 里手写最小 DSF（DSD64 立体声），不需要声卡。
 *
 * 为什么手写：仓库里没有 DSD 文件，也不该往仓库里放几 MB 的二进制。DSF 的容器结构很小
 * （`DSD ` 28 字节 + `fmt ` 52 字节 + `data` 12 字节 + 每声道按 4096 字节分块的数据），
 * 按规范拼一遍就能让 ffmpeg / mpv 当成真正的 DSD64 来读，探针才有可信的输入。
 *
 * DSF 规范要点（这里只写生成所需的部分）：
 *   - `DSD ` chunk：chunk size 固定 28；后面是总文件大小、元数据指针（0 = 没有）。
 *   - `fmt ` chunk：version=1（DSF 1.0）、formatId=0（原始 DSD）、channelType=2（立体声）、
 *     channelNum=2、samplingFrequency=2822400（DSD64）、bitsPerSample=1、
 *     sampleCount=每声道 bit 数、blockSizePerChannel=4096、reserved=0。
 *   - `data` chunk：chunk size = 12 + 数据字节数；数据按「每声道一个 4096 字节块、块间左右交替」排。
 *     最后一个块不满也要补满（DSF 规定块大小固定）。
 *
 * 数据内容：DSD 的「静音」是 0x69 / 0x96 这类高低电平交替的 idle 图案。这里以 0x69 为主体，
 * 每 8 个块插一个 0x96 块，两个文件用不同的交错相位，方便在 DoP 链路上分辨「放的是哪一份」。
 * （DoP 是指透传，素材不会真的出音乐；但完全空白的字节流会让某些解码器/链路判成异常。）
 *
 * 用法：
 *   node dev/perf/app/hifi-dsd-material.mjs            # 生成两个文件
 *   node dev/perf/app/hifi-dsd-material.mjs --verify    # 生成后再用 mpv --ao=null 读一遍，确认能识别
 * 输出目录默认 <repo>/.runtime/hifi-probe/verify/media/（gitignored），可用 FOLIA_DSD_MEDIA_DIR 覆盖。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const OUT_DIR = process.env.FOLIA_DSD_MEDIA_DIR
    ? path.resolve(process.env.FOLIA_DSD_MEDIA_DIR)
    : path.join(REPO, '.runtime', 'hifi-probe', 'verify', 'media');
const MPV = process.env.FOLIA_MPV || 'C:\\Program Files\\MPV Player\\mpv.exe';

const SAMPLE_RATE = 2_822_400; // DSD64
const BLOCK_SIZE = 4096; // 每声道每块的字节数
const CHANNELS = 2;
const BITS_PER_BYTE = 8;
const SECONDS = 8;
// 8 s 在 DSD64 下不是整数块：按块取整，实际时长略短，文件名仍按名义 8 s 叫。
const BLOCKS = Math.round((SECONDS * SAMPLE_RATE) / (BLOCK_SIZE * BITS_PER_BYTE));
const SAMPLE_COUNT = BLOCKS * BLOCK_SIZE * BITS_PER_BYTE; // 每声道 bit 数
const DATA_BYTES = BLOCKS * BLOCK_SIZE * CHANNELS;

const u32 = value => {
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32LE(value >>> 0, 0);
    return buffer;
};
const u64 = value => {
    const buffer = Buffer.alloc(8);
    buffer.writeBigUInt64LE(BigInt(value), 0);
    return buffer;
};
const ascii = text => Buffer.from(text, 'ascii');

/**
 * 生成一份 DSF 的完整字节。
 * `idleBlockOffset` 决定 0x96 块落在哪些块号上（两个文件错开相位，便于区分）。
 */
const buildDsf = ({ idleBlockOffset = 1 } = {}) => {
    const data = Buffer.alloc(DATA_BYTES);
    for (let block = 0; block < BLOCKS; block += 1) {
        // 每 8 块一个 0x96 块；其余是 0x69。两个文件用不同相位错开。
        const byte = (block + idleBlockOffset) % 8 === 0 ? 0x96 : 0x69;
        for (let channel = 0; channel < CHANNELS; channel += 1) {
            const start = (block * CHANNELS + channel) * BLOCK_SIZE;
            data.fill(byte, start, start + BLOCK_SIZE);
        }
    }

    const dsdChunkSize = 28;
    const fmtChunkSize = 52;
    const dataChunkSize = 12;
    const totalSize = dsdChunkSize + fmtChunkSize + dataChunkSize + DATA_BYTES;

    const header = Buffer.concat([
        ascii('DSD '),
        u64(dsdChunkSize),
        u64(totalSize),
        u64(0), // 没有元数据
    ]);
    const fmt = Buffer.concat([
        ascii('fmt '),
        u64(fmtChunkSize),
        u32(1), // version：DSF 1.0
        u32(0), // formatId：0 = 原始 DSD
        u32(2), // channelType：2 = 立体声
        u32(CHANNELS),
        u32(SAMPLE_RATE),
        u32(1), // bitsPerSample：DSD 是 1 bit
        u64(SAMPLE_COUNT),
        u32(BLOCK_SIZE),
        u32(0), // reserved
    ]);
    const dataHeader = Buffer.concat([
        ascii('data'),
        u64(dataChunkSize + DATA_BYTES),
    ]);
    return Buffer.concat([header, fmt, dataHeader, data]);
};

/** 只读诊断：从文件头解析回关键字段，确认写出去的就是想要的。 */
const readBack = file => {
    const buffer = fs.readFileSync(file);
    const text = end => buffer.toString('ascii', 0, end);
    const fmtAt = 28;
    return {
        file,
        bytes: buffer.length,
        signature: text(4),
        dsdChunkSize: Number(buffer.readBigUInt64LE(4)),
        declaredTotalSize: Number(buffer.readBigUInt64LE(12)),
        fmtChunkSize: Number(buffer.readBigUInt64LE(fmtAt + 4)),
        version: buffer.readUInt32LE(fmtAt + 12),
        formatId: buffer.readUInt32LE(fmtAt + 16),
        channelType: buffer.readUInt32LE(fmtAt + 20),
        channelNum: buffer.readUInt32LE(fmtAt + 24),
        samplingFrequency: buffer.readUInt32LE(fmtAt + 28),
        bitsPerSample: buffer.readUInt32LE(fmtAt + 32),
        sampleCount: Number(buffer.readBigUInt64LE(fmtAt + 36)),
        blockSizePerChannel: buffer.readUInt32LE(fmtAt + 44),
        dataChunkSize: Number(buffer.readBigUInt64LE(fmtAt + 56)),
        firstDataBytes: [...buffer.subarray(fmtAt + 64, fmtAt + 64 + 8)],
    };
};

/**
 * 用 mpv 读一遍（--ao=null，不打开声卡），从日志里找「它真的被当成 DSD 播了」的证据。
 *
 * 注意：mpv 的 DSD 原生格式按「字节率」记采样率（DSD64 = 2822400 bit/s ÷ 8 = 352800 Hz），
 * 所以日志里不会出现 2822400，只会有 `352800Hz ... dsd`。因此判据是三条日志同时成立：
 *   - `Detected file format: dsf`（容器被识别为 DSF）
 *   - `dsd_lsbf_planar`（DSF 规定 LSB-first planar，解码器选对了）
 *   - `2ch ... dsd` / `AO: ... 2ch dsd`（采样格式是原生 dsd，而不是被转成 s16 PCM）
 * 另外文件名里就带 `dsd64`，**不能**拿它当证据（否则永远为真）。
 */
const verifyWithMpv = (file, { full = false } = {}) => new Promise(resolve => {
    const args = [
        '--no-config',
        '--no-video',
        '--ao=null',
        ...(full ? [] : ['--length=1']),
        '--msg-level=all=v',
        '--audio-display=no',
        file,
    ];
    const child = spawn(MPV, args, { windowsHide: true });
    let output = '';
    const collect = chunk => {
        output += String(chunk);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const timer = setTimeout(() => {
        child.kill();
    }, 20_000);
    child.once('error', error => {
        clearTimeout(timer);
        resolve({ file, ok: false, error: String(error), output });
    });
    child.once('close', code => {
        clearTimeout(timer);
        const lines = output.split(/\r?\n/);
        const formatOk = lines.some(line => /Detected file format: dsf/i.test(line));
        const codecOk = lines.some(line => /dsd_lsbf_planar/i.test(line));
        const nativeDsdOk = lines.some(line => /(?:2ch|stereo)[^\n]*\bdsd\b|AO:.*\bdsd\b/i.test(line));
        const recognized = formatOk && codecOk && nativeDsdOk;
        resolve({
            file,
            ok: recognized && code === 0,
            exitCode: code,
            recognized,
            // 容器 / 解码器 / 采样格式三条证据各自的状态，方便定位是哪一步不对
            checks: { formatOk, codecOk, nativeDsdOk, fullPlayback: full },
            evidence: lines.filter(line => /Detected file format|dsd_lsbf_planar|AO:|2ch .*dsd/i.test(line)),
            errors: lines.filter(line => /\[error\]|\[fatal\]|error opening|failed to/i.test(line)).slice(0, 8),
        });
    });
});

const main = async () => {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const specs = [
        { name: 'dsd64-8s.dsf', idleBlockOffset: 1 },
        { name: 'dsd64-8s-b.dsf', idleBlockOffset: 5 },
    ];
    const made = [];
    for (const spec of specs) {
        const file = path.join(OUT_DIR, spec.name);
        const buffer = buildDsf({ idleBlockOffset: spec.idleBlockOffset });
        fs.writeFileSync(file, buffer);
        made.push(readBack(file));
    }
    const summary = {
        outputDir: OUT_DIR,
        sampleRate: SAMPLE_RATE,
        blocksPerChannel: BLOCKS,
        blockSizePerChannel: BLOCK_SIZE,
        sampleCountPerChannel: SAMPLE_COUNT,
        dataBytes: DATA_BYTES,
        files: made,
    };
    console.log(JSON.stringify(summary, null, 2));

    if (process.argv.includes('--verify')) {
        const full = process.argv.includes('--full');
        const checks = [];
        for (const spec of specs) {
            checks.push(await verifyWithMpv(path.join(OUT_DIR, spec.name), { full }));
        }
        const summaryOfMpv = {
            mpv: MPV,
            mode: full ? 'full-playback' : 'first-second',
            // mpv 的 DSD 采样率是字节率（2822400 bit/s ÷ 8 = 352800 Hz），这里显式记下来免得误读
            mpvDsdRateNote: '352800 Hz = 2822400 bit/s / 8（mpv DSD 原生格式的字节率）',
            checks,
        };
        console.log(JSON.stringify(summaryOfMpv, null, 2));
        if (checks.some(check => !check.ok)) {
            process.exitCode = 1;
        }
    }
};

main().catch(error => {
    console.error('material generation failed', error);
    process.exitCode = 1;
});
