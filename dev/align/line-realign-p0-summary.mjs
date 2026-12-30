// Summarize P0 artifacts into markdown tables (no model, no alignment).
// Usage: node dev/align/line-realign-p0-summary.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', '..', 'data', 'artifacts', 'line-realign-p0', 'results');
const read = (name) => existsSync(join(OUT, name)) ? JSON.parse(readFileSync(join(OUT, name), 'utf8')) : null;
const f = (v, d = 2) => v == null ? '-' : Number(v).toFixed(d);
const pct = (v) => v == null ? '-' : `${(v * 100).toFixed(1)}%`;
const lines = [];
const p = (...xs) => lines.push(xs.join(''));

const baseline = read('baseline.json');
const search = read('search.json');
const mismatch = read('mismatch.json');
const perf = read('perf.json');

if (baseline) {
    p('## Baseline (clean reference windows ±0.3s)');
    p('');
    p('| song | lines | tokens | audio s | old a MAE | old b MAE | old bUni MAE/P90 | prior a MAE/P90 | prior b MAE/P90 | prior c MAE/P90 | prior c missing | ok |');
    p('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const s of baseline.perSong) {
        const m = s.cleanWindow;
        p(`| ${s.song} | ${s.lines} | ${s.tokens} | ${f(s.audioSec)} | ${f(s.cleanOld.a.mae, 3)} | ${f(s.cleanOld.b.mae, 3)} | ${f(s.cleanOld.bUniform.mae, 3)}/${f(s.cleanOld.bUniform.p90)} | ${f(m.a.mae, 3)}/${f(m.a.p90)} | ${f(m.b.mae, 3)}/${f(m.b.p90)} | ${f(m.c.start.mae, 3)}/${f(m.c.start.p90)} | ${m.cStructure.missing}/${m.cStructure.total} (${pct(m.cStructure.missingRate)}) | ${m.okLines}/${m.totalLines} |`);
    }
    const a = baseline.aggregate;
    p(`| **all** | ${baseline.perSong.reduce((x, s) => x + s.lines, 0)} | ${baseline.perSong.reduce((x, s) => x + s.tokens, 0)} | - | - | - | - | ${f(a.a.mae, 3)}/${f(a.a.p90)} | ${f(a.b.mae, 3)}/${f(a.b.p90)} | ${f(a.c.start.mae, 3)}/${f(a.c.start.p90)} | ${a.cStructure.missing}/${a.cStructure.total} (${pct(a.cStructure.missingRate)}) | ${a.okLines}/${a.totalLines} |`);
    p('');
    p(`Baseline c crossLine=${a.cStructure.crossLine}, reverse=${a.cStructure.reverse}, fail reasons=${JSON.stringify(a.failReasons)}`);
    p('');
}

if (search) {
    p('## Search aggregate (all songs pooled; scenarios)');
    p('');
    p('| scenario | strategy | a MAE | a P90 | a >1s | b MAE | b P90 | b >1.5s | c MAE | c P90 | c missing | cross | reverse | bUni MAE | bUni P90 | ok lines |');
    p('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const [scenario, agg] of Object.entries(search.aggregate)) {
        const rows = [['old', agg.old], ...Object.entries(agg.strategies)];
        for (const [name, m] of rows) {
            p(`| ${scenario} | ${name} | ${f(m.a.mae, 3)} | ${f(m.a.p90)} | ${pct(m.a.over1)} | ${f(m.b.mae, 3)} | ${f(m.b.p90)} | ${pct(m.b.over15)} | ${m.c ? f(m.c.start.mae, 3) : '-'} | ${m.c ? f(m.c.start.p90) : '-'} | ${m.cStructure ? `${m.cStructure.missing}/${m.cStructure.total} (${pct(m.cStructure.missingRate)})` : '-'} | ${m.cStructure ? m.cStructure.crossLine : '-'} | ${m.cStructure ? m.cStructure.reverse : '-'} | ${m.bUniform ? f(m.bUniform.mae, 3) : '-'} | ${m.bUniform ? f(m.bUniform.p90) : '-'} | ${m.okLines != null ? `${m.okLines}/${m.totalLines}` : '-'} |`);
        }
    }
    p('');
    p('### Search per-song detail');
    p('');
    p('| scenario | song | strategy | a MAE/P90/over1s | b MAE/P90/over1.5s | c MAE/P90 | bUni MAE/P90 | ok | c missing/total | crossLine | reverse | ms |');
    p('|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const e of search.perSong) {
        for (const [name, r] of Object.entries(e.strategies)) {
            const m = r.metrics;
            const ms = r.ms;
            p(`| ${e.scenario} | ${e.song} | ${name} | ${f(m.a.mae, 3)}/${f(m.a.p90)}/${pct(m.a.over1)} | ${f(m.b.mae, 3)}/${f(m.b.p90)}/${pct(m.b.over15)} | ${f(m.c.start.mae, 3)}/${f(m.c.start.p90)} | ${f(m.bUniform.mae, 3)}/${f(m.bUniform.p90)} | ${m.okLines}/${m.totalLines} | ${m.cStructure.missing}/${m.cStructure.total} | ${m.cStructure.crossLine} | ${m.cStructure.reverse} | ${f(ms, 0)} |`);
        }
    }
    p('');
}

if (mismatch) {
    p('## Mismatch detection');
    p('');
    p('### Song-level aggregate by variant');
    p('');
    p('| variant | songs | clean combined lines | changed lines | changed combined flagged | changed binary flagged | unchanged combined FP | songs anyLine combined | songs anyLine binary | sum unexplained delta |');
    p('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    const variants = mismatch.mismatchKinds;
    const songCount = mismatch.perSong.length;
    const cleanCombinedTotal = mismatch.perSong.reduce((x, s) => x + s.clean.combinedLines, 0);
    const cleanLinesTotal = mismatch.perSong.reduce((x, s) => x + s.clean.lines, 0);
    const cleanBinaryTotal = mismatch.perSong.reduce((x, s) => x + (s.clean.flagCounts.binary || 0), 0);
    const cleanSongAnyCombined = mismatch.perSong.filter((s) => s.clean.combinedLines > 0).length;
    const cleanSongAnyBinary = mismatch.perSong.filter((s) => (s.clean.flagCounts.binary || 0) > 0).length;
    p(`| clean | ${songCount} | ${cleanCombinedTotal}/${cleanLinesTotal} (${pct(cleanCombinedTotal / cleanLinesTotal)}) | 0 | 0 | 0 (${pct(cleanBinaryTotal / cleanLinesTotal)}) | - | ${cleanSongAnyCombined}/${songCount} | ${cleanSongAnyBinary}/${songCount} | - |`);
    for (const kind of variants) {
        let changedTotal = 0, changedCombined = 0, changedBinary = 0, songsAny = 0, songsAnyBin = 0, sumDelta = 0, cleanCombined = 0;
        let unchangedTotal = 0, unchangedCombined = 0;
        for (const s of mismatch.perSong) {
            const v = s.variants[kind];
            cleanCombined += s.clean.combinedLines;
            changedTotal += v.changedTotal;
            changedCombined += v.changedCombined;
            changedBinary += Math.round((v.changedBinaryRate || 0) * v.changedTotal);
            unchangedTotal += v.lines - v.changedTotal;
            unchangedCombined += (v.flagCounts.combined || 0) - (v.changedFlagCounts.combined || 0);
            if (v.songAnyLineCombined) songsAny += 1;
            if (v.songAnyLineBinary) songsAnyBin += 1;
            sumDelta += v.deltaUnexplained || 0;
        }
        p(`| ${kind} | ${mismatch.perSong.length} | ${cleanCombined} | ${changedTotal} | ${changedCombined} (${changedTotal ? pct(changedCombined / changedTotal) : '-'}) | ${changedBinary} (${changedTotal ? pct(changedBinary / changedTotal) : '-'}) | ${unchangedCombined}/${unchangedTotal} (${unchangedTotal ? pct(unchangedCombined / unchangedTotal) : '-'}) | ${songsAny}/${mismatch.perSong.length} | ${songsAnyBin}/${mismatch.perSong.length} | ${f(sumDelta, 3)} |`);
    }
    p('');
    p('### Per-song mismatch detail');
    p('');
    p('| song | variant | lines | changed | combined | binary | anyLineCombined | anyLineBinary | unexplained clean->variant | delta | clean combined | top changed flags |');
    p('|---|---|---:|---:|---:|---:|---|---|---:|---:|---:|---|');
    for (const s of mismatch.perSong) {
        for (const [kind, v] of Object.entries(s.variants)) {
            const topFlags = Object.entries(v.changedFlagCounts || {}).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => `${k}:${n}`).join(', ');
            p(`| ${s.song} | ${kind} | ${v.lines} | ${v.changedTotal} | ${v.changedCombined} | ${f(v.changedBinaryRate, 3)} | ${v.songAnyLineCombined} | ${v.songAnyLineBinary} | ${f(s.clean.cleanEnergy.uncoveredFrac, 3)}->${f(v.unexplainedEnergy.uncoveredFrac, 3)} | ${f(v.deltaUnexplained, 3)} | ${s.clean.combinedLines} | ${topFlags} |`);
        }
    }
    p('');
    p(`Thresholds: ${JSON.stringify(mismatch.thresholds, null, 1)}`);
    p('');
}

if (perf) {
    p('## Performance');
    p('');
    p('```json');
    p(JSON.stringify(perf, null, 2));
    p('```');
}
writeFileSync(join(OUT, 'summary-tables.md'), lines.join('\n'), 'utf8');
console.log(`wrote ${join(OUT, 'summary-tables.md')} (${lines.length} lines)`);
