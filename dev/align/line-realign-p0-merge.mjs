// Merge per-song search-<song>.json files produced by
//   node dev/align/line-realign-p0.mjs --stage search --songs <song> --suffix <song> ...
// into data/artifacts/line-realign-p0/results/search.json (pooled metrics over all lines).
// No model is loaded; this only re-pools raw arrays with the same formulas as the main script.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const OUT = join(REPO, 'data', 'artifacts', 'line-realign-p0', 'results');
const SONGS = ['my-heart', 'qinggewang', 'kuailechongbai', 'shanqiu', 'ruyuan', 'fukua', 'putaochengshushi'];
const round = (v, n = 4) => Number.isFinite(v) ? Number(v.toFixed(n)) : null;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const quantileSorted = (sorted, q) => {
    if (!sorted.length) return null;
    const idx = clamp(Math.floor(q * (sorted.length - 1)), 0, sorted.length - 1);
    return sorted[idx];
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
const emptyRaw = () => ({ a: [], b: [], c: [], uniform: [], lineFlags: [], cMissing: 0, cTotal: 0, cCrossLine: 0, cReverse: 0 });
const addRaw = (target, src) => {
    for (const k of ['a', 'b', 'c', 'uniform']) for (const v of (src[k] || [])) target[k].push(v);
    for (const v of (src.lineFlags || [])) target.lineFlags.push(v);
    for (const k of ['cMissing', 'cTotal', 'cCrossLine', 'cReverse']) target[k] += src[k] || 0;
};

const files = [];
for (const key of SONGS) {
    const p = join(OUT, `search-${key}.json`);
    if (existsSync(p)) files.push({ key, p });
}
if (!files.length) throw new Error('no search-<song>.json files found');
const scenarios = [];
const strategies = [];
const blockSongs = new Set();
const blockScenarios = new Set();
const perSong = [];
const rawBySongScenario = [];
for (const { path } of files.map(f => ({ path: f.p }))) {
    const data = JSON.parse(readFileSync(path, 'utf8'));
    for (const s of data.scenarios || []) if (!scenarios.includes(s)) scenarios.push(s);
    for (const s of data.strategies || []) if (!strategies.includes(s)) strategies.push(s);
    for (const s of data.blockSongs || []) blockSongs.add(s);
    for (const s of data.blockScenarios || []) blockScenarios.add(s);
    const byKey = new Map((data.rawBySongScenario || []).map(e => [`${e.song}|${e.scenario}`, e]));
    for (const entry of data.perSong || []) {
        const rawEntry = byKey.get(`${entry.song}|${entry.scenario}`);
        perSong.push({
            ...entry,
            old: { ...entry.old, raw: rawEntry ? rawEntry.old : emptyRaw() },
        });
        rawBySongScenario.push(rawEntry);
    }
}
const aggregate = {};
for (const scenario of scenarios) {
    const entries = perSong.filter(e => e.scenario === scenario);
    aggregate[scenario] = { old: {}, strategies: {} };
    const oldRaw = emptyRaw();
    for (const e of entries) addRaw(oldRaw, e.old.raw || emptyRaw());
    aggregate[scenario].old = metricsFromRaw(entries.reduce((a, e) => a + e.lines, 0), oldRaw);
    for (const strategy of strategies) {
        const rows = entries.filter(e => e.strategies[strategy]);
        if (!rows.length) continue;
        const raw = emptyRaw();
        for (const e of rows) {
            const r = e.strategies[strategy].raw;
            if (r) addRaw(raw, r);
            else {
                const found = rawBySongScenario.find(x => x.song === e.song && x.scenario === e.scenario);
                if (found && found.strategies && found.strategies[strategy]) addRaw(raw, found.strategies[strategy].raw);
            }
        }
        aggregate[scenario].strategies[strategy] = metricsFromRaw(
            rows.reduce((a, e) => a + e.lines, 0),
            raw,
        );
    }
}
const result = {
    generatedAt: new Date().toISOString(),
    mergedFrom: files.map(f => f.key),
    scenarios,
    strategies,
    blockSongs: [...blockSongs],
    blockScenarios: [...blockScenarios],
    aggregate,
    perSong: perSong.map(e => ({
        ...e,
        old: { ...e.old, raw: undefined },
        strategies: Object.fromEntries(Object.entries(e.strategies).map(([k, v]) => [k, { ...v, raw: undefined }])),
    })),
    rawBySongScenario,
};
writeFileSync(join(OUT, 'search.json'), JSON.stringify(result, null, 2), 'utf8');
console.log(`merged ${files.length} files, ${perSong.length} song-scenarios -> search.json`);
for (const scenario of scenarios) {
    const a = aggregate[scenario];
    const parts = [`[${scenario}] old a=${a.old.a.mae}/${a.old.a.p90} b=${a.old.b.mae}/${a.old.b.p90}`];
    for (const [name, m] of Object.entries(a.strategies)) parts.push(`${name}: a=${m.a.mae}/${m.a.p90} b=${m.b.mae}/${m.b.p90} c=${m.c.start.mae}/${m.c.start.p90} ok=${m.okLines}/${m.totalLines}`);
    console.log(parts.join(' | '));
}
