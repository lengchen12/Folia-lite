// dev/align/line-realign-p0.mjs
// P0 offline experiment for "整首重排时间轴（纯对齐模型、无 ASR）".
//
// This file never imports or starts any ASR / transcription helper. It only uses
// sherpa-onnx-node's ForcedAligner with the two shipped aligner model directories, the
// locally decoded 16 kHz audio in data/artifacts/line-realign-p0/audio, and the weak
// sidecar-derived line/token references in data/artifacts/line-realign-p0/reference.
//
// Examples:
//   .runtime/node/node.exe dev/align/line-realign-p0.mjs --stage all
//   .runtime/node/node.exe dev/align/line-realign-p0.mjs --stage search --songs my-heart,ruyuan
//   .runtime/node/node.exe dev/align/line-realign-p0.mjs --stage mismatch --songs all
//
// Results are written to data/artifacts/line-realign-p0/results/*.json. The script is
// deterministic (corruptions use a fixed seed) and does not modify audio, sidecars,
// product source, package files, or the library.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWav, resampleLinear } from './wav.mjs';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const ART = join(REPO, 'data', 'artifacts', 'line-realign-p0');
const OUT = join(ART, 'results');

const SAMPLE_RATE = 16000;
const PAD = 0.3;
const BEAM = 40;
const RETRY_BEAM = 100;
const SEED = 20261229;

const SONG_KEYS = ['my-heart', 'qinggewang', 'kuailechongbai', 'shanqiu', 'ruyuan', 'fukua', 'putaochengshushi'];
const LANG_OF = { 'my-heart': 'en' };
const WRONG_SONG_OF = {
    'my-heart': 'kuailechongbai',       // only English text available; cycling its 8 English lines
    qinggewang: 'ruyuan',
    kuailechongbai: 'shanqiu',
    shanqiu: 'fukua',
    ruyuan: 'qinggewang',
    fukua: 'putaochengshushi',
    putaochengshushi: 'kuailechongbai',
};
const ALL_SCENARIOS = [
    'clean',
    'offset_p3', 'offset_m3', 'offset_p10', 'offset_m10', 'offset_p30', 'offset_m30',
    'stretch_0.9', 'stretch_1.1',
    'jitter_0.5', 'jitter_2', 'jitter_5',
    'scramble',
];
const KEY_SCENARIOS = ['clean', 'offset_p10', 'offset_m10', 'offset_p30', 'stretch_1.1', 'jitter_2', 'jitter_5', 'scramble'];
const MISMATCH_KINDS = ['wrong-song', 'drop-line', 'add-line', 'edit-char', 'edit-heavy', 'edit-oov'];

const nowMs = () => Number(process.hrtime.bigint() / 1000000n);
const round = (v, n = 4) => Number.isFinite(v) ? Number(v.toFixed(n)) : null;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const argOf = (name) => {
    const at = process.argv.indexOf(`--${name}`);
    return at >= 0 ? process.argv[at + 1] : undefined;
};

const stage = argOf('stage') || 'all';
const songsArg = argOf('songs') || 'all';
const songs = songsArg === 'all' ? SONG_KEYS : songsArg.split(',').map(s => s.trim()).filter(Boolean);
const scenariosArg = argOf('scenarios');
const scenarios = scenariosArg
    ? (scenariosArg === 'key' ? KEY_SCENARIOS : scenariosArg.split(',').map(s => s.trim()).filter(Boolean))
    : ALL_SCENARIOS;
const strategiesArg = argOf('strategies');
const strategies = strategiesArg
    ? strategiesArg.split(',').map(s => s.trim()).filter(Boolean)
    : ['prior', 'line-dp', 'block-dp'];
const mismatchKindsArg = argOf('mismatch');
const mismatchKinds = mismatchKindsArg
    ? mismatchKindsArg.split(',').map(s => s.trim()).filter(Boolean)
    : MISMATCH_KINDS;
const blockSongsArg = argOf('block-songs');
const blockSongs = blockSongsArg
    ? (blockSongsArg === 'all' ? songs : blockSongsArg.split(',').map(s => s.trim()).filter(Boolean))
    : songs;
const blockScenariosArg = argOf('block-scenarios');
const blockScenarios = blockScenariosArg
    ? (blockScenariosArg === 'key' ? ['clean', 'offset_p10', 'offset_m10', 'offset_p30', 'stretch_1.1', 'jitter_2', 'jitter_5', 'scramble'] : blockScenariosArg.split(',').map(s => s.trim()).filter(Boolean))
    : scenarios;
const suffix = argOf('suffix') ? `-${argOf('suffix')}` : '';

const log = (...args) => console.error('[p0]', ...args);

// ---------------------------------------------------------------------------
// Models / audio / references
// ---------------------------------------------------------------------------

const MODEL_DIRS = {};
for (const lang of ['en', 'zh']) {
    const candidates = [
        join(REPO, 'data', 'components', 'models', `align-${lang}`),
        join(REPO, 'models', `align-${lang}`),
    ];
    const found = candidates.find(dir => existsSync(join(dir, 'lexicon.txt')));
    if (!found) throw new Error(`no align-${lang} model directory with lexicon.txt found`);
    MODEL_DIRS[lang] = found;
}

const perf = {
    startedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    requireMs: {},
    modelLoadMs: {},
    alignCalls: {},
    alignTotalMs: {},
    stageMs: {},
    rssMb: {},
    maxRssKb: {},
    computeAsyncAvailable: null,
    cancelSupported: false,
};
const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);
const maxRssKb = () => process.resourceUsage().maxRSS;
const markPerf = (label) => {
    perf.rssMb[label] = rssMb();
    perf.maxRssKb[label] = maxRssKb();
};

let sherpa = null;
const requireStart = nowMs();
sherpa = require('sherpa-onnx-node');
perf.requireMs.sherpa = nowMs() - requireStart;

const aligners = new Map();
const alignerFor = (lang) => {
    if (aligners.has(lang)) return aligners.get(lang);
    const dir = MODEL_DIRS[lang];
    const started = nowMs();
    const aligner = new sherpa.ForcedAligner({
        modelDir: dir,
        lexicon: join(dir, 'lexicon.txt'),
        options: { beam: BEAM, retryBeam: RETRY_BEAM },
    });
    perf.modelLoadMs[lang] = nowMs() - started;
    perf.computeAsyncAvailable = typeof aligner.computeAsync === 'function';
    aligners.set(lang, aligner);
    log(`loaded align-${lang} in ${perf.modelLoadMs[lang]}ms, rss ${rssMb()}MB`);
    return aligner;
};

const alignStats = (lang) => {
    if (!perf.alignCalls[lang]) perf.alignCalls[lang] = 0;
    if (!perf.alignTotalMs[lang]) perf.alignTotalMs[lang] = 0;
};

const alignWindow = (aligner, lang, pcm, duration, text, start, end) => {
    alignStats(lang);
    const ws = clamp(start, 0, duration);
    const we = clamp(end, 0, duration);
    if (!(we - ws >= 0.05)) return { ok: false, words: [], reason: 'window_too_short', windowStart: ws, windowEnd: we };
    const from = Math.round(ws * SAMPLE_RATE);
    const to = Math.min(pcm.length, Math.round(we * SAMPLE_RATE));
    if (to - from < SAMPLE_RATE * 0.05) return { ok: false, words: [], reason: 'window_too_short', windowStart: ws, windowEnd: we };
    const t0 = nowMs();
    let result;
    try {
        const stream = aligner.createStream();
        stream.acceptWaveform({ samples: pcm.subarray(from, to), sampleRate: SAMPLE_RATE });
        result = aligner.compute(stream, text);
    } catch (error) {
        perf.alignCalls[lang] += 1;
        perf.alignTotalMs[lang] += nowMs() - t0;
        return { ok: false, words: [], reason: `aligner_error:${error?.message || error}`, windowStart: ws, windowEnd: we };
    }
    perf.alignCalls[lang] += 1;
    perf.alignTotalMs[lang] += nowMs() - t0;
    const tier = result?.tiers?.find(entry => entry.name === 'words');
    const intervals = (tier?.intervals || []).filter(interval => interval && interval.text);
    if (intervals.length === 0) {
        return { ok: false, words: [], reason: 'no_words', windowStart: ws, windowEnd: we, resultKeys: Object.keys(result || {}) };
    }
    const words = [];
    let lastEnd = -Infinity;
    for (const interval of intervals) {
        const s = Number(interval.start);
        const e = Number(interval.end);
        if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s || s < lastEnd - 0.001) {
            return { ok: false, words: [], reason: 'non_monotonic_or_bad_interval', windowStart: ws, windowEnd: we };
        }
        lastEnd = e;
        words.push({
            text: String(interval.text),
            start: round(ws + s, 3),
            end: round(ws + e, 3),
        });
    }
    return {
        ok: true,
        words,
        reason: null,
        windowStart: ws,
        windowEnd: we,
        resultKeys: Object.keys(result || {}),
        tierNames: (result?.tiers || []).map(t => t.name),
    };
};

const normToken = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const unitsOf = (text) => {
    const pieces = String(text ?? '').match(/[\p{L}\p{N}]+/gu) || [];
    const units = [];
    for (const piece of pieces) {
        if (/[\u3400-\u9fff\uf900-\ufaff]/.test(piece)) {
            for (const ch of piece) units.push(ch.toLowerCase());
        } else {
            units.push(piece.toLowerCase());
        }
    }
    return units;
};

const matchUnits = (units, words, startWord = 0) => {
    const map = new Array(units.length).fill(-1);
    let wi = startWord;
    for (let ui = 0; ui < units.length; ui += 1) {
        const target = normToken(units[ui]);
        const limit = Math.min(words.length, wi + Math.max(6, Math.min(24, Math.max(6, units.length * 2))));
        let found = -1;
        for (let k = wi; k < limit; k += 1) {
            if (normToken(words[k].text) === target) { found = k; break; }
        }
        if (found < 0) continue;
        map[ui] = found;
        wi = found + 1;
    }
    return { map, nextWord: wi };
};

const loadSong = (key) => {
    const refPath = join(ART, 'reference', `${key}.json`);
    const wavPath = join(ART, 'audio', `${key}.wav`);
    if (!existsSync(refPath)) throw new Error(`missing reference JSON: ${refPath}`);
    if (!existsSync(wavPath)) throw new Error(`missing decoded wav: ${wavPath}`);
    const ref = JSON.parse(readFileSync(refPath, 'utf8'));
    const wav = readWav(wavPath);
    const pcm = wav.sampleRate === SAMPLE_RATE ? wav.samples : resampleLinear(wav.samples, wav.sampleRate, SAMPLE_RATE);
    const duration = pcm.length / SAMPLE_RATE;
    const lines = ref.lines.map(line => ({
        ...line,
        text: String(line.text ?? '').trim(),
        tokens: (line.tokens || []).map(t => ({ ...t })),
    }));
    return { key, ref, lines, pcm, duration, lang: LANG_OF[key] || 'zh', wavDuration: wav.durationSec };
};

const songCache = new Map();
const getSong = (key) => {
    if (!songCache.has(key)) songCache.set(key, loadSong(key));
    return songCache.get(key);
};
const energyCache = new Map();
const getEnergy = (song) => {
    if (!energyCache.has(song.key)) energyCache.set(song.key, buildEnergy(song.pcm));
    return energyCache.get(song.key);
};

// ---------------------------------------------------------------------------
// Energy envelope
// ---------------------------------------------------------------------------

const buildEnergy = (pcm) => {
    const hop = Math.round(0.01 * SAMPLE_RATE);
    const frame = Math.round(0.02 * SAMPLE_RATE);
    const hp = new Float32Array(pcm.length);
    let prev = 0;
    for (let i = 0; i < pcm.length; i += 1) {
        const x = pcm[i];
        hp[i] = x - 0.97 * prev;
        prev = x;
    }
    const n = Math.max(0, Math.floor((hp.length - frame) / hop) + 1);
    const raw = new Float32Array(n);
    for (let f = 0; f < n; f += 1) {
        let sum = 0;
        const off = f * hop;
        for (let j = 0; j < frame; j += 1) {
            const v = hp[off + j];
            sum += v * v;
        }
        raw[f] = Math.log10(sum / frame + 1e-8);
    }
    const e = new Float32Array(n);
    const prefRaw = new Float64Array(n + 1);
    for (let i = 0; i < n; i += 1) prefRaw[i + 1] = prefRaw[i] + raw[i];
    for (let f = 0; f < n; f += 1) {
        const i0 = Math.max(0, f - 7);
        const i1 = Math.min(n, f + 8);
        e[f] = (prefRaw[i1] - prefRaw[i0]) / (i1 - i0);
    }
    const pref = new Float64Array(n + 1);
    for (let i = 0; i < n; i += 1) pref[i + 1] = pref[i] + e[i];
    return { e, pref, dt: hop / SAMPLE_RATE, n, duration: pcm.length / SAMPLE_RATE };
};

const meanEnergy = (en, a, b) => {
    if (!(b > a)) return null;
    const i0 = clamp(Math.floor(a / en.dt), 0, en.n);
    const i1 = clamp(Math.ceil(b / en.dt), 0, en.n);
    if (i1 <= i0) return null;
    return (en.pref[i1] - en.pref[i0]) / (i1 - i0);
};

const contrastAt = (en, start, end) => {
    const inside = meanEnergy(en, Math.max(0, start), Math.min(en.duration, end));
    if (inside == null) return -Infinity;
    const outside = [];
    const before = meanEnergy(en, Math.max(0, start - 1), Math.min(en.duration, start));
    const after = meanEnergy(en, Math.max(0, end), Math.min(en.duration, end + 1));
    if (before != null) outside.push(before);
    if (after != null) outside.push(after);
    if (!outside.length) return inside;
    return inside - outside.reduce((a, b) => a + b, 0) / outside.length;
};

const edgeContrast = (en, start, end) => {
    const parts = [];
    const sIn = meanEnergy(en, start, Math.min(end, start + 0.3));
    const sOut = meanEnergy(en, Math.max(0, start - 0.3), start);
    if (sIn != null && sOut != null) parts.push(sIn - sOut);
    const eIn = meanEnergy(en, Math.max(start, end - 0.3), end);
    const eOut = meanEnergy(en, end, Math.min(en.duration, end + 0.3));
    if (eIn != null && eOut != null) parts.push(eIn - eOut);
    return parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : null;
};

const quantileSorted = (sorted, q) => {
    if (!sorted.length) return null;
    const idx = clamp(Math.floor(q * (sorted.length - 1)), 0, sorted.length - 1);
    return sorted[idx];
};
// ---------------------------------------------------------------------------
// Corruptions
// ---------------------------------------------------------------------------

const hashString = (s) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
};
const mulberry32 = (a) => () => {
    let t = (a += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const corrupt = (lines, scenario, seed = SEED) => {
    const out = lines.map(l => ({ ...l, tokens: (l.tokens || []).map(t => ({ ...t })) }));
    if (scenario === 'clean') return out;
    let m = scenario.match(/^offset_([pm])(\d+)$/);
    if (m) {
        const delta = Number(m[2]) * (m[1] === 'p' ? 1 : -1);
        for (const l of out) { l.start += delta; l.end += delta; }
        return out;
    }
    m = scenario.match(/^stretch_([0-9.]+)$/);
    if (m) {
        const factor = Number(m[1]);
        for (const l of out) { l.start *= factor; l.end *= factor; }
        return out;
    }
    m = scenario.match(/^jitter_([0-9.]+)$/);
    if (m) {
        const amp = Number(m[1]);
        const rng = mulberry32(seed ^ hashString(scenario));
        for (const l of out) {
            const delta = (rng() * 2 - 1) * amp;
            l.start += delta; l.end += delta;
        }
        return out;
    }
    if (scenario === 'scramble') {
        const rng = mulberry32(seed ^ hashString(scenario));
        const intervals = out.map(l => ({ start: l.start, end: l.end }));
        for (let i = intervals.length - 1; i > 0; i -= 1) {
            const j = Math.floor(rng() * (i + 1));
            [intervals[i], intervals[j]] = [intervals[j], intervals[i]];
        }
        out.forEach((l, i) => { l.start = intervals[i].start; l.end = intervals[i].end; });
        return out;
    }
    throw new Error(`unknown scenario ${scenario}`);
};

// ---------------------------------------------------------------------------
// Global affine search on the energy envelope
// ---------------------------------------------------------------------------

const lineContrast = (en, lines, scale, offset) => {
    let sum = 0;
    let n = 0;
    for (const l of lines) {
        const s = scale * l.start + offset;
        const e = scale * l.end + offset;
        if (e <= 0 || s >= en.duration) { sum -= 2; n += 1; continue; }
        const c = contrastAt(en, s, e);
        sum += Number.isFinite(c) ? c : -2;
        n += 1;
    }
    return n ? sum / n : -Infinity;
};

const searchTransforms = (en, lines, topK = 3) => {
    const coarse = [];
    for (let scale = 0.80; scale <= 1.2501; scale += 0.025) {
        for (let offset = -60; offset <= 60; offset += 1) {
            coarse.push({ scale: round(scale, 3), offset, score: lineContrast(en, lines, scale, offset) });
        }
    }
    coarse.sort((a, b) => b.score - a.score);
    const picked = [];
    for (const c of coarse) {
        if (picked.every(p => Math.abs(p.offset - c.offset) > 1.5 || Math.abs(p.scale - c.scale) > 0.04)) picked.push(c);
        if (picked.length >= Math.max(topK * 2, 6)) break;
    }
    // Refine the coarse candidates: offsets +/-1.2s step .1, scale +/-0.02 step .005.
    const refined = [];
    for (const c of picked.slice(0, Math.max(topK * 2, 6))) {
        let best = { ...c };
        for (let ds = -0.02; ds <= 0.0201; ds += 0.005) {
            const scale = round(c.scale + ds, 4);
            if (scale < 0.75 || scale > 1.3) continue;
            for (let dO = -1.2; dO <= 1.2001; dO += 0.1) {
                const offset = round(c.offset + dO, 3);
                const score = lineContrast(en, lines, scale, offset);
                if (score > best.score) best = { scale, offset, score };
            }
        }
        refined.push(best);
    }
    refined.sort((a, b) => b.score - a.score);
    const final = [];
    for (const c of refined) {
        if (final.every(p => Math.abs(p.offset - c.offset) > 0.2 || Math.abs(p.scale - c.scale) > 0.02)) final.push(c);
        if (final.length >= topK) break;
    }
    return final.map(t => ({ ...t, score: round(t.score, 4) }));
};

const energyTopStartsNear = (en, duration, dur, center, radius, topK = 2) => {
    if (dur <= 0.05 || dur > duration) return [];
    const lo = Math.max(0, center - radius);
    const hi = Math.max(lo, Math.min(duration - dur, center + radius));
    const ranked = [];
    for (let s = lo; s <= hi + 1e-6; s += 0.5) {
        const c = contrastAt(en, s, s + dur);
        ranked.push({ start: round(s, 3), score: Number.isFinite(c) ? round(c, 4) : -Infinity });
    }
    ranked.sort((a, b) => b.score - a.score);
    const picked = [];
    for (const r of ranked) {
        if (picked.every(p => Math.abs(p.start - r.start) >= Math.max(1.0, dur * 0.5))) picked.push(r);
        if (picked.length >= topK) break;
    }
    return picked;
};

// ---------------------------------------------------------------------------
// Alignment evidence / metrics
// ---------------------------------------------------------------------------

const evidenceFor = (align, line, start, end, en) => {
    const words = align.words || [];
    const units = unitsOf(line.text);
    const { map } = matchUnits(units, words, 0);
    let matched = 0;
    for (const idx of map) if (idx >= 0) matched += 1;
    const missing = units.length - matched;
    const extra = words.length - matched;
    const timedWords = words.length > 0;
    const duration = Math.max(0.01, end - start);
    let speech = 0;
    for (const w of words) speech += Math.max(0, w.end - w.start);
    let gaps = 0;
    for (let i = 1; i < words.length; i += 1) gaps += Math.max(0, words[i].start - words[i - 1].end);
    let monotonic = true;
    for (let i = 1; i < words.length; i += 1) {
        if (words[i].start < words[i - 1].start - 0.001 || words[i].start < words[i - 1].end - 0.001) monotonic = false;
    }
    let boundsOk = true;
    for (const w of words) {
        if (w.start < start - 0.01 || w.end > end + 0.01) boundsOk = false;
    }
    const durations = words.map(w => w.end - w.start);
    const sortedDur = [...durations].sort((a, b) => a - b);
    const firstDur = words.length ? words[0].end - words[0].start : null;
    const lastDur = words.length ? words[words.length - 1].end - words[words.length - 1].start : null;
    const maxWordDur = durations.length ? Math.max(...durations) : null;
    const medWordDur = sortedDur.length ? quantileSorted(sortedDur, 0.5) : null;
    const rate = units.length / duration;
    const contrast = contrastAt(en, start, end);
    const edge = edgeContrast(en, start, end);
    return {
        aligned: timedWords,
        ok: align.ok === true,
        reason: align.reason || null,
        text: line.text,
        units,
        map,
        words,
        missing,
        extra,
        matched,
        tokenMismatch: missing > 0 || extra > 0,
        monotonic,
        boundsOk,
        duration: round(duration, 3),
        rate: round(rate, 4),
        speechFrac: round(speech / duration, 4),
        gapTotal: round(gaps, 3),
        firstDur: firstDur == null ? null : round(firstDur, 3),
        lastDur: lastDur == null ? null : round(lastDur, 3),
        maxWordDur: maxWordDur == null ? null : round(maxWordDur, 3),
        medWordDur: medWordDur == null ? null : round(medWordDur, 3),
        contrast: Number.isFinite(contrast) ? round(contrast, 3) : null,
        edge: edge == null ? null : round(edge, 3),
        wordsCount: words.length,
    };
};

const alignAndEvidence = (aligner, lang, pcm, duration, en, line, start, end) => {
    const ws = clamp(start, 0, duration);
    const we = clamp(end, 0, duration);
    if (!(we - ws >= 0.05)) {
        return { ...evidenceFor({ ok: false, words: [], reason: 'window_too_short' }, line, ws, we, en), start: round(ws, 3), end: round(we, 3) };
    }
    const align = alignWindow(aligner, lang, pcm, duration, line.text, ws, we);
    return { ...evidenceFor(align, line, ws, we, en), start: round(ws, 3), end: round(we, 3) };
};

const errorStats = (errors) => {
    const abs = errors.map(v => Math.abs(v)).sort((a, b) => a - b);
    if (!abs.length) return { n: 0, mae: null, p90: null, over1: null, over15: null };
    const sum = abs.reduce((a, b) => a + b, 0);
    return {
        n: abs.length,
        mae: round(sum / abs.length, 4),
        p90: round(quantileSorted(abs, 0.9), 3),
        over1: round(abs.filter(v => v > 1).length / abs.length, 4),
        over15: round(abs.filter(v => v > 1.5).length / abs.length, 4),
    };
};

const tokenTruth = (refLine) => {
    const starts = (refLine.tokens || []).map(t => t.start);
    if (starts.length) return starts;
    // Should not happen for the benchmark references; fall back to line-relative uniform starts.
    const n = Math.max(1, unitsOf(refLine.text).length);
    return Array.from({ length: n }, (_, i) => refLine.start + (i / n) * (refLine.end - refLine.start));
};

const addC = (raw, ev, ref) => {
    if (!raw.cMissing && raw.cMissing !== 0) raw.cMissing = 0;
    if (!raw.cTotal && raw.cTotal !== 0) raw.cTotal = 0;
    if (!raw.cCrossLine && raw.cCrossLine !== 0) raw.cCrossLine = 0;
    if (!raw.cReverse && raw.cReverse !== 0) raw.cReverse = 0;
    const refStarts = tokenTruth(ref);
    raw.cTotal += refStarts.length;
    if (!ev || !ev.aligned) {
        raw.cMissing += refStarts.length;
        return;
    }
    for (let j = 0; j < Math.min(refStarts.length, ev.units.length); j += 1) {
        const wi = ev.map[j];
        if (wi >= 0) {
            const w = ev.words[wi];
            raw.c.push(w.start - refStarts[j]);
            if (w.start < ref.start - 0.5 || w.start > ref.end + 0.5) raw.cCrossLine += 1;
        } else {
            raw.cMissing += 1;
        }
    }
    for (let j = 1; j < ev.words.length; j += 1) {
        if (ev.words[j].start < ev.words[j - 1].start - 0.001) raw.cReverse += 1;
    }
};

const uniformTokenStarts = (start, end, n) => Array.from({ length: n }, (_, i) => start + (i / Math.max(1, n)) * (end - start));

// We keep raw errors per song/strategy so pooled P90/MAE are over all lines (not an average of means).
const makeRawOutput = (refLines, outputs) => {
    const raw = { a: [], b: [], c: [], uniform: [], lineFlags: [], cMissing: 0, cTotal: 0, cCrossLine: 0, cReverse: 0 };
    for (let i = 0; i < refLines.length; i += 1) {
        const ref = refLines[i];
        const out = outputs[i];
        if (!out) continue;
        raw.a.push(out.start - ref.start);
        raw.b.push(out.end - ref.end);
        const refStarts = tokenTruth(ref);
        const n = refStarts.length;
        const uni = uniformTokenStarts(out.start, out.end, n);
        for (let j = 0; j < n; j += 1) raw.uniform.push(uni[j] - refStarts[j]);
        const ev = out.evidence;
        if (ev && ev.aligned) {
            for (let j = 0; j < Math.min(n, ev.units.length); j += 1) {
                raw.cTotal += 1;
                const wi = ev.map[j];
                if (wi >= 0) {
                    raw.c.push(ev.words[wi].start - refStarts[j]);
                    if (ev.words[wi].start < ref.start - 0.5 || ev.words[wi].start > ref.end + 0.5) raw.cCrossLine += 1;
                } else {
                    raw.cMissing += 1;
                }
            }
            for (let j = 1; j < ev.words.length; j += 1) if (ev.words[j].start < ev.words[j - 1].start - 0.001) raw.cReverse += 1;
        }
        raw.lineFlags.push({
            ok: !!(ev && ev.ok && !ev.tokenMismatch && ev.monotonic && ev.boundsOk),
            reason: ev?.reason || (ev?.tokenMismatch ? 'token_mismatch' : null),
        });
    }
    return raw;
};

const metricsFromRaw = (refLineCount, raw) => {
    const okLines = raw.lineFlags.filter(f => f.ok).length;
    const failReasons = {};
    for (const f of raw.lineFlags) if (!f.ok) failReasons[f.reason || 'fail'] = (failReasons[f.reason || 'fail'] || 0) + 1;
    return {
        a: errorStats(raw.a),
        b: errorStats(raw.b),
        c: { start: errorStats(raw.c), missing: null, total: null, missingRate: null, crossLine: null, crossLineRate: null, reverse: null },
        cStructure: {
            missing: raw.cMissing || 0,
            total: raw.cTotal || 0,
            crossLine: raw.cCrossLine || 0,
            reverse: raw.cReverse || 0,
            missingRate: raw.cTotal ? round((raw.cMissing || 0) / raw.cTotal, 4) : null,
        },
        bUniform: errorStats(raw.uniform),
        okLines,
        totalLines: refLineCount,
        lineSuccessRate: refLineCount ? round(okLines / refLineCount, 4) : null,
        allLinesSuccess: refLineCount > 0 && okLines === refLineCount,
        failReasons,
    };
};

// ---------------------------------------------------------------------------
// Strategies
// ---------------------------------------------------------------------------

const padWindow = (line, duration) => ({
    start: clamp(line.start - PAD, 0, duration),
    end: clamp(line.end + PAD, 0, duration),
});

// Strategy "prior": what the current product does -- trust the old line times and align
// each line in old [start-PAD, end+PAD]. Under corrupted old times this is the do-nothing
// baseline for alignment.
const runPrior = (song, corruptLines) => {
    const { pcm, duration, lang } = song;
    const aligner = alignerFor(lang);
    const en = getEnergy(song);
    const t0 = nowMs();
    const outputs = [];
    const raw = { a: [], b: [], c: [], uniform: [], lineFlags: [], cMissing: 0, cTotal: 0, cCrossLine: 0, cReverse: 0 };
    for (const line of corruptLines) {
        const { start, end } = padWindow(line, duration);
        const ev = alignAndEvidence(aligner, lang, pcm, duration, en, line, start, end);
        const first = ev.words.length ? ev.words[0].start : start;
        const last = ev.words.length ? ev.words[ev.words.length - 1].end : end;
        outputs.push({ start: first, end: last, evidence: ev, lineStart: start, lineEnd: end });
    }
    const refLines = song.lines;
    // Build raw in the same shape as makeRawOutput.
    for (let i = 0; i < refLines.length; i += 1) {
        const ref = refLines[i];
        const out = outputs[i];
        raw.a.push(out.start - ref.start);
        raw.b.push(out.end - ref.end);
        const refStarts = tokenTruth(ref);
        const n = refStarts.length;
        const uni = uniformTokenStarts(out.start, out.end, n);
        for (let j = 0; j < n; j += 1) raw.uniform.push(uni[j] - refStarts[j]);
        const ev = out.evidence;
        addC(raw, ev, ref);
        raw.lineFlags.push({ ok: ev.ok && !ev.tokenMismatch && ev.monotonic && ev.boundsOk, reason: ev.reason || (ev.tokenMismatch ? 'token_mismatch' : null) });
    }
    return { ms: nowMs() - t0, metrics: metricsFromRaw(refLines.length, raw), raw, outputs, meta: { source: 'prior', outputs } };
};

const buildCandidate = (en, duration, source, start, end) => {
    const s = clamp(start, 0, duration);
    let e = clamp(end, 0, duration);
    if (e - s < 0.1) e = Math.min(duration, s + 0.5);
    return { source, start: round(s, 3), end: round(e, 3) };
};

const scoreEvidence = (ev, contrast, source) => {
    let score = Number.isFinite(contrast) ? contrast : -3;
    score -= 2.0 * ((ev.missing || 0) / Math.max(1, ev.units.length));
    score -= 1.0 * ((ev.extra || 0) / Math.max(1, ev.units.length));
    if (!ev.aligned) score -= 8;
    if (!ev.monotonic) score -= 3;
    if (!ev.boundsOk) score -= 3;
    // The global affine fit and the unmodified old interval are priors, not hard
    // constraints: they only break ties when the alignment evidence is close.
    if (source === 'anchor') score += 1.0;
    else if (source === 'old') score += 0.6;
    return score;
};

const dpSelect = (candsPerLine) => {
    const n = candsPerLine.length;
    const strict = (tolerance) => {
        const dp = candsPerLine.map(cs => cs.map(() => -Infinity));
        const prev = candsPerLine.map(cs => cs.map(() => -1));
        for (let j = 0; j < candsPerLine[0].length; j += 1) dp[0][j] = candsPerLine[0][j].score;
        for (let i = 1; i < n; i += 1) {
            for (let j = 0; j < candsPerLine[i].length; j += 1) {
                const c = candsPerLine[i][j];
                for (let k = 0; k < candsPerLine[i - 1].length; k += 1) {
                    const p = candsPerLine[i - 1][k];
                    if (p.end <= c.start + tolerance && c.start >= p.start - 0.001) {
                        const val = dp[i - 1][k] + c.score;
                        if (val > dp[i][j]) { dp[i][j] = val; prev[i][j] = k; }
                    }
                }
            }
        }
        let bestJ = -1;
        let bestVal = -Infinity;
        for (let j = 0; j < candsPerLine[n - 1].length; j += 1) {
            if (dp[n - 1][j] > bestVal) { bestVal = dp[n - 1][j]; bestJ = j; }
        }
        if (bestJ < 0 || !Number.isFinite(bestVal)) return null;
        const path = new Array(n);
        let j = bestJ;
        for (let i = n - 1; i >= 0; i -= 1) {
            path[i] = j;
            j = prev[i][j];
            if (i > 0 && j < 0) return null;
        }
        return { path, score: bestVal, relaxed: false };
    };
    let sel = strict(0.15);
    if (sel) return sel;
    // Relaxed fallback: always connects, paying for overlap and backwards starts.
    const dp = candsPerLine.map(cs => cs.map(() => -Infinity));
    const prev = candsPerLine.map(cs => cs.map(() => -1));
    for (let j = 0; j < candsPerLine[0].length; j += 1) dp[0][j] = candsPerLine[0][j].score;
    for (let i = 1; i < n; i += 1) {
        for (let j = 0; j < candsPerLine[i].length; j += 1) {
            const c = candsPerLine[i][j];
            for (let k = 0; k < candsPerLine[i - 1].length; k += 1) {
                const p = candsPerLine[i - 1][k];
                const overlap = Math.max(0, p.end - c.start);
                const back = Math.max(0, p.start - c.start);
                const val = dp[i - 1][k] + c.score - 5 * overlap - 5 * back;
                if (val > dp[i][j]) { dp[i][j] = val; prev[i][j] = k; }
            }
        }
    }
    let bestJ = 0;
    let bestVal = -Infinity;
    for (let j = 0; j < candsPerLine[n - 1].length; j += 1) {
        if (dp[n - 1][j] > bestVal) { bestVal = dp[n - 1][j]; bestJ = j; }
    }
    const path = new Array(n);
    let j = bestJ;
    for (let i = n - 1; i >= 0; i -= 1) {
        path[i] = j;
        j = prev[i][j];
        if (i > 0 && j < 0) j = 0;
    }
    return { path, score: bestVal, relaxed: true };
};

const runLineDp = (song, corruptLines) => {
    const { pcm, duration, lang } = song;
    const aligner = alignerFor(lang);
    const en = getEnergy(song);
    const t0 = nowMs();
    const transforms = searchTransforms(en, corruptLines, 2);
    const anchor = transforms[0];
    const candidatesPerLine = [];
    const candidateCounts = [];
    const transformMs = nowMs() - t0;
    const tCand = nowMs();
    for (const line of corruptLines) {
        const aStart = anchor.scale * line.start + anchor.offset;
        const aEnd = anchor.scale * line.end + anchor.offset;
        let anchorCand = buildCandidate(en, duration, 'anchor', aStart, aEnd);
        let dur = Math.max(0.5, Math.min(20, anchorCand.end - anchorCand.start));
        if (aEnd - aStart < 0.5) dur = Math.max(0.8, Math.min(20, line.end - line.start));
        // The old line duration is scaled by the global transform; for corruptions that preserve
        // durations (offset/jitter) this is a strong length prior; for scramble it is not.
        const oldCand = buildCandidate(en, duration, 'old', line.start, line.end);
        let cands = [anchorCand];
        if (Math.abs(oldCand.start - anchorCand.start) > 0.2) cands.push(oldCand);
        // Energy-envelope candidates near the transformed old position: a full-song grid with
        // local contrast peaks. This is the no-ASR "vocal activity / energy envelope" proposal;
        // monotonic DP + alignment evidence disambiguates between them.
        for (const near of energyTopStartsNear(en, duration, dur, aStart, 8, 2)) {
            const gridCand = buildCandidate(en, duration, 'grid', near.start, near.start + dur);
            if (cands.every(c => Math.abs(c.start - gridCand.start) > 0.2)) cands.push(gridCand);
        }
        // Deduplicate and align each candidate.
        const seen = new Set();
        const scored = [];
        for (const cand of cands) {
            const k = `${cand.start}|${cand.end}`;
            if (seen.has(k)) continue;
            seen.add(k);
            const ev = alignAndEvidence(aligner, lang, pcm, duration, en, line, cand.start, cand.end);
            const contrast = contrastAt(en, cand.start, cand.end);
            scored.push({ ...cand, contrast: round(contrast, 3), score: scoreEvidence(ev, contrast, cand.source), evidence: ev });
        }
        scored.sort((a, b) => b.score - a.score);
        candidatesPerLine.push(scored);
        candidateCounts.push(scored.length);
    }
    const candMs = nowMs() - tCand;
    const tDp = nowMs();
    const selection = dpSelect(candidatesPerLine);
    const dpMs = nowMs() - tDp;
    const raw = { a: [], b: [], c: [], uniform: [], lineFlags: [], cMissing: 0, cTotal: 0, cCrossLine: 0, cReverse: 0 };
    const outputs = [];
    for (let i = 0; i < corruptLines.length; i += 1) {
        const chosen = candidatesPerLine[i][selection.path[i]];
        const ev = chosen.evidence;
        const ref = song.lines[i];
        const refStarts = tokenTruth(ref);
        const n = refStarts.length;
        raw.a.push(chosen.start - ref.start);
        raw.b.push(chosen.end - ref.end);
        const uni = uniformTokenStarts(chosen.start, chosen.end, n);
        for (let j = 0; j < n; j += 1) raw.uniform.push(uni[j] - refStarts[j]);
        addC(raw, ev, ref);
        raw.lineFlags.push({ ok: ev.ok && !ev.tokenMismatch && ev.monotonic && ev.boundsOk, reason: ev.reason || (ev.tokenMismatch ? 'token_mismatch' : null) });
        outputs.push({
            start: chosen.start,
            end: chosen.end,
            source: chosen.source,
            contrast: chosen.contrast,
            score: round(chosen.score, 3),
            evidence: ev,
            lineStart: chosen.start,
            lineEnd: chosen.end,
        });
    }
    return {
        ms: nowMs() - t0,
        metrics: metricsFromRaw(song.lines.length, raw),
        raw,
        outputs,
        meta: {
            transforms: transforms.slice(0, 2),
            anchorTransform: anchor,
            candidateCounts,
            candidateAlignMs: candMs,
            transformMs,
            dpMs,
            relaxed: selection.relaxed,
            sourceCounts: outputs.reduce((acc, o) => { acc[o.source] = (acc[o.source] || 0) + 1; return acc; }, {}),
            sampleCandidates: candidatesPerLine.slice(0, 6).map(cs => cs.map(c => ({
                start: c.start, end: c.end, source: c.source, score: round(c.score, 3), contrast: c.contrast,
                aligned: c.evidence.aligned, ok: c.evidence.ok, reason: c.evidence.reason,
                missing: c.evidence.missing, extra: c.evidence.extra, tokenMismatch: c.evidence.tokenMismatch,
                speechFrac: c.evidence.speechFrac, words: c.evidence.words.length,
            }))),
        },
    };
};

// Strategy "block-dp": align pairs of adjacent lines in a wider window, take the non-pinned
// interior boundary of each line from the pair (line i's end from pair (i,i+1); line i+1's
// start from pair (i,i+1)), fall back to the globally transformed old interval, and run a
// monotonic DP.
const runBlockDp = (song, corruptLines) => {
    const { pcm, duration, lang } = song;
    const aligner = alignerFor(lang);
    const en = getEnergy(song);
    const t0 = nowMs();
    const transforms = searchTransforms(en, corruptLines, 1);
    const transform = transforms[0];
    const tTransform = nowMs() - t0;
    const n = corruptLines.length;
    const startCand = new Array(n).fill(null);
    const endCand = new Array(n).fill(null);
    const pairMsStart = nowMs();
    let pairCount = 0;
    for (let i = 0; i + 1 < n; i += 1) {
        const a = corruptLines[i];
        const b = corruptLines[i + 1];
        const ws = clamp(transform.scale * a.start + transform.offset - PAD, 0, duration);
        const we = clamp(transform.scale * b.end + transform.offset + PAD, 0, duration);
        if (!(we - ws >= 0.2)) continue;
        const text = `${a.text} ${b.text}`;
        const align = alignWindow(aligner, lang, pcm, duration, text, ws, we);
        pairCount += 1;
        if (!align.ok) continue;
        const words = align.words;
        const unitsA = unitsOf(a.text);
        const unitsB = unitsOf(b.text);
        const mA = matchUnits(unitsA, words, 0);
        const mAok = mA.map.every(idx => idx >= 0);
        const startBFrom = mA.nextWord;
        const mB = matchUnits(unitsB, words, startBFrom);
        const mBok = mB.map.every(idx => idx >= 0);
        if (!mAok || !mBok) continue;
        const lastA = mA.map[mA.map.length - 1];
        const firstB = mB.map[0];
        if (firstB < 0 || lastA < 0 || lastA >= firstB) continue;
        // Line i's end and line i+1's start are not pinned to the pair window boundaries.
        endCand[i] = { value: words[lastA].end, transform: 'block', pair: i };
        startCand[i + 1] = { value: words[firstB].start, transform: 'block', pair: i };
    }
    const pairMs = nowMs() - pairMsStart;
    const tLine = nowMs();
    const candidatesPerLine = [];
    for (let i = 0; i < n; i += 1) {
        const line = corruptLines[i];
        const tStart = transform.scale * line.start + transform.offset;
        const tEnd = transform.scale * line.end + transform.offset;
        const fallback = buildCandidate(en, duration, 'fallback', tStart, tEnd);
        const cands = [];
        const bStart = startCand[i]?.value;
        const bEnd = endCand[i]?.value;
        let blockStart = bStart ?? tStart;
        let blockEnd = bEnd ?? tEnd;
        if (!(blockEnd - blockStart >= 0.1)) blockEnd = blockStart + Math.max(0.5, tEnd - tStart);
        if (blockStart >= 0 && blockEnd <= duration && blockEnd > blockStart + 0.05) {
            cands.push({ source: 'block', start: round(clamp(blockStart, 0, duration), 3), end: round(clamp(blockEnd, 0, duration), 3) });
        }
        cands.push({ ...fallback, source: 'fallback' });
        const scored = [];
        for (const cand of cands) {
            // Validate the block-derived candidate with a normal line alignment; this is also
            // the alignment used for c on that line.
            const ev = alignAndEvidence(aligner, lang, pcm, duration, en, line, cand.start, cand.end);
            const contrast = contrastAt(en, cand.start, cand.end);
            let score = scoreEvidence(ev, contrast, cand.source === 'block' ? 'grid' : cand.source);
            if (cand.source === 'block') score += 0.25;
            scored.push({ ...cand, contrast: round(contrast, 3), score, evidence: ev });
        }
        scored.sort((a, b) => b.score - a.score);
        candidatesPerLine.push(scored);
    }
    const lineMs = nowMs() - tLine;
    const selection = dpSelect(candidatesPerLine);
    const raw = { a: [], b: [], c: [], uniform: [], lineFlags: [], cMissing: 0, cTotal: 0, cCrossLine: 0, cReverse: 0 };
    const outputs = [];
    for (let i = 0; i < n; i += 1) {
        const chosen = candidatesPerLine[i][selection.path[i]];
        const ev = chosen.evidence;
        const ref = song.lines[i];
        const refStarts = tokenTruth(ref);
        const count = refStarts.length;
        raw.a.push(chosen.start - ref.start);
        raw.b.push(chosen.end - ref.end);
        const uni = uniformTokenStarts(chosen.start, chosen.end, count);
        for (let j = 0; j < count; j += 1) raw.uniform.push(uni[j] - refStarts[j]);
        addC(raw, ev, ref);
        raw.lineFlags.push({ ok: ev.ok && !ev.tokenMismatch && ev.monotonic && ev.boundsOk, reason: ev.reason || (ev.tokenMismatch ? 'token_mismatch' : null) });
        outputs.push({ start: chosen.start, end: chosen.end, source: chosen.source, contrast: chosen.contrast, score: round(chosen.score, 3), evidence: ev, lineStart: chosen.start, lineEnd: chosen.end });
    }
    return {
        ms: nowMs() - t0,
        metrics: metricsFromRaw(n, raw),
        raw,
        outputs,
        meta: {
            transform,
            pairAlignMs: pairMs,
            pairCount,
            lineAlignMs: lineMs,
            transformMs: tTransform,
            relaxed: selection.relaxed,
            sourceCounts: outputs.reduce((acc, o) => { acc[o.source] = (acc[o.source] || 0) + 1; return acc; }, {}),
        },
    };
};

// ---------------------------------------------------------------------------
// Stage: baseline
// ---------------------------------------------------------------------------

const writeJson = (name, value) => {
    mkdirSync(OUT, { recursive: true });
    const fileName = name.endsWith('.json') ? name.replace(/\.json$/, `${suffix}.json`) : name;
    const path = join(OUT, fileName);
    writeFileSync(path, JSON.stringify(value, null, 2), 'utf8');
    log(`wrote ${path}`);
};

const stageBaseline = () => {
    const tStage = nowMs();
    const perSong = [];
    for (const key of songs) {
        const song = getSong(key);
        const aligner = alignerFor(song.lang);
        const en = getEnergy(song);
        const t0 = nowMs();
        const outputs = [];
        const raw = { a: [], b: [], c: [], uniform: [], lineFlags: [], cMissing: 0, cTotal: 0, cCrossLine: 0, cReverse: 0 };
        for (const line of song.lines) {
            const window = padWindow(line, song.duration);
            const ev = alignAndEvidence(aligner, song.lang, song.pcm, song.duration, en, line, window.start, window.end);
            const first = ev.words.length ? ev.words[0].start : window.start;
            const last = ev.words.length ? ev.words[ev.words.length - 1].end : window.end;
            outputs.push({ start: first, end: last, evidence: ev, lineStart: window.start, lineEnd: window.end });
            const refStarts = tokenTruth(line);
            const count = refStarts.length;
            raw.a.push(first - line.start);
            raw.b.push(last - line.end);
            const uni = uniformTokenStarts(first, last, count);
            for (let j = 0; j < count; j += 1) raw.uniform.push(uni[j] - refStarts[j]);
            addC(raw, ev, line);
            raw.lineFlags.push({ ok: ev.ok && !ev.tokenMismatch && ev.monotonic && ev.boundsOk, reason: ev.reason || (ev.tokenMismatch ? 'token_mismatch' : null) });
        }
        const cleanOld = {
            a: errorStats(song.lines.map(() => 0)),
            b: errorStats(song.lines.map(() => 0)),
            bUniform: errorStats(song.lines.flatMap(line => {
                const refStarts = tokenTruth(line);
                const uni = uniformTokenStarts(line.start, line.end, refStarts.length);
                return uni.map((u, j) => u - refStarts[j]);
            })),
        };
        perSong.push({
            song: key,
            lang: song.lang,
            audioSec: round(song.duration, 2),
            lines: song.lines.length,
            tokens: song.lines.reduce((acc, l) => acc + tokenTruth(l).length, 0),
            cleanOld,
            cleanWindow: metricsFromRaw(song.lines.length, raw),
            cleanWindowRaw: raw,
            ms: nowMs() - t0,
            outputs: outputs.map(o => ({ start: o.start, end: o.end, evidence: { ...o.evidence, words: o.evidence.words } })),
        });
        log(`baseline ${key}: ${song.lines.length} lines, ${nowMs() - t0}ms`);
    }
    const allRaw = { a: [], b: [], c: [], uniform: [], lineFlags: [], cMissing: 0, cTotal: 0, cCrossLine: 0, cReverse: 0 };
    for (const s of perSong) {
        for (const k of ['a', 'b', 'c', 'uniform']) allRaw[k].push(...s.cleanWindowRaw[k]);
        allRaw.lineFlags.push(...s.cleanWindowRaw.lineFlags);
        allRaw.cMissing += s.cleanWindowRaw.cMissing || 0;
        allRaw.cTotal += s.cleanWindowRaw.cTotal || 0;
        allRaw.cCrossLine += s.cleanWindowRaw.cCrossLine || 0;
        allRaw.cReverse += s.cleanWindowRaw.cReverse || 0;
    }
    const aggregate = metricsFromRaw(perSong.reduce((a, s) => a + s.lines, 0), allRaw);
    const result = {
        generatedAt: new Date().toISOString(),
        stageMs: nowMs() - tStage,
        aggregate,
        perSong: perSong.map(({ cleanWindowRaw, outputs, ...rest }) => rest),
        perfIfFirst: { modelLoadMs: perf.modelLoadMs, requireMs: perf.requireMs },
    };
    writeJson('baseline.json', result);
    markPerf('baseline');
    return result;
};

// ---------------------------------------------------------------------------
// Stage: search
// ---------------------------------------------------------------------------

const runStrategy = (name, song, corruptLines) => {
    if (name === 'prior') return runPrior(song, corruptLines);
    if (name === 'line-dp') return runLineDp(song, corruptLines);
    if (name === 'block-dp') return runBlockDp(song, corruptLines);
    throw new Error(`unknown strategy ${name}`);
};

const stageSearch = () => {
    const tStage = nowMs();
    const perSong = [];
    for (const scenario of scenarios) {
        for (const key of songs) {
            const song = getSong(key);
            const corruptLines = corrupt(song.lines, scenario, SEED);
            const oldRaw = makeRawOutput(song.lines, corruptLines.map(l => ({ start: l.start, end: l.end, evidence: null })));
            const oldMetrics = metricsFromRaw(song.lines.length, oldRaw);
            const entry = {
                song: key,
                scenario,
                lines: corruptLines.length,
                old: {
                    a: oldMetrics.a,
                    b: oldMetrics.b,
                    bUniform: oldMetrics.bUniform,
                    raw: oldRaw,
                },
                strategies: {},
            };
            for (const strategy of strategies) {
                if (strategy === 'block-dp' && (!blockSongs.includes(key) || !blockScenarios.includes(scenario))) continue;
                const r = runStrategy(strategy, song, corruptLines);
                entry.strategies[strategy] = {
                    metrics: r.metrics,
                    raw: r.raw,
                    meta: r.meta,
                    ms: r.ms,
                };
                log(`search ${scenario} ${key} ${strategy}: aMAE=${r.metrics.a.mae} aP90=${r.metrics.a.p90} bMAE=${r.metrics.b.mae} bP90=${r.metrics.b.p90} cMAE=${r.metrics.c.start.mae} cMissing=${r.raw.lineFlags.filter(f => !f.ok).length} ok=${r.metrics.okLines}/${r.metrics.totalLines} ${r.ms}ms`);
            }
            perSong.push(entry);
        }
    }
    // Aggregate per scenario/strategy by pooling raw arrays.
    const aggregate = {};
    for (const scenario of scenarios) {
        const entries = perSong.filter(e => e.scenario === scenario);
        aggregate[scenario] = { old: {}, strategies: {} };
        aggregate[scenario].old = metricsFromRaw(
            entries.reduce((a, e) => a + e.lines, 0),
            {
                a: entries.flatMap(e => e.old.raw.a),
                b: entries.flatMap(e => e.old.raw.b),
                c: [],
                uniform: entries.flatMap(e => e.old.raw.uniform),
                lineFlags: [],
                cMissing: 0,
                cTotal: 0,
                cCrossLine: 0,
                cReverse: 0,
            },
        );
        for (const strategy of strategies) {
            const rows = entries.filter(e => e.strategies[strategy]);
            if (!rows.length) continue;
            const raw = {
                a: rows.flatMap(e => e.strategies[strategy].raw.a),
                b: rows.flatMap(e => e.strategies[strategy].raw.b),
                c: rows.flatMap(e => e.strategies[strategy].raw.c),
                uniform: rows.flatMap(e => e.strategies[strategy].raw.uniform),
                lineFlags: rows.flatMap(e => e.strategies[strategy].raw.lineFlags),
                cMissing: rows.reduce((a, e) => a + (e.strategies[strategy].raw.cMissing || 0), 0),
                cTotal: rows.reduce((a, e) => a + (e.strategies[strategy].raw.cTotal || 0), 0),
                cCrossLine: rows.reduce((a, e) => a + (e.strategies[strategy].raw.cCrossLine || 0), 0),
                cReverse: rows.reduce((a, e) => a + (e.strategies[strategy].raw.cReverse || 0), 0),
            };
            aggregate[scenario].strategies[strategy] = metricsFromRaw(
                rows.reduce((a, e) => a + e.lines, 0),
                raw,
            );
        }
    }
    const result = {
        generatedAt: new Date().toISOString(),
        stageMs: nowMs() - tStage,
        scenarios,
        strategies,
        blockSongs,
        blockScenarios,
        aggregate,
        perSong: perSong.map(e => ({
            ...e,
            old: { ...e.old, raw: undefined },
            strategies: Object.fromEntries(Object.entries(e.strategies).map(([k, v]) => [k, { ...v, raw: undefined }])),
        })),
        rawBySongScenario: perSong.map(e => ({
            song: e.song,
            scenario: e.scenario,
            old: e.old.raw,
            strategies: Object.fromEntries(Object.entries(e.strategies).map(([k, v]) => [k, { raw: v.raw, meta: v.meta }])),
        })),
    };
    writeJson('search.json', result);
    markPerf('search');
    return result;
};

// ---------------------------------------------------------------------------
// Stage: mismatch detection
// ---------------------------------------------------------------------------

const replaceFirstCharAt = (text, replacement) => {
    const chars = Array.from(text);
    for (let i = 0; i < chars.length; i += 1) {
        if (/[\u3400-\u9fff]/.test(chars[i])) {
            chars[i] = replacement;
            return chars.join('');
        }
    }
    return null;
};
const replaceFirstWord = (text, replacement) => {
    return String(text).replace(/[\p{L}\p{N}']+/u, replacement);
};
const commonZh = ['的', '一', '是', '不', '了', '人', '我', '在', '有', '他', '这', '为', '之', '大', '来', '以', '个', '中', '上', '们'];
const commonEn = ['love', 'night', 'dream', 'heart', 'time', 'fire', 'sky', 'rain', 'light', 'home'];
const rareReplace = (text) => replaceFirstCharAt(text, '龘') ?? replaceFirstWord(text, 'qzxv');

const buildMismatch = (song, kind) => {
    const { key, lines } = song;
    const variant = lines.map(l => ({ ...l, tokens: (l.tokens || []).map(t => ({ ...t })), changed: false }));
    if (kind === 'wrong-song') {
        const wrongRef = getSong(WRONG_SONG_OF[key]).ref;
        let wrongLines = wrongRef.lines.filter(l => String(l.text ?? '').trim());
        if (key === 'my-heart') wrongLines = wrongLines.filter(l => /^[\x00-\x7F]+$/.test(l.text));
        const nonempty = wrongLines.map(l => l.text.trim()).filter(Boolean);
        for (let i = 0; i < variant.length; i += 1) {
            variant[i].text = nonempty[i % nonempty.length];
            variant[i].changed = true;
        }
        return { lines: variant, changedIndices: variant.map((_, i) => i), meta: { wrongSong: WRONG_SONG_OF[key] } };
    }
    if (kind === 'drop-line') {
        const removed = Math.floor(variant.length / 3);
        const kept = variant.filter((_, i) => i !== removed);
        return { lines: kept, changedIndices: [], removedIndex: removed, meta: { removedText: variant[removed]?.text, removedStart: variant[removed]?.start, removedEnd: variant[removed]?.end } };
    }
    if (kind === 'add-line') {
        let gapIndex = 0;
        let bestGap = -Infinity;
        for (let i = 0; i + 1 < variant.length; i += 1) {
            const gap = variant[i + 1].start - variant[i].end;
            if (gap > bestGap) { bestGap = gap; gapIndex = i; }
        }
        const wrongRef = getSong(WRONG_SONG_OF[key]).ref;
        const fakeText = wrongRef.lines.find(l => String(l.text ?? '').trim() && /^[\u3400-\u9fff]/.test(l.text.trim()))?.text.trim()
            || wrongRef.lines.find(l => String(l.text ?? '').trim())?.text.trim()
            || 'fake line';
        const nUnits = Math.max(1, unitsOf(fakeText).length);
        const dur = clamp(nUnits * 0.35 + 0.2, 0.8, 4.0);
        const gapStart = variant[gapIndex].end;
        const gapEnd = variant[gapIndex + 1].start;
        const usable = Math.max(0.2, gapEnd - gapStart - 0.2);
        const fakeDur = Math.min(dur, usable);
        const fakeStart = gapStart + (gapEnd - gapStart - fakeDur) / 2;
        const fake = { text: fakeText, tokens: [], start: round(fakeStart, 3), end: round(fakeStart + fakeDur, 3), changed: true, fake: true };
        const inserted = [...variant.slice(0, gapIndex + 1), fake, ...variant.slice(gapIndex + 1)];
        return { lines: inserted, changedIndices: [gapIndex + 1], fakeIndex: gapIndex + 1, meta: { gapIndex, gap: round(bestGap, 3), fakeText } };
    }
    if (kind === 'edit-char') {
        const changedIndices = [];
        for (let i = 0; i < variant.length; i += 1) {
            if (i % 2 !== 0) continue;
            const text = variant[i].text;
            let replacement = commonZh[(i * 7 + 3) % commonZh.length];
            if (/[\u3400-\u9fff]/.test(text)) {
                const old = Array.from(text).find(ch => /[\u3400-\u9fff]/.test(ch));
                if (replacement === old) replacement = commonZh[(i * 7 + 4) % commonZh.length];
                const next = replaceFirstCharAt(text, replacement);
                if (next && next !== text) { variant[i].text = next; variant[i].changed = true; changedIndices.push(i); }
            } else {
                const words = text.match(/[\p{L}\p{N}']+/gu) || [];
                const old = words[0];
                let rep = commonEn[(i * 3) % commonEn.length];
                if (rep.toLowerCase() === String(old).toLowerCase()) rep = commonEn[(i * 3 + 1) % commonEn.length];
                const next = replaceFirstWord(text, rep);
                if (next !== text) { variant[i].text = next; variant[i].changed = true; changedIndices.push(i); }
            }
        }
        return { lines: variant, changedIndices, meta: { mode: 'one common character/word in every other line' } };
    }
    if (kind === 'edit-heavy') {
        const changedIndices = [];
        for (let i = 0; i < variant.length; i += 1) {
            const chars = Array.from(variant[i].text);
            let k = 0;
            const next = chars.map((ch) => {
                if (/[\u3400-\u9fff]/.test(ch)) {
                    if (k % 3 === 1) {
                        k += 1;
                        return commonZh[(i + k * 5) % commonZh.length];
                    }
                    k += 1;
                    return ch;
                }
                return ch;
            }).join('');
            if (next !== variant[i].text && /[\u3400-\u9fff]/.test(variant[i].text)) {
                variant[i].text = next;
                variant[i].changed = true;
                changedIndices.push(i);
            } else {
                // English lines: replace every third word.
                let idx = 0;
                const words = variant[i].text.split(/(\s+)/);
                const changed = words.map((part) => {
                    if (/[\p{L}\p{N}']+/u.test(part)) {
                        idx += 1;
                        if (idx % 3 === 1) return commonEn[(i + idx) % commonEn.length];
                    }
                    return part;
                }).join('');
                if (changed !== variant[i].text) {
                    variant[i].text = changed;
                    variant[i].changed = true;
                    changedIndices.push(i);
                }
            }
        }
        return { lines: variant, changedIndices, meta: { mode: 'every 3rd character/word in every line' } };
    }
    if (kind === 'edit-oov') {
        const changedIndices = [];
        for (let i = 0; i < variant.length; i += 1) {
            if (i % 2 !== 0) continue;
            const next = rareReplace(variant[i].text);
            if (next && next !== variant[i].text) {
                variant[i].text = next;
                variant[i].changed = true;
                changedIndices.push(i);
            }
        }
        return { lines: variant, changedIndices, meta: { mode: 'unseen character/word in every other line' } };
    }
    throw new Error(`unknown mismatch kind ${kind}`);
};

const cleanEvidenceCache = new Map();
const evidenceForLineCached = (song, line) => {
    const key = `${song.key}|${line.text}|${round(line.start, 3)}|${round(line.end, 3)}`;
    if (cleanEvidenceCache.has(key)) return cleanEvidenceCache.get(key);
    const aligner = alignerFor(song.lang);
    const en = getEnergy(song);
    const ev = alignAndEvidence(aligner, song.lang, song.pcm, song.duration, en, line, line.start, line.end);
    cleanEvidenceCache.set(key, ev);
    return ev;
};

const energyActivity = (en) => {
    const sorted = Array.from(en.e).sort((a, b) => a - b);
    const median = quantileSorted(sorted, 0.5);
    const p75 = quantileSorted(sorted, 0.75);
    const threshold = median + 0.25 * (p75 - median);
    const highIdx = [];
    for (let i = 0; i < en.n; i += 1) if (en.e[i] >= threshold) highIdx.push(i);
    return { threshold, highIdx };
};

const unexplainedEnergy = (en, windows) => {
    const { highIdx } = energyActivity(en);
    const total = highIdx.length || 1;
    let uncovered = 0;
    for (const f of highIdx) {
        const t = (f + 0.5) * en.dt;
        let covered = false;
        for (const w of windows) {
            if (t >= w.start && t <= w.end) { covered = true; break; }
        }
        if (!covered) uncovered += 1;
    }
    return { highFrames: highIdx.length, uncoveredFrames: uncovered, uncoveredFrac: round(uncovered / total, 4) };
};

const continuousSignals = ['rate', 'firstDur', 'lastDur', 'maxWordDur', 'medWordDur', 'speechFrac', 'gapTotal', 'contrast', 'edge'];

const calibrateSignals = (cleanEvBySong) => {
    const values = {};
    for (const s of continuousSignals) values[s] = [];
    for (const rows of Object.values(cleanEvBySong)) {
        for (const ev of rows) {
            if (!ev.aligned || ev.tokenMismatch) continue;
            for (const s of continuousSignals) {
                if (Number.isFinite(ev[s])) values[s].push(ev[s]);
            }
        }
    }
    const thresholds = {};
    for (const s of continuousSignals) {
        const sorted = values[s].sort((a, b) => a - b);
        thresholds[s] = {
            p01: quantileSorted(sorted, 0.01),
            p05: quantileSorted(sorted, 0.05),
            p95: quantileSorted(sorted, 0.95),
            p99: quantileSorted(sorted, 0.99),
            min: sorted[0] ?? null,
            max: sorted[sorted.length - 1] ?? null,
            median: quantileSorted(sorted, 0.5),
        };
    }
    return thresholds;
};

const lineSignalFlags = (ev, thresholds) => {
    const flags = {};
    const empty = !ev.aligned;
    flags.empty = empty;
    flags.tokenMismatch = !!ev.tokenMismatch;
    flags.nonMonotonic = !ev.monotonic;
    flags.outOfBounds = !ev.boundsOk;
    const range = (s) => {
        const t = thresholds[s];
        if (!t || !Number.isFinite(ev[s])) return true;
        return ev[s] >= t.p01 && ev[s] <= t.p99;
    };
    flags.rateOut = !empty && !range('rate');
    flags.firstDurOut = !empty && !range('firstDur');
    flags.lastDurOut = !empty && !range('lastDur');
    flags.maxWordDurOut = !empty && !range('maxWordDur');
    flags.medWordDurOut = !empty && !range('medWordDur');
    flags.speechFracOut = !empty && !range('speechFrac');
    flags.gapTotalOut = !empty && !range('gapTotal');
    flags.contrastLow = !empty && Number.isFinite(ev.contrast) && ev.contrast < thresholds.contrast.p01;
    flags.edgeLow = !empty && ev.edge != null && ev.edge < thresholds.edge.p01;
    flags.combined = flags.empty || flags.tokenMismatch || flags.nonMonotonic || flags.outOfBounds
        || flags.rateOut || flags.firstDurOut || flags.lastDurOut || flags.maxWordDurOut
        || flags.medWordDurOut || flags.speechFracOut || flags.gapTotalOut || flags.contrastLow || flags.edgeLow;
    flags.binary = flags.empty || flags.tokenMismatch || flags.nonMonotonic || flags.outOfBounds;
    return flags;
};

const stageMismatch = () => {
    const tStage = nowMs();
    // Build clean evidence on exact reference line windows and calibrate thresholds.
    const cleanEvBySong = {};
    for (const key of songs) {
        const song = getSong(key);
        const rows = song.lines.map(line => evidenceForLineCached(song, line));
        cleanEvBySong[key] = rows;
    }
    const thresholds = calibrateSignals(cleanEvBySong);
    const songSummary = [];
    for (const key of songs) {
        const song = getSong(key);
        const en = getEnergy(song);
        const cleanRows = cleanEvBySong[key];
        const cleanFlags = cleanRows.map(ev => lineSignalFlags(ev, thresholds));
        const cleanEnergy = unexplainedEnergy(en, song.lines.map(l => ({ start: l.start, end: l.end })));
        const clean = {
            lines: cleanRows.length,
            flagCounts: cleanFlags.reduce((acc, f) => { for (const [k, v] of Object.entries(f)) if (v) acc[k] = (acc[k] || 0) + 1; return acc; }, {}),
            combinedLines: cleanFlags.filter(f => f.combined).length,
            cleanEnergy,
            rows: cleanRows.map((ev, i) => ({ index: i, flags: cleanFlags[i], ev })),
        };
        const variants = {};
        for (const kind of mismatchKinds) {
            const built = buildMismatch(song, kind);
            const rows = built.lines.map(line => {
                const ev = evidenceForLineCached(song, line);
                return { line, ev, flags: lineSignalFlags(ev, thresholds) };
            });
            const flagCounts = {};
            const changedFlagCounts = {};
            let changedTotal = 0;
            let changedCombined = 0;
            let changedBinary = 0;
            for (let i = 0; i < rows.length; i += 1) {
                const row = rows[i];
                for (const [k, v] of Object.entries(row.flags)) {
                    if (v) flagCounts[k] = (flagCounts[k] || 0) + 1;
                }
                if (row.line.changed) {
                    changedTotal += 1;
                    if (row.flags.combined) changedCombined += 1;
                    if (row.flags.binary) changedBinary += 1;
                    for (const [k, v] of Object.entries(row.flags)) {
                        if (v) changedFlagCounts[k] = (changedFlagCounts[k] || 0) + 1;
                    }
                }
            }
            const energy = unexplainedEnergy(en, rows.map(r => ({ start: r.line.start, end: r.line.end })));
            const deltaUnexplained = round(energy.uncoveredFrac - cleanEnergy.uncoveredFrac, 4);
            variants[kind] = {
                lines: rows.length,
                changedTotal,
                changedCombined,
                changedCombinedRate: changedTotal ? round(changedCombined / changedTotal, 4) : null,
                changedBinaryRate: changedTotal ? round(changedBinary / changedTotal, 4) : null,
                flagCounts,
                changedFlagCounts,
                songAnyLineCombined: rows.some(r => r.flags.combined),
                songAnyLineBinary: rows.some(r => r.flags.binary),
                unexplainedEnergy: energy,
                deltaUnexplained,
                meta: built.meta,
                changedExamples: rows.filter(r => r.line.changed).slice(0, 3).map(r => ({
                    text: r.line.text,
                    start: r.line.start,
                    end: r.line.end,
                    flags: r.flags,
                    reason: r.ev.reason,
                    missing: r.ev.missing,
                    extra: r.ev.extra,
                    rate: r.ev.rate,
                    contrast: r.ev.contrast,
                    firstDur: r.ev.firstDur,
                    speechFrac: r.ev.speechFrac,
                    words: r.ev.words.map(w => w.text),
                })),
            };
        }
        songSummary.push({ song: key, clean, variants });
        log(`mismatch ${key}: clean combined lines ${clean.combinedLines}/${clean.lines}; ${Object.entries(variants).map(([k, v]) => `${k}: changed=${v.changedCombined}/${v.changedTotal} any=${v.songAnyLineCombined} dUnexp=${v.deltaUnexplained}`).join(' | ')}`);
    }
    const result = {
        generatedAt: new Date().toISOString(),
        stageMs: nowMs() - tStage,
        thresholds,
        mismatchKinds,
        perSong: songSummary,
    };
    writeJson('mismatch.json', result);
    markPerf('mismatch');
    return result;
};

// ---------------------------------------------------------------------------
// Stage: perf
// ---------------------------------------------------------------------------

const stagePerf = () => {
    const tStage = nowMs();
    const song = getSong('qinggewang');
    const aligner = alignerFor(song.lang);
    const line = song.lines[Math.floor(song.lines.length / 2)];
    const center = line.start;
    const windowResults = [];
    for (const sec of [2, 5, 10, 20, 30]) {
        let ws = Math.max(0, center - sec / 2);
        let we = Math.min(song.duration, ws + sec);
        ws = Math.max(0, we - sec);
        const times = [];
        let words = 0;
        for (let rep = 0; rep < 3; rep += 1) {
            const t0 = nowMs();
            const al = alignWindow(aligner, song.lang, song.pcm, song.duration, line.text, ws, we);
            times.push(nowMs() - t0);
            words = al.words.length;
        }
        times.sort((a, b) => a - b);
        windowResults.push({ seconds: sec, medianMs: times[1], minMs: times[0], maxMs: times[2], words, text: line.text });
    }
    // Check whether compute() blocks the event loop (it is a synchronous native call).
    let timerFired = false;
    const timer = setTimeout(() => { timerFired = true; }, 0);
    const t0 = nowMs();
    alignWindow(aligner, song.lang, song.pcm, song.duration, line.text, Math.max(0, center - 2), Math.min(song.duration, center + 2));
    const blockMs = nowMs() - t0;
    clearTimeout(timer);
    const result = {
        generatedAt: new Date().toISOString(),
        stageMs: nowMs() - tStage,
        modelDirs: MODEL_DIRS,
        loadMs: perf.modelLoadMs,
        requireMs: perf.requireMs,
        alignCalls: perf.alignCalls,
        alignTotalMs: perf.alignTotalMs,
        avgAlignMs: Object.fromEntries(Object.entries(perf.alignCalls).map(([k, v]) => [k, round(perf.alignTotalMs[k] / Math.max(1, v), 2)])),
        rssMb: perf.rssMb,
        maxRssKb: perf.maxRssKb,
        windowBenchmark: windowResults,
        blocking: { alignCallMs: blockMs, timerFiredDuringCall: timerFired, computeAsyncAvailable: perf.computeAsyncAvailable, cancelSupported: false },
        peakRssMb: rssMb(),
        maxRssReported: maxRssKb(),
    };
    writeJson('perf.json', result);
    return result;
};

// Diagnostic only: how identifiable is the global affine transform from the energy envelope
// alone, under each corruption? No alignment is run here.
const stageTransform = () => {
    const per = [];
    for (const scenario of scenarios) {
        for (const key of songs) {
            const song = getSong(key);
            const en = getEnergy(song);
            const corruptLines = corrupt(song.lines, scenario, SEED);
            const t0 = nowMs();
            const top = searchTransforms(en, corruptLines, 5);
            const best = top[0];
            const second = top[1] || null;
            per.push({
                song: key,
                scenario,
                ms: nowMs() - t0,
                best,
                second,
                gap: second ? round(best.score - second.score, 4) : null,
                errStart: round(Math.abs(best.scale * 1 + best.offset), 3),
            });
        }
    }
    const result = { generatedAt: new Date().toISOString(), per };
    writeJson('transforms.json', result);
    return result;
};

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const run = () => {
    const stages = stage === 'all' ? ['baseline', 'search', 'mismatch', 'perf'] : stage.split(',');
    const results = {};
    for (const s of stages) {
        const t0 = nowMs();
        if (s === 'baseline') results.baseline = stageBaseline();
        else if (s === 'search') results.search = stageSearch();
        else if (s === 'mismatch') results.mismatch = stageMismatch();
        else if (s === 'perf') results.perf = stagePerf();
        else if (s === 'transform') results.transform = stageTransform();
        else throw new Error(`unknown stage ${s}`);
        perf.stageMs[s] = nowMs() - t0;
        markPerf(s);
    }
    // Always write updated perf metrics at the end (even if perf stage was not requested).
    writeJson('perf-metrics.json', perf);
    if (results.search) {
        const lines = [];
        for (const scenario of Object.keys(results.search.aggregate)) {
            const a = results.search.aggregate[scenario];
            lines.push(`[${scenario}] old aMAE=${a.old.a.mae} bMAE=${a.old.b.mae}`);
            for (const [name, m] of Object.entries(a.strategies)) {
                lines.push(`  ${name}: a=${m.a.mae}/${m.a.p90}/${m.a.over1} b=${m.b.mae}/${m.b.p90}/${m.b.over15} c=${m.c.start.mae}/${m.c.start.p90} bUni=${m.bUniform.mae}/${m.bUniform.p90} ok=${m.okLines}/${m.totalLines}`);
            }
        }
        console.log(lines.join('\n'));
    }
};

run();
