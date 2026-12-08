// Cross-run analysis of the P0 word-timing experiments.
// Reads <run>/word-timings.json and reports per-song and aggregate accuracy, with the songs whose
// reference lyric is clearly for another cut of the file separated out.
const fs = require('node:fs');
const path = require('node:path');

const load = run => JSON.parse(fs.readFileSync(path.join('.tmp', run, 'word-timings.json'), 'utf8'));

const stats = song => {
    const errors = [];
    song.lines.forEach((line, index) => {
        const first = song.words[index] && song.words[index][0];
        if (!first || !Number.isFinite(line.start)) return;
        errors.push({ t: line.start, e: first.start - line.start });
    });
    const count = errors.length;
    if (count === 0) return null;
    const sorted = errors.map(item => item.e).sort((a, b) => a - b);
    const shift = sorted[Math.floor(count / 2)];
    const deviation = errors.map(item => Math.abs(item.e - shift)).sort((a, b) => a - b);
    const mean = values => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
    let covariance = 0;
    let variance = 0;
    const meanT = mean(errors.map(item => item.t));
    const meanE = mean(errors.map(item => item.e));
    errors.forEach(item => {
        covariance += (item.t - meanT) * (item.e - meanE);
        variance += (item.t - meanT) ** 2;
    });
    const drift = variance > 0 ? covariance / variance : 0;
    const lastReference = song.lines.length ? song.lines[song.lines.length - 1].start : 0;
    const spanRatio = lastReference / Math.max(1, song.durationSec);
    return {
        title: song.title,
        durationSec: song.durationSec,
        lines: song.lines.length,
        placed: count,
        shift,
        drift,
        spanRatio,
        rawMae: mean(errors.map(item => Math.abs(item.e))),
        devMae: mean(deviation),
        within100: deviation.filter(value => value <= 0.1).length / count,
        within300: deviation.filter(value => value <= 0.3).length / count,
        p90: deviation[Math.min(deviation.length - 1, Math.floor(deviation.length * 0.9))],
    };
};

// A reference is usable when its last timestamp lands near the end of the audio and when the error
// does not grow with time (a growing error means the lyric belongs to a different cut).
const spanOk = row => row.spanRatio >= 0.93 && row.spanRatio <= 1.03;
const tiers = {
    all: () => true,
    'span-ok': spanOk,
    'span-ok+drift<5%': row => spanOk(row) && Math.abs(row.drift) < 0.05,
    'span-ok+drift<2%': row => spanOk(row) && Math.abs(row.drift) < 0.02,
};

const report = run => {
    const songs = load(run).map(stats).filter(Boolean);
    const aggregate = rows => {
        const lines = rows.reduce((sum, row) => sum + row.placed, 0);
        const weight = row => row.placed;
        const weighted = key => rows.reduce((sum, row) => sum + row[key] * weight(row), 0) / Math.max(1, lines);
        return {
            songs: rows.length,
            lines,
            rawMae: weighted('rawMae'),
            devMae: weighted('devMae'),
            shift: weighted('shift'),
            within100: weighted('within100'),
            within300: weighted('within300'),
            p90: weighted('p90'),
        };
    };
    console.log(`\n=== ${run} ===`);
    Object.entries(tiers).forEach(([name, accept]) => {
        const rows = songs.filter(accept);
        const aggregateRow = aggregate(rows);
        console.log(`${name.padEnd(20)} songs ${String(aggregateRow.songs).padStart(2)} lines ${String(aggregateRow.lines).padStart(4)} rawMAE ${aggregateRow.rawMae.toFixed(2)}s devMAE ${aggregateRow.devMae.toFixed(2)}s <=100ms ${(aggregateRow.within100 * 100).toFixed(1)}% <=300ms ${(aggregateRow.within300 * 100).toFixed(1)}%`);
    });
    return { tiers: Object.fromEntries(Object.entries(tiers).map(([name, accept]) => [name, aggregate(songs.filter(accept))])), songs };
};

const names = process.argv.slice(2).filter(name => name !== '--md');
const markdown = process.argv.includes('--md');
const results = names.map(report);
if (markdown) {
    // The same numbers as tables, so the expert-facing report can be regenerated instead of edited.
    const pct = value => (value * 100).toFixed(1) + '%';
    const fmt = value => value.toFixed(2) + 's';
    const first = results[0];
    const aggregateOf = (rows, key) => {
        const lines = rows.reduce((sum, row) => sum + row.placed, 0);
        const weighted = () => rows.reduce((sum, item) => sum + item[key] * item.placed, 0) / Math.max(1, lines);
        return { songs: rows.length, lines, devMae: weighted('devMae'), within100: weighted('within100'), within300: weighted('within300') };
    };
    console.log('| 档位 | 歌曲 | 行数 | 去偏移 MAE | ≤100 ms | ≤300 ms |');
    console.log('| --- | --- | --- | --- | --- | --- |');
    Object.entries(tiers).forEach(([name, accept]) => {
        const row = aggregateOf(first.songs.filter(accept), 'devMae');
        console.log('| ' + name + ' | ' + row.songs + ' | ' + row.lines + ' | ' + fmt(row.devMae) + ' | ' + pct(row.within100) + ' | ' + pct(row.within300) + ' |');
    });
    console.log('\n| # | 歌曲 | 时长 | 行数(放置) | 参考跨度 | 漂移 | 去偏移 MAE | ≤100 ms |');
    console.log('| --- | --- | --- | --- | --- | --- | --- | --- |');
    first.songs.forEach((row, index) => {
        console.log('| ' + (index + 1) + ' | ' + row.title + ' | ' + Math.round(row.durationSec) + 's | ' + row.lines + '(' + row.placed + ') | '
            + pct(row.spanRatio) + ' | ' + row.drift.toFixed(2) + ' | ' + fmt(row.devMae) + ' | ' + pct(row.within100) + ' |');
    });
}
if (results.length > 1) {
    console.log('\n=== comparison by tier ===');
    Object.keys(tiers).forEach(tier => {
        console.log(`-- ${tier}`);
        names.forEach((name, index) => {
            const { devMae, rawMae, within100, songs, lines } = results[index].tiers[tier];
            console.log(`   ${name}: songs ${songs}, lines ${lines}, rawMAE ${rawMae.toFixed(2)}s, devMAE ${devMae.toFixed(2)}s, <=100ms ${(within100 * 100).toFixed(1)}%`);
        });
    });
}
