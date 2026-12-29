#!/usr/bin/env node
/**
 * 中文逐字强制对齐模型「音素层诊断」实验脚本。
 *
 * 只读输入：
 *   - data/components/models/align-zh（MFA/Kaldi zh-large-pinyin，六文件）
 *   - data/artifacts/sidecar-bench/reference/<key>.json（侧车弱参照，仅用于评分，绝不喂给对齐器）
 *   - D:/音乐/歌曲 下的原始音频（经 decode-audio.py 解码为 16k 单声道 WAV 缓存）
 *
 * 输出全部写到 --out（默认 data/artifacts/phoneme-diag）：
 *   audio/                      解码缓存（wav + 元信息 json）
 *   baseline/<key>.json         每首歌的逐行 words / phones / 静音区间 / 逐字评估
 *   phase1/<key>.json           phones tier + lexicon `||` 分组重算的汉字起止
 *   textgrid/<key>.textgrid     合并到绝对时间的 TextGrid（words/phones 两层）
 *   textgrid/<key>/line-NNN.textgrid  每行 result.textgrid 原样
 *   summary.json                全部聚合指标
 *   report.md                   结果表（中文）
 *
 * 复现：
 *   .runtime/node/node.exe dev/align/phoneme-diag.mjs \
 *     --songs ruyuan,putaochengshushi,kuailechongbai,qinggewang \
 *     --out data/artifacts/phoneme-diag
 *   ... --lines 10 --skip-sweep      # 每首均匀抽 10 行、跳过参数扫描
 *
 * 依赖仅限仓库已有 node_modules（sherpa-onnx-node）与系统 Python（soundfile/numpy，仅用于
 * 零 ffmpeg 解码；解码结果按 --out 缓存，已有缓存时不再调用 Python）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ---------- 与产品 electron/analysis/align.cjs 对齐的常量 ----------
const SAMPLE_RATE = 16000;
const PAD_SECONDS = 0.3;
const MIN_WINDOW_SECONDS = 0.05;
const PRODUCT_BEAM = 40;
const PRODUCT_RETRY_BEAM = 100;
const PRODUCT_OPTIONS = { beam: PRODUCT_BEAM, retryBeam: PRODUCT_RETRY_BEAM };

// ---------- 代理分桶阈值（写进文档、可复现） ----------
const C_LONG_SECONDS = 0.60;      // 字时长 >= 0.60s 判为拖音/长元音
const C_MID_SECONDS = 0.45;       // 或时长 >= 0.45s 且元音音素时长占比 >= C_VOWEL_SHARE
const C_VOWEL_SHARE = 0.60;
const GAP_VALLEY_DBFS = -38;      // ±80ms 能量谷低于该值 + prominence >= 6dB -> A（清晰断字）
const GAP_PROMINENCE_DB = 6;
const CONNECTED_PROMINENCE_DB = 6; // 非 A 且 prominence < 6dB -> B（连读）
const BOUNDARY_HIT_SEC = 0.040;   // 声学事件命中容差 ±40ms
const RMS_HOP = 80;               // 5ms @16k
const RMS_WIN = 320;              // 20ms
const FLUX_SIZE = 512;            // 32ms @16k（见文档「方法」说明；非 1024）
const FLUX_HOP = 160;             // 10ms
const FLUX_THRESHOLD_SIGMA = 0.75;

const DEFAULT_SONGS = ['ruyuan', 'putaochengshushi', 'kuailechongbai', 'qinggewang'];
const DEFAULT_SWEEP_SONGS = ['ruyuan', 'putaochengshushi', 'kuailechongbai'];
const SWEEP_CONFIGS = [
    { name: 'baseline', selfLoopScale: 0.1, transitionScale: 1, acousticScale: 0.1 },
    { name: 'selfLoop=0.5', selfLoopScale: 0.5, transitionScale: 1, acousticScale: 0.1 },
    { name: 'selfLoop=1', selfLoopScale: 1, transitionScale: 1, acousticScale: 0.1 },
    { name: 'selfLoop=2', selfLoopScale: 2, transitionScale: 1, acousticScale: 0.1 },
    { name: 'selfLoop=5', selfLoopScale: 5, transitionScale: 1, acousticScale: 0.1 },
    { name: 'transition=0.5', selfLoopScale: 0.1, transitionScale: 0.5, acousticScale: 0.1 },
    { name: 'transition=2', selfLoopScale: 0.1, transitionScale: 2, acousticScale: 0.1 },
    { name: 'acoustic=0.05', selfLoopScale: 0.1, transitionScale: 1, acousticScale: 0.05 },
    { name: 'acoustic=0.2', selfLoopScale: 0.1, transitionScale: 1, acousticScale: 0.2 },
];

const AUDIO_PATHS = {
    ruyuan: 'D:/音乐/歌曲/王菲/王菲 - 如愿.flac',
    putaochengshushi: 'D:/音乐/歌曲/陈奕迅/2005-06-07 U87/陈奕迅 - 葡萄成熟时.flac',
    kuailechongbai: 'D:/音乐/歌曲/张韶涵/张韶涵; 潘玮柏 - 快乐崇拜.flac',
    qinggewang: 'D:/音乐/歌曲/古巨基/古巨基 - 情歌王.flac',
    fukua: 'D:/音乐/歌曲/陈奕迅/2005-06-07 U87/陈奕迅 - 浮夸.flac',
    shanqiu: 'D:/音乐/歌曲/李宗盛/李宗盛 - 山丘.flac',
};

const VOWEL_PHONES = new Set([
    'a', 'ai̯', 'au̯', 'aɚ̯', 'e', 'ei̯', 'i', 'o', 'ou̯', 'ou̯ʵ', 'ou̯˞', 'u', 'u˞', 'y',
    'z̩', 'äʵ', 'ɐʵ', 'ɑu̯˞', 'ɑ̃ʵ', 'ɔ', 'ɔʵ', 'ə', 'ɚ', 'ɛ', 'ɛʵ', 'ɤ', 'ɤʵ', 'ɤ̃ʵ',
    'ɹ̩', 'ɻ̩', 'ʐ̩', 'ʊ', 'ʊ̃˞',
]);
const CONSONANT_PHONES = new Set([
    'f', 'h', 'j', 'k', 'kʰ', 'l', 'm', 'n', 'p', 'pʰ', 's', 't', 'ts', 'tsʰ', 'tɕ', 'tɕʰ', 'tʰ',
    'w', 'x', 'ɕ', 'ŋ', 'ɥ', 'ɻ', 'ʂ', 'ʈʂ', 'ʈʂʰ', 'ʐ',
]);
const WEAK_INITIALS = new Set(['f', 'h', 's', 'ʂ', 'ɕ', 'x']);
const AFFRICATE_INITIALS = new Set(['ts', 'tsʰ', 'tɕ', 'tɕʰ', 'ʈʂ', 'ʈʂʰ']);
const STOP_OR_SONORANT_INITIALS = new Set(['p', 'pʰ', 't', 'tʰ', 'k', 'kʰ', 'm', 'n', 'l', 'j', 'w', 'ɥ', 'ɻ', 'ŋ']);

function normalizeText(s) {
    return String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}
function charIsHan(ch) {
    return /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/.test(ch);
}
function round(x, digits = 4) {
    const m = 10 ** digits;
    return Math.round(x * m) / m;
}
function mean(arr) {
    if (!arr.length) return null;
    return arr.reduce((a, b) => a + b, 0) / arr.length;
}
function std(arr) {
    if (arr.length < 2) return 0;
    const m = mean(arr);
    return Math.sqrt(arr.reduce((a, b) => a + (b - m) ** 2, 0) / (arr.length - 1));
}
function percentile(sorted, p) {
    if (!sorted.length) return null;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
    return sorted[idx];
}
function absSummary(errsSec) {
    const abs = errsSec.map((e) => Math.abs(e)).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    if (!abs.length) return { n: 0, maeMs: null, p90Ms: null, hit100: null, hit50: null, hit200: null, biasMs: null, maxMs: null };
    return {
        n: abs.length,
        maeMs: round((abs.reduce((a, b) => a + b, 0) / abs.length) * 1000, 1),
        p90Ms: round(percentile(abs, 0.9) * 1000, 1),
        hit100: round(abs.filter((v) => v <= 0.100).length / abs.length, 3),
        hit50: round(abs.filter((v) => v <= 0.050).length / abs.length, 3),
        hit200: round(abs.filter((v) => v <= 0.200).length / abs.length, 3),
        biasMs: round(mean(errsSec) * 1000, 1),
        maxMs: round(abs[abs.length - 1] * 1000, 1),
    };
}
function pearson(xs, ys) {
    const n = xs.length;
    if (n < 3) return null;
    const mx = mean(xs), my = mean(ys);
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < n; i++) {
        num += (xs[i] - mx) * (ys[i] - my);
        dx += (xs[i] - mx) ** 2;
        dy += (ys[i] - my) ** 2;
    }
    if (dx <= 0 || dy <= 0) return null;
    return round(num / Math.sqrt(dx * dy), 3);
}

// ---------- 参数 ----------
function parseArgs(argv) {
    const args = {
        songs: DEFAULT_SONGS.slice(),
        out: null,
        lines: 0,
        skipSweep: false,
        sweepLines: 15,
        sweepSongs: DEFAULT_SWEEP_SONGS.slice(),
        repo: null,
        python: null,
        decodeOnly: false,
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const val = () => {
            const v = argv[++i];
            if (v === undefined) throw new Error(`missing value for ${a}`);
            return v;
        };
        if (a === '--songs') args.songs = val().split(',').map((s) => s.trim()).filter(Boolean);
        else if (a === '--out') args.out = val();
        else if (a === '--lines') args.lines = Number(val());
        else if (a === '--skip-sweep') args.skipSweep = true;
        else if (a === '--sweep-lines') args.sweepLines = Number(val());
        else if (a === '--sweep-songs') args.sweepSongs = val().split(',').map((s) => s.trim()).filter(Boolean);
        else if (a === '--repo') args.repo = val();
        else if (a === '--python') args.python = val();
        else if (a === '--decode-only') args.decodeOnly = true;
        else if (a === '--help' || a === '-h') {
            console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
            process.exit(0);
        } else {
            throw new Error(`unknown argument: ${a}`);
        }
    }
    return args;
}
function findRepo(explicit) {
    const candidates = [explicit, path.resolve(__dirname, '..', '..'), 'D:/Code Env/Dev/folia-lite'].filter(Boolean);
    for (const c of candidates) {
        if (fs.existsSync(path.join(c, 'data', 'components', 'models', 'align-zh', 'meta.json'))) return c;
    }
    throw new Error('cannot locate folia-lite repository (use --repo)');
}
function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
}

// ---------- WAV / 解码 ----------
function readWav16(file) {
    const buf = fs.readFileSync(file);
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`not RIFF/WAVE: ${file}`);
    let offset = 12, fmt = null, data = null;
    while (offset + 8 <= buf.length) {
        const id = buf.toString('ascii', offset, offset + 4);
        const size = buf.readUInt32LE(offset + 4);
        const body = offset + 8;
        if (id === 'fmt ') {
            fmt = {
                formatTag: buf.readUInt16LE(body),
                channels: buf.readUInt16LE(body + 2),
                sampleRate: buf.readUInt32LE(body + 4),
                bitsPerSample: buf.readUInt16LE(body + 14),
            };
        } else if (id === 'data') {
            data = { at: body, size };
        }
        offset = body + size + (size % 2);
    }
    if (!fmt || !data) throw new Error(`missing fmt/data chunk: ${file}`);
    if (fmt.formatTag !== 1 || fmt.bitsPerSample !== 16 || fmt.channels !== 1) {
        throw new Error(`expected 16-bit mono PCM WAV, got ${JSON.stringify(fmt)}`);
    }
    const n = Math.floor(data.size / 2);
    const samples = new Float32Array(n);
    for (let i = 0; i < n; i++) samples[i] = buf.readInt16LE(data.at + i * 2) / 32768;
    return { sampleRate: fmt.sampleRate, samples, durationSec: n / fmt.sampleRate };
}

function resolvePython(explicit) {
    const candidates = [explicit, 'D:/Code Env/Python/python.exe'].filter(Boolean);
    for (const c of candidates) if (fs.existsSync(c)) return c;
    // last resort: PATH lookup (no piped stdio: the sandbox forbids capturing a child's pipes)
    const probe = spawnSync('python', ['-c', 'import soundfile, numpy'], { stdio: 'ignore', timeout: 15000 });
    if (probe.status === 0) return 'python';
    throw new Error('Python with soundfile+numpy not found; cannot decode audio (use --python)');
}

function ensureDecodedAudio(key, repoRoot, outDir, pythonExplicit) {
    const audioDir = path.join(outDir, 'audio');
    ensureDir(audioDir);
    const wavPath = path.join(audioDir, `${key}.wav`);
    const metaPath = path.join(audioDir, `${key}.json`);
    if (fs.existsSync(wavPath) && fs.statSync(wavPath).size > 44) {
        let meta = null;
        if (fs.existsSync(metaPath)) {
            try { meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch { /* rebuild minimal meta */ }
        }
        if (!meta) {
            const frames = (fs.statSync(wavPath).size - 44) / 2;
            meta = { source: AUDIO_PATHS[key] || null, output: wavPath, targetRate: SAMPLE_RATE, targetFrames: frames, targetDurationSec: frames / SAMPLE_RATE, minimalMeta: true };
            fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
        }
        return { wavPath, meta: { ...meta, cached: true } };
    }
    const src = AUDIO_PATHS[key];
    if (!src) throw new Error(`no audio path mapping for song "${key}"`);
    if (!fs.existsSync(src)) throw new Error(`audio file not found: ${src}`);
    const py = resolvePython(pythonExplicit);
    const helper = [path.join(repoRoot, 'dev', 'align', 'decode-audio.py'), path.join(__dirname, 'decode-audio.py')].find((p) => fs.existsSync(p));
    if (!helper) throw new Error('decode-audio.py helper not found');
    // 子进程用 inherit 而不是 pipe：沙箱/受限令牌下 Node 捕获子进程管道会 EPERM。
    // Python helper 把元信息 JSON 写到第三个参数指定的文件。
    const r = spawnSync(py, [helper, src, wavPath, metaPath], {
        stdio: 'inherit',
        timeout: 300000,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    if (r.error) throw new Error(`decode spawn failed for ${key}: ${r.error.message}`);
    if (r.status !== 0) throw new Error(`decode failed for ${key}: exit ${r.status}`);
    if (!fs.existsSync(wavPath) || !fs.existsSync(metaPath)) throw new Error(`decode produced no output for ${key}`);
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    return { wavPath, meta: { ...meta, cached: false } };
}

// ---------- 词典 ----------
function parseLexicon(file) {
    const single = new Map();
    const multi = new Map();
    const add = (map, ch, variant) => {
        const key = JSON.stringify(variant);
        if (!map.has(ch)) map.set(ch, new Map());
        map.get(ch).set(key, variant);
    };
    let lines = 0, singleRows = 0, multiRows = 0, malformed = 0, multiCharWithoutBars = 0;
    for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        lines++;
        if (line.includes('||')) {
            const parts = line.split('||').map((s) => s.trim());
            const surface = parts[0];
            const groups = parts.slice(1).map((g) => g.split(/\s+/).filter(Boolean));
            const chars = [...surface];
            if (chars.length !== groups.length) { malformed++; continue; }
            multiRows++;
            for (let k = 0; k < chars.length; k++) {
                if (!groups[k].length) { malformed++; continue; }
                add(multi, chars[k], groups[k]);
            }
        } else {
            const sp = line.split(/\s+/).filter(Boolean);
            const surface = sp[0];
            const phones = sp.slice(1);
            const chars = [...surface];
            if (chars.length !== 1) { multiCharWithoutBars++; continue; }
            if (!phones.length) { malformed++; continue; }
            singleRows++;
            add(single, chars[0], phones);
        }
    }
    const cache = new Map();
    function variantsFor(ch) {
        if (cache.has(ch)) return cache.get(ch);
        const variants = [];
        for (const map of [single, multi]) {
            const m = map.get(ch);
            if (m) for (const v of m.values()) variants.push(v);
        }
        cache.set(ch, variants);
        return variants;
    }
    return { variantsFor, stats: { lines, singleRows, multiRows, malformed, multiCharWithoutBars, singleSurfaces: single.size, multiSurfaces: multi.size } };
}

// ---------- 侧车弱参照 ----------
function buildRefChars(line) {
    const out = [];
    const toks = Array.isArray(line.tokens) ? line.tokens : [];
    for (let i = 0; i < toks.length; i++) {
        const start = Number(toks[i].start);
        const end = i + 1 < toks.length ? Number(toks[i + 1].start) : Number(line.end);
        const chars = [...normalizeText(toks[i].text)];
        if (!chars.length || !Number.isFinite(start) || !Number.isFinite(end)) continue;
        const span = Math.max(0, end - start);
        for (let k = 0; k < chars.length; k++) {
            const cs = start + (span * k) / chars.length;
            const ce = start + (span * (k + 1)) / chars.length;
            out.push({ char: chars[k], han: charIsHan(chars[k]), start: cs, end: ce, tokenText: String(toks[i].text), expanded: chars.length > 1 });
        }
    }
    const lineNorm = normalizeText(line.text);
    const allHan = out.length > 0 && out.every((c) => c.han) && out.map((c) => c.char).join('') === lineNorm;
    return { chars: out, han: out.filter((c) => c.han), cleanLine: allHan, lineNorm };
}

// ---------- LCS 字符匹配 ----------
function lcsPairs(refChars, aliChars) {
    const n = refChars.length, m = aliChars.length;
    if (!n || !m) return [];
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            dp[i][j] = refChars[i] === aliChars[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
    }
    const pairs = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
        if (refChars[i] === aliChars[j]) { pairs.push([i, j]); i++; j++; }
        else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
        else j++;
    }
    return pairs;
}

// ---------- 声学特征 ----------
function computeRms(samples) {
    const hop = RMS_HOP, win = RMS_WIN;
    const n = samples.length >= win ? Math.floor((samples.length - win) / hop) + 1 : 0;
    const db = new Float32Array(n);
    for (let k = 0; k < n; k++) {
        let sum = 0;
        const base = k * hop;
        for (let i = 0; i < win; i++) { const s = samples[base + i]; sum += s * s; }
        db[k] = 10 * Math.log10(sum / win + 1e-12);
    }
    return { db, hopSec: hop / SAMPLE_RATE, winSec: win / SAMPLE_RATE, frameTime: (k) => (k * hop + win / 2) / SAMPLE_RATE };
}
function rmsBoundaryStats(rms, t) {
    const db = rms.db;
    const ft = rms.frameTime;
    const n = db.length;
    if (!n) return null;
    const idxAt = (x) => (x * SAMPLE_RATE - RMS_WIN / 2) / RMS_HOP;
    const clampIdx = (v) => Math.max(0, Math.min(n - 1, v));
    const rangeStats = (t0, t1) => {
        let lo = clampIdx(Math.ceil(idxAt(t0))), hi = clampIdx(Math.floor(idxAt(t1)));
        if (lo > hi) { lo = hi = clampIdx(Math.round(idxAt((t0 + t1) / 2))); }
        let mx = -Infinity, mn = Infinity, sum = 0, cnt = 0;
        for (let k = lo; k <= hi; k++) { const v = db[k]; if (v > mx) mx = v; if (v < mn) mn = v; sum += v; cnt++; }
        return { max: mx, min: mn, mean: cnt ? sum / cnt : null, n: cnt };
    };
    const around = rangeStats(t - 0.080, t + 0.080);
    let vIdx = clampIdx(Math.round(idxAt(t))), valley = Infinity;
    for (let k = clampIdx(Math.ceil(idxAt(t - 0.080))); k <= clampIdx(Math.floor(idxAt(t + 0.080))); k++) {
        if (db[k] < valley) { valley = db[k]; vIdx = k; }
    }
    const left = rangeStats(t - 0.180, t - 0.100);
    const right = rangeStats(t + 0.100, t + 0.180);
    const side = left.n && right.n ? Math.min(left.max, right.max) : (left.n ? left.max : right.max);
    const prominence = side - valley;
    const mMinus = rangeStats(t - 0.040, t - 0.005).mean;
    const mPlus = rangeStats(t + 0.005, t + 0.040).mean;
    return {
        valleyDb: round(valley, 1),
        valleyRelSec: round(ft(vIdx) - t, 3),
        sideMaxDb: round(side, 1),
        prominenceDb: round(prominence, 1),
        range80Db: round(around.max - around.min, 1),
        meanMinus40Db: round(mMinus, 1),
        meanPlus40Db: round(mPlus, 1),
        dB: round(mPlus - mMinus, 1),
        lrGapFrames: left.n, rGapFrames: right.n,
    };
}
function detectRmsRiseEdges(rms) {
    const { db, frameTime } = rms;
    const edges = [];
    const off = 3; // ±15ms difference
    const local = 3;
    for (let i = 6; i < db.length - 6; i++) {
        const slope = db[i + off] - db[i - off];
        if (slope < 6) continue;
        let isLocal = true;
        for (let j = -local; j <= local; j++) {
            if (j === 0) continue;
            const s2 = db[i + j + off] - db[i + j - off];
            if (s2 > slope) { isLocal = false; break; }
        }
        if (isLocal && db[i] > -55) edges.push({ time: frameTime(i), slopeDb: round(slope, 1) });
    }
    return edges;
}

// iterative radix-2 complex FFT
function makeFft(n) {
    const levels = Math.round(Math.log2(n));
    const rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
        let r = 0;
        for (let b = 0; b < levels; b++) r |= ((i >> b) & 1) << (levels - 1 - b);
        rev[i] = r;
    }
    const cosT = new Float64Array(n / 2), sinT = new Float64Array(n / 2);
    for (let k = 0; k < n / 2; k++) { cosT[k] = Math.cos((2 * Math.PI * k) / n); sinT[k] = Math.sin((2 * Math.PI * k) / n); }
    return function fft(re, im) {
        for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { const tr = re[i]; re[i] = re[j]; re[j] = tr; const ti = im[i]; im[i] = im[j]; im[j] = ti; } }
        for (let size = 2; size <= n; size <<= 1) {
            const half = size >> 1, step = n / size;
            for (let i = 0; i < n; i += size) {
                for (let k = 0; k < half; k++) {
                    const c = cosT[k * step], s = sinT[k * step];
                    const a = i + k, b = a + half;
                    const tre = re[b] * c + im[b] * s;
                    const tim = im[b] * c - re[b] * s;
                    re[b] = re[a] - tre; im[b] = im[a] - tim;
                    re[a] += tre; im[a] += tim;
                }
            }
        }
    };
}
const fftFlux = makeFft(FLUX_SIZE);
const hannFlux = new Float64Array(FLUX_SIZE);
for (let i = 0; i < FLUX_SIZE; i++) hannFlux[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FLUX_SIZE - 1));

function computeFlux(samples) {
    const n = FLUX_SIZE, hop = FLUX_HOP;
    const frames = samples.length >= n ? Math.floor((samples.length - n) / hop) + 1 : 0;
    const flux = new Float32Array(frames);
    const re = new Float64Array(n), im = new Float64Array(n);
    let prevLog = null;
    const bins = n / 2;
    for (let k = 0; k < frames; k++) {
        const base = k * hop;
        for (let i = 0; i < n; i++) { re[i] = samples[base + i] * hannFlux[i]; im[i] = 0; }
        fftFlux(re, im);
        const cur = new Float32Array(bins);
        for (let b = 1; b < bins; b++) cur[b - 1] = Math.log1p(Math.hypot(re[b], im[b]));
        if (prevLog) {
            let sum = 0;
            for (let b = 0; b < bins - 1; b++) { const d = cur[b] - prevLog[b]; if (d > 0) sum += d; }
            flux[k] = sum / (bins - 1);
        }
        prevLog = cur;
    }
    return { flux, hopSec: hop / SAMPLE_RATE, winSec: n / SAMPLE_RATE, frameTime: (k) => (k * hop + n / 2) / SAMPLE_RATE };
}
function detectFluxPeaks(fl, mean, std) {
    const f = fl.flux;
    const n = f.length;
    if (n < 5) return { peaks: [], threshold: 0, mean: 0, std: 0 };
    const vals = Array.from(f.subarray(1));
    const thr = Math.max(0.005, mean + FLUX_THRESHOLD_SIGMA * std);
    const peaks = [];
    for (let i = 2; i < n - 2; i++) {
        if (f[i] < thr) continue;
        let isMax = true;
        for (let j = -2; j <= 2; j++) {
            if (j === 0) continue;
            if (f[i + j] > f[i]) { isMax = false; break; }
        }
        if (isMax) peaks.push({ time: fl.frameTime(i), flux: f[i] });
    }
    return { peaks, threshold: thr, mean, std, values: vals };
}
function nearestEvent(events, t) {
    let best = null, bd = Infinity;
    for (const ev of events) {
        const d = Math.abs(ev.time - t);
        if (d < bd) { bd = d; best = ev; }
    }
    return best ? { event: best, distSec: bd, distMs: round(bd * 1000, 1) } : { event: null, distSec: null, distMs: null };
}

// ---------- 对齐 ----------
function makeAligner(sherpa, modelDir, lexiconPath, options) {
    return new sherpa.ForcedAligner({
        modelDir,
        lexicon: lexiconPath,
        options: { beam: PRODUCT_BEAM, retryBeam: PRODUCT_RETRY_BEAM, ...options },
    });
}

function alignLine(aligner, pcm, line) {
    const rawText = String(line.text ?? '').trim();
    const duration = pcm.length / SAMPLE_RATE;
    const winStartRaw = Math.max(0, Number(line.start) - PAD_SECONDS);
    const winEndRaw = Math.min(duration, Number(line.end) + PAD_SECONDS);
    if (!rawText) return { status: 'empty-text', lineIndex: line.index };
    if (!(winEndRaw - winStartRaw >= MIN_WINDOW_SECONDS)) {
        return { status: 'window-too-short', windowStart: winStartRaw, windowEnd: winEndRaw, lineIndex: line.index };
    }
    const a = Math.max(0, Math.round(winStartRaw * SAMPLE_RATE));
    const b = Math.min(pcm.length, Math.round(winEndRaw * SAMPLE_RATE));
    const slice = pcm.subarray(a, b);
    const winStart = a / SAMPLE_RATE;
    const winEnd = b / SAMPLE_RATE;
    const stream = aligner.createStream();
    stream.acceptWaveform({ samples: slice, sampleRate: SAMPLE_RATE });
    const t0 = performance.now();
    let res = null, error = null;
    try {
        res = aligner.compute(stream, rawText);
    } catch (e) {
        error = String(e && e.message ? e.message : e);
    }
    const computeMs = round(performance.now() - t0, 1);
    const base = {
        lineIndex: line.index, text: rawText, refStart: Number(line.start), refEnd: Number(line.end),
        windowStart: round(winStart, 4), windowEnd: round(winEnd, 4), computeMs, resultDuration: res ? round(res.duration, 4) : 0,
    };
    if (error) return { ...base, status: 'error', error };
    const tiers = Array.isArray(res?.tiers) ? res.tiers : [];
    const wordsTier = tiers.find((t) => t.name === 'words')?.intervals || [];
    const phonesTier = tiers.find((t) => t.name === 'phones')?.intervals || [];
    if (!(res?.duration > 0) || (!wordsTier.length && !phonesTier.length)) {
        return { ...base, status: 'empty-result' };
    }
    // 产品 wordsFrom 语义：过滤空 text，校验单调与 end>start，平移 windowStart 后取毫秒
    const validWords = [];
    const droppedWords = [];
    let prevEnd = winStart;
    for (const w of wordsTier) {
        if (!w || typeof w.text !== 'string' || !w.text.trim()) continue;
        const ws = winStart + Number(w.start), we = winStart + Number(w.end);
        if (!Number.isFinite(ws) || !Number.isFinite(we) || !(we > ws) || ws < prevEnd - 0.001) {
            droppedWords.push({ text: w.text, start: round(ws, 4), end: round(we, 4) });
            continue;
        }
        prevEnd = we;
        validWords.push({ text: w.text, start: round(Math.round(ws * 1000) / 1000, 3), end: round(Math.round(we * 1000) / 1000, 3) });
    }
    const phones = phonesTier
        .filter((p) => p && typeof p.text === 'string')
        .map((p) => ({ text: p.text, start: round(winStart + Number(p.start), 4), end: round(winStart + Number(p.end), 4) }));
    const wordSilences = wordsTier
        .filter((w) => w && typeof w.text === 'string' && !w.text.trim())
        .map((w) => ({ start: round(winStart + Number(w.start), 4), end: round(winStart + Number(w.end), 4) }));
    const phoneSilences = phones.filter((p) => p.text === 'sil');
    return {
        ...base, status: 'ok', sliceStartSample: a, sliceEndSample: b,
        words: validWords, droppedWords, phones, wordSilences, phoneSilences,
        textgrid: res.textgrid || '',
    };
}

// 从 words tier（或已存 track-time words）展开汉字序列
function expandHanFromWords(words) {
    const out = [];
    for (const w of words) {
        const norm = normalizeText(w.text);
        const chars = [...norm].filter(charIsHan);
        if (!chars.length) continue;
        const span = w.end - w.start;
        for (let k = 0; k < chars.length; k++) {
            out.push({ char: chars[k], start: w.start + (span * k) / chars.length, end: w.start + (span * (k + 1)) / chars.length, wordText: w.text });
        }
    }
    return out;
}
function phonesWithin(phones, start, end) {
    return phones.filter((p) => {
        if (!p || typeof p.text !== 'string') return false;
        if (p.text === 'sil' || p.text === '' || p.text === 'spn') return false;
        const mid = (p.start + p.end) / 2;
        return mid >= start - 0.001 && mid <= end + 0.001;
    });
}

// ---------- 阶段 1：phones tier + lexicon || 分组 ----------
function groupPhonesByLexicon(charInfos, phones, lexicon) {
    const memo = new Map();
    function solve(i, j) {
        if (i === charInfos.length) return j === phones.length ? [] : null;
        const key = `${i}:${j}`;
        if (memo.has(key)) return memo.get(key);
        const variants = lexicon.variantsFor(charInfos[i].char).slice().sort((a, b) => b.length - a.length);
        for (const v of variants) {
            if (j + v.length > phones.length) continue;
            let ok = true;
            for (let k = 0; k < v.length; k++) {
                if (phones[j + k].text !== v[k]) { ok = false; break; }
            }
            if (!ok) continue;
            const rest = solve(i + 1, j + v.length);
            if (rest) {
                const ans = [{ len: v.length, variant: v }, ...rest];
                memo.set(key, ans);
                return ans;
            }
        }
        memo.set(key, null);
        return null;
    }
    const res = solve(0, 0);
    if (!res) return { ok: false, result: null, reason: `no lexicon segmentation for ${charInfos.length} chars / ${phones.length} phones` };
    let j = 0;
    const result = [];
    for (let i = 0; i < charInfos.length; i++) {
        const len = res[i].len;
        result.push({
            char: charInfos[i].char,
            wordsStart: charInfos[i].start, wordsEnd: charInfos[i].end,
            phoneStart: phones[j].start, phoneEnd: phones[j + len - 1].end,
            variant: res[i].variant,
        });
        j += len;
    }
    return { ok: true, result, reason: null };
}
function runPhase1ForLine(rec, lexicon) {
    const hanChars = expandHanFromWords(rec.words || []);
    if (!hanChars.length) return { lineIndex: rec.lineIndex, status: 'no-han-chars', chars: [] };
    const phones = (rec.phones || []).filter((p) => p.text !== 'sil' && p.text !== 'spn' && p.text !== '');
    const g = groupPhonesByLexicon(hanChars, phones, lexicon);
    if (!g.ok) return { lineIndex: rec.lineIndex, status: 'ungroupable', reason: g.reason, charCount: hanChars.length, phoneCount: phones.length, chars: [] };
    const chars = g.result.map((c) => ({
        char: c.char,
        wordsStart: round(c.wordsStart, 4), wordsEnd: round(c.wordsEnd, 4),
        phoneStart: round(c.phoneStart, 4), phoneEnd: round(c.phoneEnd, 4),
        startDiffMs: round((c.phoneStart - c.wordsStart) * 1000, 3),
        endDiffMs: round((c.phoneEnd - c.wordsEnd) * 1000, 3),
        variant: c.variant,
    }));
    return { lineIndex: rec.lineIndex, status: 'ok', charCount: chars.length, phoneCount: phones.length, chars };
}

// ---------- 单字评估 ----------
function vowelShareOf(phoneList) {
    let total = 0, vowel = 0;
    for (const p of phoneList) {
        const d = Math.max(0, p.end - p.start);
        total += d;
        if (VOWEL_PHONES.has(p.text)) vowel += d;
    }
    return { total, vowel, share: total > 0 ? vowel / total : 0 };
}

function evaluateLine({ line, aligned, refChars, lexicon, rms, rmsEdges, fluxPeaks, songKey }) {
    const alignedHan = expandHanFromWords(aligned.words || []);
    const pairs = lcsPairs(refChars.han.map((c) => c.char), alignedHan.map((c) => c.char));
    const pairsOut = [];
    const refHan = refChars.han;
    for (const [ri, ai] of pairs) {
        const rc = refHan[ri];
        const ac = alignedHan[ai];
        const ps = phonesWithin(aligned.phones || [], ac.start, ac.end);
        const firstPhone = ps.slice().sort((a, b) => a.start - b.start)[0] || null;
        const firstPhoneStart = firstPhone ? firstPhone.start : null;
        const lastPhoneEnd = ps.length ? Math.max(...ps.map((p) => p.end)) : null;
        const vs = vowelShareOf(ps);
        const dur = ac.end - ac.start;
        const bucketC = dur >= C_LONG_SECONDS || (dur >= C_MID_SECONDS && vs.share >= C_VOWEL_SHARE);
        let acoustic = null;
        if (rms) {
            // 声学事件按「模型输出的字边界」判定（ac.start = words 层字起点 = phones 层首音素起点）；
            // 另记一组按参照起点判定的命中率作为对照（用于说明音乐混音下该指标的可解释性限制）。
            const tRel = ac.start - aligned.windowStart;
            const gb = rmsBoundaryStats(rms, tRel);
            const nearestRms = rmsEdges ? nearestEvent(rmsEdges, ac.start) : { event: null, distMs: null };
            const nearestFlux = fluxPeaks ? nearestEvent(fluxPeaks, ac.start) : { event: null, distMs: null };
            const refNearestRms = rmsEdges ? nearestEvent(rmsEdges, rc.start) : { event: null, distMs: null };
            const refNearestFlux = fluxPeaks ? nearestEvent(fluxPeaks, rc.start) : { event: null, distMs: null };
            const isGap = gb && gb.valleyDb <= GAP_VALLEY_DBFS && gb.prominenceDb >= GAP_PROMINENCE_DB;
            const isConnected = !isGap && gb && gb.prominenceDb < CONNECTED_PROMINENCE_DB;
            const isSilence = gb && gb.valleyDb <= -45;
            const isStable = gb && gb.range80Db < 6;
            const bucket = bucketC ? 'C' : isGap ? 'A' : isConnected ? 'B' : 'D';
            acoustic = {
                bucket, gapValleyDb: gb.valleyDb, gapProminenceDb: gb.prominenceDb, range80Db: gb.range80Db,
                dB: gb.dB, isSilence, isStable,
                rmsEdgeDistMs: nearestRms.distMs, rmsEdgeHit: nearestRms.distMs != null && nearestRms.distMs <= BOUNDARY_HIT_SEC * 1000,
                fluxPeakDistMs: nearestFlux.distMs, fluxPeakHit: nearestFlux.distMs != null && nearestFlux.distMs <= BOUNDARY_HIT_SEC * 1000,
                fluxPeakValue: nearestFlux.event ? round(nearestFlux.event.flux, 4) : null,
                refRmsEdgeDistMs: refNearestRms.distMs, refRmsEdgeHit: refNearestRms.distMs != null && refNearestRms.distMs <= BOUNDARY_HIT_SEC * 1000,
                refFluxPeakDistMs: refNearestFlux.distMs, refFluxPeakHit: refNearestFlux.distMs != null && refNearestFlux.distMs <= BOUNDARY_HIT_SEC * 1000,
            };
        }
        const variants = lexicon.variantsFor(rc.char);
        const expectedInitials = [...new Set(variants.map((v) => v[0]))];
        const expectedFinalOrAll = [...new Set(variants.map((v) => v.slice(1).join(' ')))];
        const actualInitial = firstPhone ? firstPhone.text : null;
        const initialMatch = actualInitial != null && expectedInitials.includes(actualInitial);
        const initialWeak = expectedInitials.some((p) => WEAK_INITIALS.has(p));
        const initialAffricate = expectedInitials.some((p) => AFFRICATE_INITIALS.has(p));
        const initialStop = expectedInitials.some((p) => STOP_OR_SONORANT_INITIALS.has(p));
        pairsOut.push({
            song: songKey, lineIndex: line.index,
            refChar: rc.char, refStart: round(rc.start, 4), refEnd: round(rc.end, 4), refDur: round(rc.end - rc.start, 4),
            cleanLine: refChars.cleanLine,
            aliChar: ac.char, aliStart: round(ac.start, 4), aliEnd: round(ac.end, 4), aliDur: round(dur, 4),
            wordErrSec: ac.start - rc.start, phoneErrSec: firstPhoneStart != null ? firstPhoneStart - rc.start : null,
            wordEndErrSec: ac.end - rc.end, phoneEndErrSec: lastPhoneEnd != null ? lastPhoneEnd - rc.end : null,
            firstPhone: firstPhone ? { text: firstPhone.text, start: round(firstPhone.start, 4), end: round(firstPhone.end, 4), dur: round(firstPhone.end - firstPhone.start, 4) } : null,
            phoneCount: ps.length,
            vowelShare: round(vs.share, 3),
            bucket: acoustic ? acoustic.bucket : (bucketC ? 'C' : 'D'),
            acoustic,
            expectedInitials: expectedInitials.slice(0, 12),
            expectedInitialsTruncated: expectedInitials.length > 12,
            actualInitial, initialMatch, initialWeak, initialAffricate, initialStop,
            lexiconEntryCount: variants.length,
            expectedFinalOrAllCount: expectedFinalOrAll.length,
            // 阶段1 需要的标识：alignedHan 下标
            refHanIndex: ri, aliHanIndex: ai,
        });
    }
    return { alignedHan, pairs: pairsOut, refHan };
}

// ---------- 聚合 ----------
function startMetrics(pairs, key) {
    const wordErrs = pairs.map((p) => p.wordErrSec).filter((v) => Number.isFinite(v));
    const phoneErrs = pairs.map((p) => p.phoneErrSec).filter((v) => v != null && Number.isFinite(v));
    const clean = pairs.filter((p) => p.cleanLine);
    return {
        n: pairs.length,
        words: key === 'clean'
            ? absSummary(clean.map((p) => p.wordErrSec))
            : absSummary(wordErrs),
        firstPhone: key === 'clean'
            ? absSummary(clean.map((p) => p.phoneErrSec).filter((v) => v != null && Number.isFinite(v)))
            : absSummary(phoneErrs),
    };
}
function endMetrics(pairs) {
    const clean = pairs.filter((p) => p.cleanLine);
    return {
        n: clean.length,
        wordsEnd: absSummary(clean.map((p) => p.wordEndErrSec).filter((v) => Number.isFinite(v))),
        phoneEnd: absSummary(clean.map((p) => p.phoneEndErrSec).filter((v) => v != null && Number.isFinite(v))),
    };
}
function bucketMetrics(pairs) {
    const out = {};
    for (const b of ['A', 'B', 'C', 'D']) {
        const arr = pairs.filter((p) => p.bucket === b);
        const w = absSummary(arr.map((p) => p.wordErrSec));
        const ph = absSummary(arr.map((p) => p.phoneErrSec).filter((v) => v != null && Number.isFinite(v)));
        const ac = arr.map((p) => p.acoustic).filter(Boolean);
        out[b] = {
            n: arr.length,
            words: w, firstPhone: ph,
            endWords: absSummary(arr.filter((p) => p.cleanLine).map((p) => p.wordEndErrSec).filter((v) => Number.isFinite(v))),
            acousticBoundaries: ac.length,
            rmsEdgeHitRate: ac.length ? round(ac.filter((a) => a.rmsEdgeHit).length / ac.length, 3) : null,
            fluxPeakHitRate: ac.length ? round(ac.filter((a) => a.fluxPeakHit).length / ac.length, 3) : null,
            silenceRate: ac.length ? round(ac.filter((a) => a.isSilence).length / ac.length, 3) : null,
            stableRate: ac.length ? round(ac.filter((a) => a.isStable).length / ac.length, 3) : null,
            meanDurSec: arr.length ? round(mean(arr.map((p) => p.aliDur)), 3) : null,
            meanVowelShare: arr.length ? round(mean(arr.map((p) => p.vowelShare)), 3) : null,
        };
    }
    return out;
}
function acousticSummary(pairs) {
    const ac = pairs.map((p) => p.acoustic).filter(Boolean);
    if (!ac.length) return { n: 0 };
    const rmsHits = ac.filter((a) => a.rmsEdgeHit).length;
    const fluxHits = ac.filter((a) => a.fluxPeakHit).length;
    const sil = ac.filter((a) => a.isSilence).length;
    const stab = ac.filter((a) => a.isStable).length;
    const gapA = ac.filter((a) => a.gapValleyDb <= GAP_VALLEY_DBFS && a.gapProminenceDb >= GAP_PROMINENCE_DB).length;
    const connB = ac.filter((a) => !(a.gapValleyDb <= GAP_VALLEY_DBFS && a.gapProminenceDb >= GAP_PROMINENCE_DB) && a.gapProminenceDb < CONNECTED_PROMINENCE_DB).length;
    const rmsD = ac.map((a) => a.rmsEdgeDistMs).filter((v) => v != null).sort((a, b) => a - b);
    const fluxD = ac.map((a) => a.fluxPeakDistMs).filter((v) => v != null).sort((a, b) => a - b);
    return {
        n: ac.length,
        rmsEdgeHitRate: round(rmsHits / ac.length, 3),
        fluxPeakHitRate: round(fluxHits / ac.length, 3),
        refRmsEdgeHitRate: round(ac.filter((a) => a.refRmsEdgeHit).length / ac.length, 3),
        refFluxPeakHitRate: round(ac.filter((a) => a.refFluxPeakHit).length / ac.length, 3),
        refRmsEdgeDistMsP50: percentile(ac.map((a) => a.refRmsEdgeDistMs).filter((v) => v != null).sort((a, b) => a - b), 0.5),
        refFluxPeakDistMsP50: percentile(ac.map((a) => a.refFluxPeakDistMs).filter((v) => v != null).sort((a, b) => a - b), 0.5),
        silenceRate: round(sil / ac.length, 3),
        stableRate: round(stab / ac.length, 3),
        clearGapRateUsingRms: round(gapA / ac.length, 3),
        connectedRateUsingRms: round(connB / ac.length, 3),
        meanDbDelta: round(mean(ac.map((a) => a.dB)), 2),
        rmsEdgeDistMsP50: percentile(rmsD, 0.5),
        rmsEdgeDistMsP90: percentile(rmsD, 0.9),
        fluxPeakDistMsP50: percentile(fluxD, 0.5),
        fluxPeakDistMsP90: percentile(fluxD, 0.9),
    };
}

// phones 层边界（每个非静音音素的起点）相对声学事件的命中；区分「字首音素」（与 words 字边界重合）与「字内音素」。
function phoneBoundaryRowsForLine(rec, rmsEdges, fluxPeaks) {
    const wordStarts = (rec.words || []).map((w) => w.start);
    const rows = [];
    for (const p of rec.phones || []) {
        if (p.text === 'sil' || p.text === 'spn') continue;
        const nr = rmsEdges ? nearestEvent(rmsEdges, p.start) : { distMs: null };
        const nf = fluxPeaks ? nearestEvent(fluxPeaks, p.start) : { distMs: null };
        rows.push({
            text: p.text, start: p.start,
            wordStart: wordStarts.some((s) => Math.abs(s - p.start) <= 0.002),
            rmsEdgeDistMs: nr.distMs, rmsEdgeHit: nr.distMs != null && nr.distMs <= BOUNDARY_HIT_SEC * 1000,
            fluxPeakDistMs: nf.distMs, fluxPeakHit: nf.distMs != null && nf.distMs <= BOUNDARY_HIT_SEC * 1000,
        });
    }
    return rows;
}
function sumPhoneBoundaryRows(rows) {
    const one = (arr) => {
        if (!arr.length) return { n: 0, rmsEdgeHitRate: null, fluxPeakHitRate: null, rmsEdgeDistMsP50: null, fluxPeakDistMsP50: null };
        return {
            n: arr.length,
            rmsEdgeHitRate: round(arr.filter((r) => r.rmsEdgeHit).length / arr.length, 3),
            fluxPeakHitRate: round(arr.filter((r) => r.fluxPeakHit).length / arr.length, 3),
            rmsEdgeDistMsP50: percentile(arr.map((r) => r.rmsEdgeDistMs).filter((v) => v != null).sort((a, b) => a - b), 0.5),
            fluxPeakDistMsP50: percentile(arr.map((r) => r.fluxPeakDistMs).filter((v) => v != null).sort((a, b) => a - b), 0.5),
        };
    };
    return { all: one(rows), atWordStart: one(rows.filter((r) => r.wordStart)), internal: one(rows.filter((r) => !r.wordStart)) };
}
function durationCorrelation(pairs) {
    const clean = pairs.filter((p) => p.cleanLine && p.aliDur > 0 && p.refDur > 0);
    const refDur = clean.map((p) => p.refDur);
    const aliDur = clean.map((p) => p.aliDur);
    const diffs = clean.map((p) => p.aliDur - p.refDur);
    return {
        n: clean.length,
        pearsonR: pearson(refDur, aliDur),
        durErrMs: absSummary(diffs),
        refMeanSec: refDur.length ? round(mean(refDur), 3) : null,
        aliMeanSec: aliDur.length ? round(mean(aliDur), 3) : null,
    };
}

function weakConsonantStats(pairs, lineRecords) {
    // 所有已对齐行中的辅音音素（频率、总时长、均值/分位）
    const phoneStats = new Map();
    let totalPhoneTime = 0, totalConsTime = 0, totalPhoneCount = 0;
    for (const rec of lineRecords) {
        for (const p of rec.phones || []) {
            if (!p || p.text === 'sil' || p.text === '' || p.text === 'spn') continue;
            const dur = Math.max(0, p.end - p.start);
            totalPhoneTime += dur;
            totalPhoneCount++;
            if (!CONSONANT_PHONES.has(p.text)) continue;
            totalConsTime += dur;
            if (!phoneStats.has(p.text)) phoneStats.set(p.text, { symbol: p.text, count: 0, totalDur: 0, durs: [] });
            const st = phoneStats.get(p.text);
            st.count++; st.totalDur += dur; st.durs.push(dur);
        }
    }
    const consonants = [...phoneStats.values()].map((st) => {
        st.durs.sort((a, b) => a - b);
        return {
            symbol: st.symbol, count: st.count, totalSec: round(st.totalDur, 3),
            meanMs: round((st.totalDur / st.count) * 1000, 1),
            p10Ms: round(percentile(st.durs, 0.1) * 1000, 1),
            p50Ms: round(percentile(st.durs, 0.5) * 1000, 1),
            p90Ms: round(percentile(st.durs, 0.9) * 1000, 1),
            under30ms: st.durs.filter((d) => d < 0.030).length,
            under30Rate: round(st.durs.filter((d) => d < 0.030).length / st.count, 3),
        };
    }).sort((a, b) => b.count - a.count);
    // 按「期望声母类型」分组的 matched 字统计
    const matched = pairs.filter((p) => p.cleanLine);
    const groupStats = (pred) => {
        const arr = matched.filter(pred);
        const withPhone = arr.filter((p) => p.firstPhone);
        const durs = withPhone.map((p) => p.firstPhone.dur).sort((a, b) => a - b);
        const shares = withPhone.map((p) => p.firstPhone.dur / Math.max(1e-6, p.aliDur)).sort((a, b) => a - b);
        return {
            n: arr.length,
            withPhone: withPhone.length,
            missingInitial: arr.length - withPhone.length,
            initialMismatch: arr.filter((p) => p.firstPhone && !p.initialMatch).length,
            initialMismatchRate: withPhone.length ? round(arr.filter((p) => p.firstPhone && !p.initialMatch).length / withPhone.length, 3) : null,
            durMeanMs: durs.length ? round(mean(durs) * 1000, 1) : null,
            durP10Ms: durs.length ? round(percentile(durs, 0.1) * 1000, 1) : null,
            durP50Ms: durs.length ? round(percentile(durs, 0.5) * 1000, 1) : null,
            durP90Ms: durs.length ? round(percentile(durs, 0.9) * 1000, 1) : null,
            under30ms: durs.filter((d) => d < 0.030).length,
            under30Rate: durs.length ? round(durs.filter((d) => d < 0.030).length / durs.length, 3) : null,
            under20ms: durs.filter((d) => d < 0.020).length,
            under20Rate: durs.length ? round(durs.filter((d) => d < 0.020).length / durs.length, 3) : null,
            shareUnder10Rate: shares.length ? round(shares.filter((s) => s < 0.10).length / shares.length, 3) : null,
            shareMean: shares.length ? round(mean(shares), 3) : null,
        };
    };
    const perExpectedSymbol = {};
    for (const sym of [...WEAK_INITIALS, ...AFFRICATE_INITIALS, ...STOP_OR_SONORANT_INITIALS]) {
        const arr = matched.filter((p) => p.expectedInitials.includes(sym));
        if (!arr.length) continue;
        const withPhone = arr.filter((p) => p.firstPhone);
        const durs = withPhone.map((p) => p.firstPhone.dur).sort((a, b) => a - b);
        perExpectedSymbol[sym] = {
            n: arr.length,
            actualMatches: withPhone.filter((p) => p.actualInitial === sym).length,
            actualOther: withPhone.filter((p) => p.actualInitial !== sym).length,
            expectedSetMismatch: arr.filter((p) => p.firstPhone && !p.initialMatch).length,
            durMeanMs: durs.length ? round(mean(durs) * 1000, 1) : null,
            durP10Ms: durs.length ? round(percentile(durs, 0.1) * 1000, 1) : null,
            durP50Ms: durs.length ? round(percentile(durs, 0.5) * 1000, 1) : null,
            durP90Ms: durs.length ? round(percentile(durs, 0.9) * 1000, 1) : null,
            under30ms: durs.filter((d) => d < 0.030).length,
            under30Rate: durs.length ? round(durs.filter((d) => d < 0.030).length / durs.length, 3) : null,
        };
    }
    const allMatched = matched.filter((p) => p.firstPhone);
    const allClean = matched;
    return {
        totals: {
            alignedPhoneCount: totalPhoneCount, totalPhoneSec: round(totalPhoneTime, 3),
            consonantCount: [...phoneStats.values()].reduce((a, s) => a + s.count, 0),
            consonantTotalSec: round(totalConsTime, 3),
            consonantShareOfPhoneTime: totalPhoneTime ? round(totalConsTime / totalPhoneTime, 3) : null,
        },
        consonants,
        weakInitialCategory: groupStats((p) => p.initialWeak),
        affricateInitialCategory: groupStats((p) => p.initialAffricate),
        stopOrSonorantInitialCategory: groupStats((p) => p.initialStop),
        allMatchedClean: {
            n: allClean.length,
            withPhone: allMatched.length,
            initialMismatch: allClean.filter((p) => p.firstPhone && !p.initialMatch).length,
            initialMismatchRate: allMatched.length ? round(allClean.filter((p) => p.firstPhone && !p.initialMatch).length / allMatched.length, 3) : null,
        },
        perExpectedInitial: perExpectedSymbol,
        weakInitialSetDefinition: [...WEAK_INITIALS],
        affricateSetDefinition: [...AFFRICATE_INITIALS],
        note: 'expectedInitial = lexicon 中该字所有 variant 的首音素集合；actualInitial = 对齐结果该字首个非静音 phone；mismatch 只说明与词典首音素集合不一致，不等于人工金标判定。',
    };
}

// ---------- TextGrid ----------
function tgQuote(s) {
    return `"${String(s).replace(/"/g, '""')}"`;
}
function buildCombinedTextGrid(xmax, wordsIntervals, phonesIntervals) {
    const makeTier = (name, intervals) => {
        const sorted = intervals.slice().sort((a, b) => a.start - b.start || a.end - b.end);
        const out = [];
        let cursor = 0;
        let clamped = 0;
        for (const iv of sorted) {
            if (!Number.isFinite(iv.start) || !Number.isFinite(iv.end) || iv.end <= iv.start) continue;
            let s = Math.max(cursor, iv.start);
            const e = Math.min(xmax, iv.end);
            if (e <= s) { clamped++; continue; }
            if (s > iv.start + 1e-6) clamped++;
            if (s > cursor + 1e-6) out.push({ start: cursor, end: s, text: '' });
            out.push({ start: s, end: e, text: iv.text || '' });
            cursor = e;
        }
        if (cursor < xmax - 1e-6) out.push({ start: cursor, end: xmax, text: '' });
        if (!out.length) out.push({ start: 0, end: xmax, text: '' });
        // 合并相邻同名空区间
        const merged = [];
        for (const iv of out) {
            const last = merged[merged.length - 1];
            if (last && last.text === '' && iv.text === '' && Math.abs(last.end - iv.start) < 1e-6) last.end = iv.end;
            else merged.push(iv);
        }
        return { name, intervals: merged, clamped };
    };
    const tiers = [makeTier('words', wordsIntervals), makeTier('phones', phonesIntervals)];
    const lines = [
        'File type = "ooTextFile"',
        'Object class = "TextGrid"',
        '',
        'xmin = 0',
        `xmax = ${xmax.toFixed(4)}`,
        'tiers? <exists>',
        'size = 2',
        'item []:',
    ];
    tiers.forEach((tier, ti) => {
        lines.push(`    item [${ti + 1}]:`);
        lines.push('        class = "IntervalTier"');
        lines.push(`        name = ${tgQuote(tier.name)}`);
        lines.push('        xmin = 0');
        lines.push(`        xmax = ${xmax.toFixed(4)}`);
        lines.push(`        intervals: size = ${tier.intervals.length}`);
        tier.intervals.forEach((iv, ii) => {
            lines.push(`        intervals [${ii + 1}]:`);
            lines.push(`            xmin = ${iv.start.toFixed(4)}`);
            lines.push(`            xmax = ${iv.end.toFixed(4)}`);
            lines.push(`            text = ${tgQuote(iv.text)}`);
        });
    });
    return { text: lines.join('\n') + '\n', clamped: tiers.map((t) => t.clamped) };
}

// ---------- 每首歌基线处理 ----------
function processBaselineSong({ key, sherpa, model, lexicon, pcm, ref, outDir, linesArg }) {
    const aligner = makeAligner(sherpa, model.dir, model.lexiconPath, PRODUCT_OPTIONS);
    const refLines = ref.lines.map((line, i) => ({ ...line, index: i })).filter((l) => String(l.text ?? '').trim());
    let selected;
    if (linesArg > 0 && linesArg < refLines.length) {
        const picked = [];
        for (let k = 0; k < linesArg; k++) {
            const idx = linesArg === 1 ? 0 : Math.round((k * (refLines.length - 1)) / (linesArg - 1));
            if (!picked.includes(idx)) picked.push(idx);
        }
        selected = picked.map((i) => refLines[i]);
    } else {
        selected = refLines;
    }
    const tgDir = path.join(outDir, 'textgrid', key);
    ensureDir(tgDir);

    const lineRecords = [];
    const pairs = [];
    const phoneBoundaryRows = [];
    const songTiming = { alignMs: 0, fluxMs: 0, rmsMs: 0, evalMs: 0 };
    const combWords = [], combPhones = [];
    const phase1Lines = [];

    for (const line of selected) {
        const rec = alignLine(aligner, pcm, line);
        rec.lineIndex = line.index;
        let slice = null;
        if (rec.status === 'ok' && rec.sliceStartSample != null) slice = pcm.subarray(rec.sliceStartSample, rec.sliceEndSample);
        let tgFile = null;
        if (rec.status === 'ok') {
            const rel = path.join('textgrid', key, `line-${String(line.index).padStart(3, '0')}.textgrid`);
            fs.writeFileSync(path.join(outDir, rel), rec.textgrid || '', 'utf8');
            tgFile = rel.replace(/\\/g, '/');
            for (const w of rec.words) combWords.push({ start: w.start, end: w.end, text: w.text });
            for (const p of rec.phones) combPhones.push({ start: p.start, end: p.end, text: p.text });
        }
        const refChars = buildRefChars(line);
        if (rec.status === 'ok' && slice) {
            const tRms = performance.now();
            const rms = computeRms(slice);
            songTiming.rmsMs += performance.now() - tRms;
            const rmsEdges = detectRmsRiseEdges(rms).map((e) => ({ ...e, time: rec.windowStart + e.time }));
            const tFlux = performance.now();
            const fl = computeFlux(slice);
            songTiming.fluxMs += performance.now() - tFlux;
            const vals = Array.from(fl.flux.subarray(1)).filter((v) => v > 0);
            const fMean = mean(vals) || 0;
            const fStd = std(vals) || 0;
            const peakInfo = detectFluxPeaks(fl, fMean, fStd);
            const fluxPeaks = peakInfo.peaks.map((p) => ({ ...p, time: rec.windowStart + p.time }));
            phoneBoundaryRows.push(...phoneBoundaryRowsForLine(rec, rmsEdges, fluxPeaks));
            const tEval = performance.now();
            const ev = evaluateLine({ line, aligned: rec, refChars, lexicon, rms, rmsEdges, fl, fluxPeaks, songKey: key });
            songTiming.evalMs += performance.now() - tEval;
            pairs.push(...ev.pairs);
            rec.eval = {
                cleanLine: refChars.cleanLine,
                refHanCount: refChars.han.length,
                refAllCount: refChars.chars.length,
                alignedHanCount: ev.alignedHan.length,
                matchedHan: ev.pairs.length,
                pairs: ev.pairs.map((p) => ({
                    refChar: p.refChar, refStart: p.refStart, refEnd: p.refEnd,
                    aliStart: p.aliStart, aliEnd: p.aliEnd, firstPhoneStart: p.firstPhone ? p.firstPhone.start : null,
                    wordErrMs: round(p.wordErrSec * 1000, 1),
                    phoneErrMs: p.phoneErrSec != null ? round(p.phoneErrSec * 1000, 1) : null,
                    bucket: p.bucket, acoustic: p.acoustic,
                    actualInitial: p.actualInitial, initialMatch: p.initialMatch,
                })),
            };
            rec.acoustics = {
                rmsFrames: rms.db.length, fluxFrames: fl.flux.length,
                fluxMean: round(fMean, 4), fluxStd: round(fStd, 4), fluxThreshold: round(peakInfo.threshold, 4),
                fluxPeakCount: fluxPeaks.length, rmsEdgeCount: rmsEdges.length,
            };
            phase1Lines.push({ rec, lexicon });
        } else {
            rec.eval = {
                cleanLine: refChars.cleanLine, refHanCount: refChars.han.length, refAllCount: refChars.chars.length,
                alignedHanCount: 0, matchedHan: 0, pairs: [],
            };
            rec.acoustics = null;
        }
        rec.textgridFile = tgFile;
        lineRecords.push(rec);
        songTiming.alignMs += rec.computeMs || 0;
        delete rec.sliceStartSample; delete rec.sliceEndSample;
    }

    // 合并 TextGrid
    const xmax = Math.max(pcm.length / SAMPLE_RATE, ...combWords.map((w) => w.end), ...combPhones.map((p) => p.end));
    const combined = buildCombinedTextGrid(xmax, combWords, combPhones);
    fs.writeFileSync(path.join(outDir, 'textgrid', `${key}.textgrid`), combined.text, 'utf8');

    // 阶段 1
    const phase1 = lineRecords.map((rec) => rec.status === 'ok' ? runPhase1ForLine(rec, lexicon) : { lineIndex: rec.lineIndex, status: 'no-alignment', chars: [] });
    const groupedLines = phase1.filter((l) => l.status === 'ok');
    const phase1Chars = groupedLines.flatMap((l) => l.chars);
    const phase1Summary = {
        key,
        totalAttemptedLines: lineRecords.length,
        alignedLines: lineRecords.filter((r) => r.status === 'ok').length,
        groupedLines: groupedLines.length,
        ungroupableLines: phase1.filter((l) => l.status === 'ungroupable').length,
        noAlignmentLines: phase1.filter((l) => l.status === 'no-alignment' || l.status === 'no-han-chars').length,
        groupedChars: phase1Chars.length,
        equalStartChars: phase1Chars.filter((c) => Math.abs(c.startDiffMs) <= 0.5).length,
        equalEndChars: phase1Chars.filter((c) => Math.abs(c.endDiffMs) <= 0.5).length,
        maxAbsStartDiffMs: phase1Chars.length ? round(Math.max(...phase1Chars.map((c) => Math.abs(c.startDiffMs))), 3) : null,
        maxAbsEndDiffMs: phase1Chars.length ? round(Math.max(...phase1Chars.map((c) => Math.abs(c.endDiffMs))), 3) : null,
        meanAbsStartDiffMs: phase1Chars.length ? round(mean(phase1Chars.map((c) => Math.abs(c.startDiffMs))), 4) : null,
        meanAbsEndDiffMs: phase1Chars.length ? round(mean(phase1Chars.map((c) => Math.abs(c.endDiffMs))), 4) : null,
        lines: phase1,
    };

    // 阶段 1 误差对比（在匹配的 clean pairs 上，phase1 成功分组的对齐字）
    const phase1ByLine = new Map(phase1.map((l) => [l.lineIndex, l]));
    // 建立 aligned char 序号 -> grouped char 的映射：alignedHan 与 phase1.chars 顺序一致
    const phase1Pairs = [];
    const uniformPairs = [];
    for (const rec of lineRecords) {
        if (rec.status !== 'ok') continue;
        const p1 = phase1ByLine.get(rec.lineIndex);
        if (p1 && p1.status === 'ok') {
            const refLine = selected.find((l) => l.index === rec.lineIndex);
            const refChars = buildRefChars(refLine);
            for (const p of pairs) {
                if (p.lineIndex !== rec.lineIndex) continue;
                const gc = p1.chars[p.aliHanIndex];
                if (!gc) continue;
                phase1Pairs.push({
                    lineIndex: p.lineIndex, refChar: p.refChar, refStart: p.refStart,
                    wordsErr: p.wordErrSec, phoneErr: p.phoneErrSec, phase1Err: gc.phoneStart - p.refStart,
                    cleanLine: p.cleanLine,
                });
            }
            // 均匀基线：用行首尾 + 该行汉字顺序均分
            const refHan = refChars.han;
            for (const p of pairs) {
                if (p.lineIndex !== rec.lineIndex) continue;
                const H = refHan.length;
                const uni = refLine.start + (refLine.end - refLine.start) * (p.refHanIndex / Math.max(1, H));
                uniformPairs.push({ lineIndex: p.lineIndex, refChar: p.refChar, refStart: p.refStart, err: uni - p.refStart, cleanLine: p.cleanLine });
            }
        }
    }
    // 对未分组行也补均匀基线（用在所有匹配 pairs 上）
    const allUniformPairs = [];
    for (const p of pairs) {
        const refLine = selected.find((l) => l.index === p.lineIndex);
        if (!refLine) continue;
        const refChars = buildRefChars(refLine);
        const H = refChars.han.length;
        const uni = refLine.start + (refLine.end - refLine.start) * (p.refHanIndex / Math.max(1, H));
        allUniformPairs.push({ err: uni - p.refStart, cleanLine: p.cleanLine });
    }
    const phase1Comparison = {
        n: phase1Pairs.length,
        words: absSummary(phase1Pairs.map((p) => p.wordsErr)),
        firstPhone: absSummary(phase1Pairs.map((p) => p.phoneErr).filter((v) => v != null)),
        phase1Recomputed: absSummary(phase1Pairs.map((p) => p.phase1Err)),
        lineUniformOnSamePairs: absSummary(phase1Pairs.map((p) => {
            const rl = selected.find((l) => l.index === p.lineIndex);
            const refChars = buildRefChars(rl);
            const H = refChars.han.length;
            const ri = refChars.han.findIndex((c) => c.start === p.refStart);
            const uni = rl.start + (rl.end - rl.start) * (Math.max(0, ri) / Math.max(1, H));
            return uni - p.refStart;
        })),
        lineUniformAllMatchedPairs: absSummary(allUniformPairs.map((p) => p.err)),
        lineUniformCleanOnly: absSummary(allUniformPairs.filter((p) => p.cleanLine).map((p) => p.err)),
    };

    // 保存 baseline
    const baselinePayload = {
        key, title: ref.title || null, artist: ref.artist || null,
        model: { dir: model.dir, files: model.files, options: PRODUCT_OPTIONS },
        reference: { file: ref.__file || null, sidecar: ref.sidecar || null, source: ref.source || null, note: '侧车弱参照，仅用于评分，未喂给对齐器' },
        timing: {
            lineCount: lineRecords.length, alignComputeMsSum: round(songTiming.alignMs, 1),
            rmsMs: round(songTiming.rmsMs, 1), fluxMs: round(songTiming.fluxMs, 1), evalMs: round(songTiming.evalMs, 1),
        },
        lines: lineRecords,
    };
    fs.writeFileSync(path.join(outDir, 'baseline', `${key}.json`), JSON.stringify(baselinePayload), 'utf8');
    fs.writeFileSync(path.join(outDir, 'phase1', `${key}.json`), JSON.stringify(phase1Summary, null, 2), 'utf8');

    const statusCounts = {};
    for (const r of lineRecords) statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;
    const totalRefHan = lineRecords.reduce((a, r) => a + (r.eval?.refHanCount || 0), 0);
    const totalRefAll = lineRecords.reduce((a, r) => a + (r.eval?.refAllCount || 0), 0);
    const okLines = lineRecords.filter((r) => r.status === 'ok').length;
    const cleanPairs = pairs.filter((p) => p.cleanLine);
    const song = {
        key, title: ref.title || null,
        linesSelected: lineRecords.length,
        linesOk: okLines, linesEmpty: statusCounts['empty-result'] || 0, linesError: statusCounts.error || 0,
        linesOther: lineRecords.length - okLines - (statusCounts['empty-result'] || 0) - (statusCounts.error || 0),
        statusCounts,
        totalRefHan, totalRefAllChars: totalRefAll, matchedHan: pairs.length,
        matchRateHan: totalRefHan ? round(pairs.length / totalRefHan, 3) : null,
        cleanMatchedHan: cleanPairs.length,
        startAll: startMetrics(pairs, 'all'),
        startClean: startMetrics(pairs, 'clean'),
        endClean: endMetrics(pairs),
        durationClean: durationCorrelation(pairs),
        buckets: bucketMetrics(pairs),
        acoustic: acousticSummary(pairs),
        acousticPhone: sumPhoneBoundaryRows(phoneBoundaryRows),
        phase1: phase1Comparison,
        phase1Summary,
        timing: {
            alignComputeMsSum: round(songTiming.alignMs, 1), avgComputeMs: okLines ? round(songTiming.alignMs / okLines, 1) : null,
            rmsMs: round(songTiming.rmsMs, 1), fluxMs: round(songTiming.fluxMs, 1), evalMs: round(songTiming.evalMs, 1),
        },
    };
    // 释放 aligner 引用
    if (typeof aligner.free === 'function') { try { aligner.free(); } catch { /* ignore */ } }
    return { song, pairs, lineRecords, phase1, phoneBoundaryRows };
}

// ---------- 参数扫描 ----------
function pickEvenly(arr, k) {
    if (arr.length <= k) return arr.slice();
    const out = [];
    for (let i = 0; i < k; i++) {
        const idx = Math.round((i * (arr.length - 1)) / (k - 1));
        if (!out.some((x) => x.index === arr[idx].index)) out.push(arr[idx]);
    }
    return out;
}
function runSweep({ sherpa, model, refs, audioCache, outDir, sweepSongs, sweepLines }) {
    // 抽样：每首歌的「纯汉字行」中均匀抽 sweepLines 行（参考文本无拉丁/数字，避免 OOV 失败）
    const sampleBySong = {};
    for (const key of sweepSongs) {
        if (!refs[key] || !audioCache[key]) continue;
        const refLines = refs[key].lines.map((line, i) => ({ ...line, index: i })).filter((l) => String(l.text ?? '').trim());
        const clean = refLines.filter((l) => buildRefChars(l).cleanLine && buildRefChars(l).han.length > 0);
        sampleBySong[key] = pickEvenly(clean, sweepLines).map((l) => ({ line: l, refChars: buildRefChars(l), cleanLine: true }));
    }
    const allSampleLines = Object.values(sampleBySong).flat();
    const configsOut = [];
    const sweepDetail = [];
    for (const cfg of SWEEP_CONFIGS) {
        const opts = { selfLoopScale: cfg.selfLoopScale, transitionScale: cfg.transitionScale, acousticScale: cfg.acousticScale };
        const tl = performance.now();
        let aligner;
        try {
            aligner = makeAligner(sherpa, model.dir, model.lexiconPath, opts);
        } catch (e) {
            configsOut.push({ ...cfg, loadMs: round(performance.now() - tl, 1), error: String(e.message || e) });
            continue;
        }
        const loadMs = round(performance.now() - tl, 1);
        let ok = 0, failed = 0, empty = 0, matched = 0, totalRefHan = 0;
        let alignMs = 0;
        const wordErrs = [], phoneErrs = [];
        const perSong = {};
        for (const key of sweepSongs) {
            const items = sampleBySong[key];
            if (!items) continue;
            const pcm = audioCache[key].pcm;
            const ps = { lines: items.length, ok: 0, empty: 0, error: 0, matched: 0, totalRefHan: 0, wordErrs: [], phoneErrs: [] };
            for (const item of items) {
                totalRefHan += item.refChars.han.length;
                ps.totalRefHan += item.refChars.han.length;
                const rec = alignLine(aligner, pcm, item.line);
                alignMs += rec.computeMs || 0;
                if (rec.status !== 'ok') {
                    if (rec.status === 'empty-result') { empty++; ps.empty++; } else { failed++; ps.error++; }
                    sweepDetail.push({ cfg: cfg.name, song: key, lineIndex: item.line.index, status: rec.status, text: item.line.text });
                    continue;
                }
                ok++; ps.ok++;
                const alignedHan = expandHanFromWords(rec.words);
                const pairs = lcsPairs(item.refChars.han.map((c) => c.char), alignedHan.map((c) => c.char));
                matched += pairs.length; ps.matched += pairs.length;
                for (const [ri, ai] of pairs) {
                    const rc = item.refChars.han[ri], ac = alignedHan[ai];
                    wordErrs.push(ac.start - rc.start); ps.wordErrs.push(ac.start - rc.start);
                    const psIn = phonesWithin(rec.phones, ac.start, ac.end).sort((a, b) => a.start - b.start);
                    if (psIn.length) {
                        const e = psIn[0].start - rc.start;
                        phoneErrs.push(e); ps.phoneErrs.push(e);
                    }
                }
            }
            perSong[key] = {
                lines: ps.lines, ok: ps.ok, empty: ps.empty, error: ps.error, matched: ps.matched, totalRefHan: ps.totalRefHan,
                matchRate: ps.totalRefHan ? round(ps.matched / ps.totalRefHan, 3) : null,
                words: absSummary(ps.wordErrs), firstPhone: absSummary(ps.phoneErrs),
            };
        }
        if (typeof aligner.free === 'function') { try { aligner.free(); } catch { /* ignore */ } }
        const totalMs = round(performance.now() - tl, 1);
        configsOut.push({
            ...cfg,
            loadMs, totalMs, lines: allSampleLines.length, linesOk: ok, linesEmpty: empty, linesError: failed,
            matchedHan: matched, totalRefHan,
            matchRate: totalRefHan ? round(matched / totalRefHan, 3) : null,
            words: absSummary(wordErrs), firstPhone: absSummary(phoneErrs),
            alignComputeMsSum: round(alignMs, 1), avgAlignMs: ok ? round(alignMs / ok, 1) : null,
            perSong,
        });
    }
    const baseline = configsOut.find((c) => c.name === 'baseline');
    for (const c of configsOut) {
        if (baseline && c !== baseline && c.words && baseline.words && c.words.maeMs != null && baseline.words.maeMs != null) {
            c.deltaWordsMaeMs = round(c.words.maeMs - baseline.words.maeMs, 1);
            c.deltaFirstPhoneMaeMs = round((c.firstPhone.maeMs ?? 0) - (baseline.firstPhone.maeMs ?? 0), 1);
        } else {
            c.deltaWordsMaeMs = null;
            c.deltaFirstPhoneMaeMs = null;
        }
    }
    const sweep = {
        selectionRule: `从 --sweep-songs 每首歌的非空且规范化文本全为汉字（无拉丁/数字）的参考行中，按行索引均匀抽 ${sweepLines} 行（首尾都取）；文本来自侧车参考；不喂给对齐器。`,
        sampleLineCounts: Object.fromEntries(Object.entries(sampleBySong).map(([k, v]) => [k, v.length])),
        sampleLineIndices: Object.fromEntries(Object.entries(sampleBySong).map(([k, v]) => [k, v.map((x) => x.line.index)])),
        fixedOptions: PRODUCT_OPTIONS,
        configs: configsOut,
        failures: sweepDetail,
        note: '单因子扫描：baseline(0.1/1/0.1) + selfLoop 0.5/1/2/5 + transition 0.5/2 + acoustic 0.05/0.2；分辨率有限，未做交互网格。',
    };
    fs.writeFileSync(path.join(outDir, 'sweep', 'sweep.json'), JSON.stringify(sweep, null, 2), 'utf8');
    return sweep;
}

// ---------- 汇总与报告 ----------
function aggregateAll(songSummaries) {
    const statusCounts = {};
    let linesSelected = 0, linesOk = 0, linesEmpty = 0, linesError = 0, totalRefHan = 0, matchedHan = 0;
    const totalRefAllChars = songSummaries.reduce((a, s) => a + (s.totalRefAllChars || 0), 0);
    for (const s of songSummaries) {
        linesSelected += s.linesSelected; linesOk += s.linesOk; linesEmpty += s.linesEmpty; linesError += s.linesError;
        totalRefHan += s.totalRefHan; matchedHan += s.matchedHan;
        for (const [k, v] of Object.entries(s.statusCounts)) statusCounts[k] = (statusCounts[k] || 0) + v;
    }
    return {
        totals: {
            songs: songSummaries.map((s) => s.key),
            linesSelected, linesOk, linesEmpty, linesError, totalRefHan, totalRefAllChars, matchedHan,
            matchRateHan: totalRefHan ? round(matchedHan / totalRefHan, 3) : null,
            statusCounts,
        },
        totalRefAllChars,
    };
}

function fmt(x, d = 1) {
    if (x == null || (typeof x === 'number' && !Number.isFinite(x))) return '—';
    if (typeof x === 'number') return Number.isInteger(x) ? String(x) : x.toFixed(d);
    return String(x);
}
function pct(x) {
    if (x == null || !Number.isFinite(x)) return '—';
    return `${(x * 100).toFixed(1)}%`;
}
function row(cells) { return `| ${cells.join(' | ')} |`; }
function table(headers, rows) {
    return [row(headers), row(headers.map(() => '---')), ...rows.map(row)].join('\n');
}
function generateReport(summary, opts) {
    const L = [];
    L.push('# 中文逐字强制对齐模型 · 音素层诊断实验（自动生成结果表）');
    L.push('');
    L.push(`- 生成时间：${summary.generatedAt}`);
    L.push(`- 运行时：Node ${summary.runtime.node} / ${summary.runtime.platform}`);
    L.push(`- 模型：${summary.model.type}，目录 \`${summary.model.dir}\`，sherpa-onnx-node \`${summary.model.sherpaVersion || '未知'}\``);
    L.push(`- 产品对齐选项（基线）：${JSON.stringify(summary.model.options)}；行窗口 pad=${PAD_SECONDS}s，最小窗=${MIN_WINDOW_SECONDS}s，16 kHz 单声道 PCM16 输入`);
    L.push('- **评测口径声明**：侧车参考（LDDC / AMLL TTML 的文本与时间）只是弱参照，不是人工金标；A/B/C 是按声学/时长特征定义的**代理分桶**，不是人耳真值。所有误差都是「对齐结果相对侧车参照」的差异。');
    L.push('');
    L.push('## 1. 样本与文本匹配');
    L.push('');
    L.push('参考汉字按 LCS 与对齐结果 words 层汉字序列匹配（只评汉字；拉丁/数字 OOV 字符不计入匹配率分母）。');
    L.push('');
    const songRows = summary.songs.map((s) => [
        s.key, s.linesSelected, s.linesOk, s.linesEmpty, s.linesError,
        s.totalRefHan, s.matchedHan, pct(s.matchRateHan), s.cleanMatchedHan,
    ]);
    L.push(table(['歌曲', '选中行', '对齐成功', '空结果', '异常', '参考汉字', '匹配汉字', '匹配率', '纯汉字行匹配'], songRows));
    L.push('');
    L.push(`合计：${JSON.stringify(summary.totals)}`);
    L.push('');
    L.push('## 2. words 层汉字起点 vs phone 层首音素起点（全体匹配）');
    L.push('');
    const errRows = [];
    for (const s of summary.songs) {
        errRows.push([s.key, 'words', s.startAll.words.n, fmt(s.startAll.words.maeMs), fmt(s.startAll.words.p90Ms), pct(s.startAll.words.hit100), pct(s.startAll.words.hit50), fmt(s.startAll.words.biasMs)]);
        errRows.push([s.key, 'firstPhone', s.startAll.firstPhone.n, fmt(s.startAll.firstPhone.maeMs), fmt(s.startAll.firstPhone.p90Ms), pct(s.startAll.firstPhone.hit100), pct(s.startAll.firstPhone.hit50), fmt(s.startAll.firstPhone.biasMs)]);
    }
    const allW = summary.startAllAggregate.words, allP = summary.startAllAggregate.firstPhone;
    errRows.push(['全部', 'words', allW.n, fmt(allW.maeMs), fmt(allW.p90Ms), pct(allW.hit100), pct(allW.hit50), fmt(allW.biasMs)]);
    errRows.push(['全部', 'firstPhone', allP.n, fmt(allP.maeMs), fmt(allP.p90Ms), pct(allP.hit100), pct(allP.hit50), fmt(allP.biasMs)]);
    L.push(table(['歌曲', '方法', 'n', 'MAE(ms)', 'P90(ms)', '≤100ms', '≤50ms', '偏差(ms)'], errRows));
    L.push('');
    L.push('说明：字首误差 = 对齐起点 − 侧车 token 起点（signed；表中 MAE/P90 为绝对值，偏差为带符号均值）。P90 为最近秩 ceil(0.9n)。');
    L.push('');
    L.push('## 3. 字尾误差与时长相关性（仅纯汉字行匹配对；参照字尾=下一个 token 起点/行尾，属代理）');
    L.push('');
    const endRows = summary.songs.map((s) => [
        s.key, s.endClean.n,
        fmt(s.endClean.wordsEnd.maeMs), fmt(s.endClean.wordsEnd.p90Ms), pct(s.endClean.wordsEnd.hit100),
        fmt(s.endClean.phoneEnd.maeMs), fmt(s.endClean.phoneEnd.p90Ms), pct(s.endClean.phoneEnd.hit100),
        fmt(s.durationClean.pearsonR, 3), fmt(s.durationClean.durErrMs.maeMs),
    ]);
    L.push(table(['歌曲', 'n', '字尾 words MAE', 'P90', '≤100ms', '字尾 phone MAE', 'P90', '≤100ms', '时长 Pearson r', '时长 MAE(ms)'], endRows));
    L.push('');
    L.push('## 4. 声学边界命中与代理分桶');
    L.push('');
    const acRows = summary.songs.map((s) => {
        const a = s.acoustic;
        return [s.key, a.n, pct(a.rmsEdgeHitRate), pct(a.fluxPeakHitRate), pct(a.refRmsEdgeHitRate), pct(a.refFluxPeakHitRate), pct(a.silenceRate), pct(a.stableRate), pct(a.clearGapRateUsingRms), pct(a.connectedRateUsingRms), fmt(a.meanDbDelta, 2), fmt(a.rmsEdgeDistMsP50), fmt(a.fluxPeakDistMsP50)];
    });
    L.push(table(['歌曲', '边界数', '模型边界RMS命中(±40ms)', '模型边界通量命中(±40ms)', '参照起点RMS命中', '参照起点通量命中', '静音占比', '稳定区占比', 'A类(清晰谷)', 'B类(弱变化)', 'dB Δ均值', 'RMS沿距离P50', '通量峰距离P50'], acRows));
    L.push('');
    L.push('声学特征（RMS 5ms hop/20ms 窗、谱通量 512 点 FFT/10ms hop）在**整首混音**上计算，没有可用的人声 stem；因此命中率混合了人声与伴奏（鼓、和声等）事件，A/B/C 只是代理桶。模型边界 = words 层字起点（= phones 层首音素起点）；A/B 桶按模型边界 ±80ms RMS 谷/突出度判定，C 桶按字时长/元音占比判定。');
    L.push('');
    const pbRows = summary.songs.map((s) => {
        const a = s.acousticPhone?.all || {}, ws = s.acousticPhone?.atWordStart || {}, inv = s.acousticPhone?.internal || {};
        return [s.key, a.n, pct(a.rmsEdgeHitRate), pct(a.fluxPeakHitRate), ws.n, pct(ws.rmsEdgeHitRate), pct(ws.fluxPeakHitRate), inv.n, pct(inv.rmsEdgeHitRate), pct(inv.fluxPeakHitRate)];
    });
    const pa = summary.acousticPhoneAll?.all || {}, pws = summary.acousticPhoneAll?.atWordStart || {}, pinv = summary.acousticPhoneAll?.internal || {};
    pbRows.push(['全部', pa.n, pct(pa.rmsEdgeHitRate), pct(pa.fluxPeakHitRate), pws.n, pct(pws.rmsEdgeHitRate), pct(pws.fluxPeakHitRate), pinv.n, pct(pinv.rmsEdgeHitRate), pct(pinv.fluxPeakHitRate)]);
    L.push(table(['歌曲', '全部音素边界n', '全部RMS命中', '全部通量命中', '字首音素n', '字首RMS命中', '字首通量命中', '字内音素n', '字内RMS命中', '字内通量命中'], pbRows));
    L.push('');
    L.push(`阈值：A = 模型字起点 ±80ms RMS 谷 ≤ ${GAP_VALLEY_DBFS} dBFS 且 prominence ≥ ${GAP_PROMINENCE_DB} dB；B = 非 A 且 prominence < ${CONNECTED_PROMINENCE_DB} dB；C（覆盖 A/B）= 字时长 ≥ ${C_LONG_SECONDS}s 或（≥ ${C_MID_SECONDS}s 且元音音素时长占比 ≥ ${C_VOWEL_SHARE}）；其余 D。优先级 C > A > B > D。静音 = 谷 ≤ -45 dBFS；稳定区 = ±80ms dB 极差 < 6 dB。`);
    L.push('');
    const bucketRows = [];
    for (const b of ['A', 'B', 'C', 'D']) {
        const bm = summary.bucketsAll[b];
        bucketRows.push([b, bm.n, fmt(bm.words.maeMs), fmt(bm.words.p90Ms), pct(bm.words.hit100), fmt(bm.firstPhone.maeMs), fmt(bm.firstPhone.p90Ms), pct(bm.firstPhone.hit100), fmt(bm.endWords.maeMs), pct(bm.rmsEdgeHitRate), pct(bm.fluxPeakHitRate), pct(bm.silenceRate), pct(bm.stableRate), fmt(bm.meanDurSec, 3), fmt(bm.meanVowelShare, 3)]);
    }
    L.push(table(['桶', 'n', 'words MAE', 'P90', '≤100ms', '首音素 MAE', 'P90', '≤100ms', '字尾 words MAE', 'RMS命中', '通量命中', '静音', '稳定区', '字均时长(s)', '元音占比'], bucketRows));
    L.push('');
    L.push('按歌曲 × 分桶（只列全体桶）：' + summary.songs.map((s) => `${s.key} A=${s.buckets.A.n}/B=${s.buckets.B.n}/C=${s.buckets.C.n}/D=${s.buckets.D.n}`).join('；'));
    L.push('');
    L.push('## 5. 弱声母 / 辅音音素统计');
    L.push('');
    const w = summary.weakConsonantsAll;
    L.push(`辅音总计：${w.totals.consonantCount} 个，总时长 ${w.totals.consonantTotalSec}s，占全部非静音音素时长 ${pct(w.totals.consonantShareOfPhoneTime)}（非静音音素 ${w.totals.alignedPhoneCount} 个 / ${w.totals.totalPhoneSec}s）。`);
    L.push('');
    L.push('### 5.1 各辅音音素（按出现次数降序）');
    L.push('');
    L.push(table(['音素', '次数', '总时长(s)', '均值(ms)', 'P10', 'P50', 'P90', '<30ms', '<30ms占比'], w.consonants.map((c) => [c.symbol, c.count, fmt(c.totalSec, 3), fmt(c.meanMs), fmt(c.p10Ms), fmt(c.p50Ms), fmt(c.p90Ms), c.under30ms, pct(c.under30Rate)])));
    L.push('');
    L.push(`弱声母集合（词典 variant 首音素）：${w.weakInitialSetDefinition.join(', ')}；塞擦音：${w.affricateSetDefinition.join(', ')}。`);
    L.push('');
    L.push('### 5.2 期望声母类别（纯汉字行匹配对）');
    L.push('');
    const catRows = [
        ['弱声母(擦音)', w.weakInitialCategory],
        ['塞擦音', w.affricateInitialCategory],
        ['塞音/鼻音/边音/半元音', w.stopOrSonorantInitialCategory],
    ].map(([name, g]) => [name, g.n, g.withPhone, g.missingInitial, g.initialMismatch, pct(g.initialMismatchRate), fmt(g.durMeanMs), fmt(g.durP10Ms), fmt(g.durP50Ms), fmt(g.durP90Ms), g.under30ms, pct(g.under30Rate), g.under20ms, pct(g.under20Rate), pct(g.shareUnder10Rate), fmt(g.shareMean, 3)]);
    L.push(table(['类别', 'n', '有首音素', '缺失', '与词典不符', '不符率', '首音素均值ms', 'P10', 'P50', 'P90', '<30ms', '<30%', '<20ms', '<20%', '占字时<10%', '占字时均值'], catRows));
    L.push('');
    L.push('### 5.3 按期望声母符号');
    L.push('');
    const symRows = Object.entries(w.perExpectedInitial).map(([sym, g]) => [sym, g.n, g.actualMatches, g.actualOther, g.expectedSetMismatch, fmt(g.durMeanMs), fmt(g.durP10Ms), fmt(g.durP50Ms), fmt(g.durP90Ms), g.under30ms, pct(g.under30Rate)]);
    L.push(table(['期望声母', 'n', '实际=期望', '实际≠期望符号', '首音素不在期望集合', '均值ms', 'P10', 'P50', 'P90', '<30ms', '<30%'], symRows));
    L.push('');
    L.push('说明：' + w.note + ' lexicon 含多音字多 variant，因此「实际≠期望符号」不一定错配（只要在期望集合内）。');
    L.push('');
    L.push('## 6. 阶段 1：phones tier + lexicon `||` 分组重算汉字起止');
    L.push('');
    const p1Rows = summary.songs.map((s) => {
        const p = s.phase1Summary; const c = s.phase1;
        return [s.key, p.alignedLines, p.groupedLines, p.ungroupableLines, p.groupedChars, p.equalStartChars, p.equalEndChars, fmt(p.maxAbsStartDiffMs, 3), fmt(p.maxAbsEndDiffMs, 3), c.n, fmt(c.words.maeMs), fmt(c.firstPhone.maeMs), fmt(c.phase1Recomputed.maeMs), fmt(c.lineUniformOnSamePairs.maeMs)];
    });
    L.push(table(['歌曲', '对齐行', '分组成功行', '无法分组行', '分组字数', '起点相等(≤0.5ms)', '终点相等', '最大起点差ms', '最大终点差ms', 'n', 'words MAE', '首音素 MAE', 'phone重算 MAE', '行均分 MAE'], p1Rows));
    L.push('');
    L.push('阶段 1 方法：取 phones tier 去掉 sil/spn 后的连续音素序列，按 lexicon 中该行汉字（words tier 汉字序列）的多 variant 做精确 DP 分组；每个字的 start/end 取其音素组首音素起点与末音素终点（不参考 words 层数值）。行均分 = 侧车行 start/end 按该行汉字顺序等分（弱对比，用同一批匹配对）。');
    L.push('');
    L.push('## 7. 参数扫描');
    L.push('');
    if (summary.sweep) {
        L.push('固定 ' + JSON.stringify(summary.sweep.fixedOptions) + '；抽样规则：' + summary.sweep.selectionRule);
        L.push('');
        L.push('样本行数：' + JSON.stringify(summary.sweep.sampleLineCounts) + '；行索引：' + JSON.stringify(summary.sweep.sampleLineIndices));
        L.push('');
        const swRows = summary.sweep.configs.map((c) => {
            if (c.error) return [c.name, '—', '—', '—', '—', '—', '—', '—', '—', '—', '—', '—', '加载失败: ' + c.error];
            return [c.name, `${c.selfLoopScale}/${c.transitionScale}/${c.acousticScale}`, c.lines, c.linesOk, c.linesEmpty, c.linesError, c.matchedHan, fmt(c.words.maeMs), fmt(c.words.p90Ms), pct(c.words.hit100), fmt(c.firstPhone.maeMs), fmt(c.firstPhone.p90Ms), fmt(c.avgAlignMs), fmt(c.loadMs), fmt(c.deltaWordsMaeMs), fmt(c.deltaFirstPhoneMaeMs)];
        });
        L.push(table(['配置', 'selfLoop/transition/acoustic', '行', '成功', '空', '异常', '匹配字', 'words MAE', 'P90', '≤100ms', '首音素 MAE', 'P90', '单行均耗时ms', '加载ms', 'Δwords MAE', 'Δ首音素 MAE'], swRows));
        L.push('');
        L.push('说明：扫描参数经 JS 绑定透传（node_modules/sherpa-onnx-node/types.js ForcedAlignerOptions 确认支持 selfLoopScale/transitionScale/acousticScale；beam/retryBeam 固定 40/100）。单因子网格 9 组，未做交互项；扫描样本为纯汉字行，不含混合英文行。');
    } else {
        L.push('已跳过（--skip-sweep）。');
    }
    L.push('');
    L.push('## 8. 耗时');
    L.push('');
    const tRows = summary.songs.map((s) => [s.key, s.timing.alignComputeMsSum, s.timing.avgComputeMs, s.timing.rmsMs, s.timing.fluxMs, s.timing.evalMs]);
    L.push(table(['歌曲', '对齐compute合计ms', '单行平均ms', 'RMS合计ms', '谱通量合计ms', '评估合计ms'], tRows));
    L.push('');
    L.push('全流程耗时（含解码/加载/扫描）：' + JSON.stringify(summary.timing));
    L.push('');
    L.push('## 9. 复现命令与产物');
    L.push('');
    L.push('```bash');
    L.push(`.runtime/node/node.exe dev/align/phoneme-diag.mjs --songs ${opts.songs.join(',')} --out ${opts.outRel}${opts.lines ? ` --lines ${opts.lines}` : ''}${opts.skipSweep ? ' --skip-sweep' : ''}`);
    L.push('```');
    L.push('');
    L.push('- `summary.json`：全部聚合指标（结构化，便于复核）');
    L.push('- `baseline/<key>.json`：逐行 words / phones / 静音区间 / 逐字误差与声学特征');
    L.push('- `phase1/<key>.json`：phone 重算的逐字起止');
    L.push('- `textgrid/<key>.textgrid`：合并到绝对时间的两层 TextGrid（按行合并，重叠处钳制，见 summary）；`textgrid/<key>/line-NNN.textgrid`：每行原始 result.textgrid');
    L.push('- `sweep/sweep.json`：参数扫描明细与失败行');
    L.push('- `audio/<key>.wav`：16 kHz 单声道解码缓存（可用脚本自动重建，非分析必需）');
    L.push('');
    return L.join('\n') + '\n';
}

// ---------- 主流程 ----------
function sha256File(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
}
async function main() {
    const tStart = performance.now();
    const args = parseArgs(process.argv.slice(2));
    const repoRoot = findRepo(args.repo);
    const outDir = path.resolve(args.out || path.join(repoRoot, 'data', 'artifacts', 'phoneme-diag'));
    ensureDir(outDir);
    ensureDir(path.join(outDir, 'baseline'));
    ensureDir(path.join(outDir, 'phase1'));
    ensureDir(path.join(outDir, 'textgrid'));
    ensureDir(path.join(outDir, 'sweep'));

    const modelDir = path.join(repoRoot, 'data', 'components', 'models', 'align-zh');
    const lexiconPath = path.join(modelDir, 'lexicon.txt');
    const modelFiles = ['meta.json', 'final.alimdl', 'tree', 'lda.mat', 'phones.txt', 'lexicon.txt'].map((f) => {
        const p = path.join(modelDir, f);
        const st = fs.existsSync(p) ? fs.statSync(p) : null;
        return { name: f, size: st ? st.size : null, sha256_16: st ? sha256File(p) : null };
    });
    const meta = JSON.parse(fs.readFileSync(path.join(modelDir, 'meta.json'), 'utf8'));
    let sherpaVersion = null;
    try { sherpaVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, 'node_modules', 'sherpa-onnx-node', 'package.json'), 'utf8')).version; } catch { /* ignore */ }
    const model = { dir: modelDir.replace(/\\/g, '/'), lexiconPath, files: modelFiles, type: 'MFA/Kaldi zh-large-pinyin forced aligner (align-zh)', metaPhones: meta.phones?.length || null, sherpaVersion };

    const require = createRequire(path.join(repoRoot, 'dev', 'align', 'x.mjs'));
    const sherpa = require('sherpa-onnx-node');
    const lexicon = parseLexicon(lexiconPath);

    const refs = {};
    const refFiles = {};
    for (const key of args.songs) {
        const f = path.join(repoRoot, 'data', 'artifacts', 'sidecar-bench', 'reference', `${key}.json`);
        if (!fs.existsSync(f)) throw new Error(`reference not found: ${f}`);
        const ref = JSON.parse(fs.readFileSync(f, 'utf8'));
        ref.__file = f.replace(/\\/g, '/');
        refs[key] = ref;
        refFiles[key] = f;
    }
    const audioCache = {};
    const decodeTiming = [];
    for (const key of args.songs) {
        const t0 = performance.now();
        const { wavPath, meta: am } = ensureDecodedAudio(key, repoRoot, outDir, args.python);
        const wav = readWav16(wavPath);
        if (wav.sampleRate !== SAMPLE_RATE) throw new Error(`cached wav not 16k: ${wavPath}`);
        audioCache[key] = { wavPath, pcm: wav.samples, meta: am, durationSec: wav.durationSec };
        decodeTiming.push({ key, cached: !!am.cached, ms: round(performance.now() - t0, 1), sourceDurationSec: round(am.sourceDurationSec || wav.durationSec, 3), targetFrames: wav.samples.length });
    }
    if (args.decodeOnly) {
        console.log(JSON.stringify({ decodeTiming }, null, 2));
        return;
    }

    // 基线对齐器加载
    const tLoad = performance.now();
    const baselineAligner = makeAligner(sherpa, modelDir, lexiconPath, PRODUCT_OPTIONS);
    // 用 zh.wav 自测（如果有）
    let smoke = null;
    const smokeWav = path.join(modelDir, 'zh.wav');
    if (fs.existsSync(smokeWav)) {
        try {
            const sw = readWav16(smokeWav);
            const r = alignLine(baselineAligner, sw.samples, { index: -1, text: '今天天气真不错', start: 0, end: sw.durationSec });
            smoke = { status: r.status, computeMs: r.computeMs, words: r.words?.length ?? 0, phones: r.phones?.length ?? 0, duration: r.resultDuration };
        } catch (e) { smoke = { error: String(e.message || e) }; }
    }
    if (typeof baselineAligner.free === 'function') { try { baselineAligner.free(); } catch { /* ignore */ } }
    const modelLoadMs = round(performance.now() - tLoad, 1);

    const songSummaries = [];
    const allPairs = [];
    const allPhoneBoundaryRows = [];
    const allLineRecords = [];
    const songProcessMs = {};
    for (const key of args.songs) {
        const t0 = performance.now();
        const res = processBaselineSong({ key, sherpa, model, lexicon, pcm: audioCache[key].pcm, ref: refs[key], outDir, linesArg: args.lines });
        songProcessMs[key] = round(performance.now() - t0, 1);
        songSummaries.push(res.song);
        allPairs.push(...res.pairs);
        allPhoneBoundaryRows.push(...res.phoneBoundaryRows);
        allLineRecords.push(...res.lineRecords);
    }
    // 全体聚合
    const agg = aggregateAll(songSummaries);
    const allClean = allPairs.filter((p) => p.cleanLine);
    const summary = {
        generatedAt: new Date().toISOString(),
        runtime: { node: process.version, platform: `${process.platform} ${process.arch}`, cwd: process.cwd(), repoRoot: repoRoot.replace(/\\/g, '/'), outDir: outDir.replace(/\\/g, '/') },
        invocation: { songs: args.songs, lines: args.lines, skipSweep: args.skipSweep, sweepSongs: args.sweepSongs, sweepLines: args.sweepLines, argv: process.argv.slice(2) },
        model: { ...model, options: PRODUCT_OPTIONS, loadMs: modelLoadMs, smoke },
        lexiconStats: lexicon.stats,
        audio: { sourcePaths: Object.fromEntries(args.songs.map((k) => [k, AUDIO_PATHS[k] || null])), decodeTiming, note: '线性插值重采样到 16 kHz 单声道（与产品 align.cjs 重采样方式一致；高采样率源直接从源率线性抽取，见 decode-audio.py 注释）' },
        referenceNote: '侧车参考（LDDC 增强 LRC / AMLL TTML）仅作为弱参照用于评分，不是人工金标；文本匹配按行内汉字的 LCS 进行，匹配率见 totals。',
        thresholds: {
            padSeconds: PAD_SECONDS, minWindowSeconds: MIN_WINDOW_SECONDS, beam: PRODUCT_BEAM, retryBeam: PRODUCT_RETRY_BEAM,
            C: { longSeconds: C_LONG_SECONDS, midSeconds: C_MID_SECONDS, vowelShare: C_VOWEL_SHARE, vowelSetSize: VOWEL_PHONES.size, union: 'C 覆盖 A/B，优先级 C>A>B>D' },
            A: { gapValleyDbfs: GAP_VALLEY_DBFS, gapProminenceDb: GAP_PROMINENCE_DB, searchHalfSec: 0.08 },
            B: { connectedProminenceDb: CONNECTED_PROMINENCE_DB },
            boundaryHitMs: BOUNDARY_HIT_SEC * 1000,
            rms: { hopMs: 5, winMs: 20, riseEdgeDiffMs: 30, riseEdgeLocalFrames: 3, riseEdgeThresholdDb: 6, riseEdgeMinDb: -55 },
            flux: { fftSize: FLUX_SIZE, winMs: (FLUX_SIZE / SAMPLE_RATE) * 1000, hopMs: 10, thresholdSigma: FLUX_THRESHOLD_SIGMA, minThreshold: 0.005, peakLocalFrames: 2, note: '用 512 点 Hann FFT（32ms）+ 10ms hop，而不是任务描述的 1024 点；理由：1024 点全行双精度 JS FFT 成本过高，512 点已足够 ±40ms 命中判定。' },
            p90: 'nearest-rank ceil(0.9n)',
            buckets: 'A=模型字边界 ±80ms RMS 谷 ≤ -38 dBFS 且 prominence ≥ 6 dB；B=非 A 且 prominence < 6 dB；C=对齐字时长 ≥ 0.60s 或（≥0.45s 且元音音素时长占比 ≥ 0.60）；D=其余；C 优先（A/B 按模型边界判定）',
            phase1: 'phones tier 去掉 sil/spn 后的连续序列，按 lexicon 中该行汉字的多 variant 精确 DP 分组；字首/字尾=组首音素起点/组末音素终点',
            lineUniform: '侧车行 start/end 按该行汉字顺序等分（行均分弱基线）',
            weakInitials: [...WEAK_INITIALS], affricates: [...AFFRICATE_INITIALS],
        },
        totals: agg.totals,
        songs: songSummaries,
        allPairsWordsErr: allPairs.map((p) => p.wordErrSec),
        allPairsPhoneErr: allPairs.map((p) => p.phoneErrSec).filter((v) => v != null && Number.isFinite(v)),
        allPairsCleanWordsErr: allClean.map((p) => p.wordErrSec),
        allPairsCleanPhoneErr: allClean.map((p) => p.phoneErrSec).filter((v) => v != null && Number.isFinite(v)),
        endAllClean: endMetrics(allPairs),
        durationAllClean: durationCorrelation(allPairs),
        bucketsAll: bucketMetrics(allPairs),
        acousticAll: acousticSummary(allPairs),
        acousticPhoneAll: sumPhoneBoundaryRows(allPhoneBoundaryRows),
        weakConsonantsAll: weakConsonantStats(allPairs, allLineRecords),
        timing: {
            decodeAndLoadMs: round(decodeTiming.reduce((a, d) => a + d.ms, 0) + modelLoadMs, 1),
            modelLoadMs, decodeMsSum: round(decodeTiming.reduce((a, d) => a + d.ms, 0), 1),
            baselineSongsMs: songProcessMs, baselineSongsMsSum: round(Object.values(songProcessMs).reduce((a, b) => a + b, 0), 1),
            alignmentComputeMsSum: round(songSummaries.reduce((a, s) => a + s.timing.alignComputeMsSum, 0), 1),
            totalSoFarMs: round(performance.now() - tStart, 1),
        },
    };
    // 全体 words/phone 误差汇总（直接用 absSummary）
    summary.startAllAggregate = {
        words: absSummary(summary.allPairsWordsErr),
        firstPhone: absSummary(summary.allPairsPhoneErr),
        cleanWords: absSummary(summary.allPairsCleanWordsErr),
        cleanFirstPhone: absSummary(summary.allPairsCleanPhoneErr),
    };
    // 清理大型数组以免 summary.json 膨胀：allPairs* 仅保留汇总
    delete summary.allPairsWordsErr; delete summary.allPairsPhoneErr;
    delete summary.allPairsCleanWordsErr; delete summary.allPairsCleanPhoneErr;
    summary.bucketsAll = bucketMetrics(allPairs);
    summary.acousticAll = acousticSummary(allPairs);
    summary.endAllClean = endMetrics(allPairs);
    summary.durationAllClean = durationCorrelation(allPairs);
    // 保存 summary（先不含 sweep）
    fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');

    // 参数扫描
    if (!args.skipSweep) {
        const tSweep = performance.now();
        const sweepSongs = args.sweepSongs.filter((k) => refs[k] && audioCache[k]);
        // 若扫描歌不在基线 songs 里，按需加载参考/音频
        for (const key of sweepSongs) {
            if (!refs[key]) {
                const f = path.join(repoRoot, 'data', 'artifacts', 'sidecar-bench', 'reference', `${key}.json`);
                refs[key] = JSON.parse(fs.readFileSync(f, 'utf8'));
            }
            if (!audioCache[key]) {
                const { wavPath } = ensureDecodedAudio(key, repoRoot, outDir, args.python);
                const wav = readWav16(wavPath);
                audioCache[key] = { wavPath, pcm: wav.samples, durationSec: wav.durationSec };
            }
        }
        summary.sweep = runSweep({ sherpa, model, lexicon, refs, audioCache, outDir, sweepSongs, sweepLines: args.sweepLines });
        summary.sweep.sweepMs = round(performance.now() - tSweep, 1);
        fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
    }
    summary.timing.totalMs = round(performance.now() - tStart, 1);
    summary.timing.wallMinutes = round(summary.timing.totalMs / 60000, 2);
    fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');

    const outRel = path.relative(repoRoot, outDir).replace(/\\/g, '/') || outDir;
    const report = generateReport(summary, { songs: args.songs, outRel, lines: args.lines, skipSweep: args.skipSweep });
    fs.writeFileSync(path.join(outDir, 'report.md'), report, 'utf8');
    console.log(`\n[done] songs=${args.songs.join(',')} lines=${summary.totals.linesSelected} matchedHan=${summary.totals.matchedHan}/${summary.totals.totalRefHan} (${(summary.totals.matchRateHan * 100).toFixed(1)}%)`);
    console.log(`[done] words MAE=${summary.startAllAggregate.words.maeMs}ms P90=${summary.startAllAggregate.words.p90Ms}ms hit100=${summary.startAllAggregate.words.hit100}; firstPhone MAE=${summary.startAllAggregate.firstPhone.maeMs}ms hit100=${summary.startAllAggregate.firstPhone.hit100}`);
    console.log(`[done] buckets A/B/C/D = ${summary.bucketsAll.A.n}/${summary.bucketsAll.B.n}/${summary.bucketsAll.C.n}/${summary.bucketsAll.D.n}; acoustic RMS hit=${summary.acousticAll.rmsEdgeHitRate} flux hit=${summary.acousticAll.fluxPeakHitRate}`);
    if (summary.sweep) console.log(`[done] sweep configs=${summary.sweep.configs.map((c) => `${c.name}:${c.error ? 'ERR' : c.words.maeMs}`).join(' | ')}`);
    console.log(`[done] out=${outDir} totalMs=${summary.timing.totalMs} (${summary.timing.wallMinutes} min)`);
}

main().catch((e) => {
    console.error(e && e.stack ? e.stack : e);
    process.exit(1);
});
