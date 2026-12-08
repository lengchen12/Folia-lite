#!/usr/bin/env node
/**
 * Phase 1b: offline first numbers. Compares the p0 artifact (`word-timings.json`, the 5 s-window
 * arm produced before the LDDC reference existed) against the newly cleaned reference, for the songs
 * the two sets have in common. Nothing here touches the app.
 *
 * Two metrics are reported for the same pairing:
 *  - containment: spec metric. Per produced word block, take the first reference token whose start
 *    falls inside the block; delta = block.start − token.start.
 *  - line-scoped: robustness check. Match produced lines to reference lines by text + time, then align
 *    characters inside the pair only, so repeated choruses cannot mis-align.
 *
 * With `--arm <letter>` it instead re-scores an arm already saved by wordref-cdp.mjs
 * (`<out>/word-timings/<key>.json`, record `arms[<letter>]`) against the same reference and with the
 * same two metrics, which is how the F (onset-refine) arm is compared with A without another app run.
 *
 * Usage: node dev/align/wordref-offline.mjs [--timings data/artifacts/align-p0/word-timings.json] [--ref dir] [--out data/artifacts/wordref]
 *        node dev/align/wordref-offline.mjs --arm F [--ref dir] [--out data/artifacts/wordref]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
    REFERENCE_SONGS,
    errorStats,
    measureWordsLineScoped,
    measureWordsTimeContainment,
    normalizeText,
    parseArgs,
    splitHeadInner,
} from './wordref-common.mjs';

const options = parseArgs(process.argv.slice(2));
if (options.help) {
    console.log([
        'Usage: node dev/align/wordref-offline.mjs [options]',
        '',
        '  --timings <path>  p0 word timings (default data/artifacts/align-p0/word-timings.json)',
        '  --ref <dir>       cleaned reference directory (default data/artifacts/wordref/reference)',
        '  --out <dir>       artifact directory (default data/artifacts/wordref)',
        '  --arm <letter>    re-score arm <letter> from <out>/word-timings/<key>.json (e.g. F)',
        '  --help            show this message',
    ].join('\n'));
    process.exit(0);
}

const referenceDir = resolve(options.ref ?? 'data/artifacts/wordref/reference');
const outDir = resolve(options.out ?? 'data/artifacts/wordref');
const arm = options.arm ? String(options.arm).toUpperCase() : null;
const timingsPath = arm ? null : resolve(options.timings ?? 'data/artifacts/align-p0/word-timings.json');
if (timingsPath && !existsSync(timingsPath)) {
    console.error(`[wordref] timings not found: ${timingsPath}`);
    process.exit(1);
}
const entries = timingsPath ? JSON.parse(readFileSync(timingsPath, 'utf8')) : null;

const findEntry = title => {
    const wanted = normalizeText(title);
    return entries.find(entry => {
        const have = normalizeText(entry.title ?? '');
        return have === wanted || have.includes(wanted) || wanted.includes(have);
    });
};

const summarize = (measurement, allWords) => {
    const matched = measurement.words.filter(word => word.matched);
    const stats = errorStats(matched.map(word => word.delta));
    const split = splitHeadInner(measurement.words);
    return {
        words: allWords,
        matchedWords: stats.n,
        wordCoverage: Number((stats.n / Math.max(1, allWords)).toFixed(3)),
        overall: stats,
        head: split.head,
        inner: split.inner,
    };
};

// Arm re-score: same reference, same two metrics, but the candidate lines come from the artifact
// wordref-cdp.mjs saved for that arm. Pooled numbers are head/inner deltas across songs, exactly like
// the pooled section of report.json, so F and A are compared on one scale.
if (arm) {
    const timingsDir = join(outDir, 'word-timings');
    const songs = [];
    const allDeltas = [];
    const headDeltas = [];
    const innerDeltas = [];
    let producedWords = 0;
    let matchedWords = 0;
    for (const refSong of REFERENCE_SONGS) {
        const refPath = join(referenceDir, `${refSong.key}.json`);
        if (!existsSync(refPath)) continue;
        const reference = JSON.parse(readFileSync(refPath, 'utf8'));
        const timingPath = join(timingsDir, `${refSong.key}.json`);
        if (!existsSync(timingPath)) {
            songs.push({ key: refSong.key, title: refSong.title, skipped: 'no word-timings' });
            continue;
        }
        const timing = JSON.parse(readFileSync(timingPath, 'utf8'));
        const rawLines = timing.arms?.[arm];
        if (!Array.isArray(rawLines) || rawLines.length === 0) {
            songs.push({ key: refSong.key, title: refSong.title, skipped: `no arm ${arm}` });
            continue;
        }
        const candidateLines = rawLines.map(line => ({
            startTime: line.start ?? line.startTime ?? 0,
            endTime: line.end ?? line.endTime ?? 0,
            words: (line.words ?? []).map(word => ({
                text: word.text,
                startTime: word.start ?? word.startTime ?? 0,
                endTime: word.end ?? word.endTime ?? 0,
            })),
        }));
        const totalWords = candidateLines.reduce((sum, line) => sum + line.words.length, 0);
        const lineScopedMeasurement = measureWordsLineScoped(reference, candidateLines);
        const containment = summarize(measureWordsTimeContainment(reference, candidateLines), totalWords);
        const lineScoped = summarize(lineScopedMeasurement, totalWords);
        for (const word of lineScopedMeasurement.words) {
            if (!word.matched) continue;
            allDeltas.push(word.delta);
            (word.wordIndex === 0 ? headDeltas : innerDeltas).push(word.delta);
        }
        producedWords += totalWords;
        matchedWords += lineScoped.matchedWords;
        songs.push({
            key: refSong.key,
            title: refSong.title,
            p0Title: timing.title ?? refSong.title,
            p0Arm: arm,
            producer: `arm ${arm} from ${timingsDir}`,
            reference: { lines: reference.lines.length, tokens: reference.tokens.length, reliability: reference.stats?.reliability ?? null },
            producedLines: candidateLines.length,
            containment,
            lineScoped: { ...lineScoped, unmatchedLines: lineScopedMeasurement.unmatchedLines },
        });
        const c = containment.overall;
        const l = lineScoped.overall;
        console.log(`[wordref] ${refSong.title}: containment MAE ${c.maeSec ?? '-'}s (head ${containment.head.maeSec ?? '-'} / inner ${containment.inner.maeSec ?? '-'}, n=${c.n}/${totalWords})`
            + ` | line-scoped MAE ${l.maeSec ?? '-'}s (head ${lineScoped.head.maeSec ?? '-'} / inner ${lineScoped.inner.maeSec ?? '-'}, unmatched lines ${lineScopedMeasurement.unmatchedLines})`);
    }
    mkdirSync(outDir, { recursive: true });
    const pooled = {
        overall: errorStats(allDeltas),
        head: errorStats(headDeltas),
        inner: errorStats(innerDeltas),
        songsScored: songs.filter(song => !song.skipped).length,
        wordsProduced: producedWords,
        wordsMatched: matchedWords,
    };
    const payload = {
        generatedAt: new Date().toISOString(),
        arm,
        timingsDir,
        referenceDir,
        note: 'Agreement with an independent algorithm-generated reference (LDDC v0.9.2). Not ground-truth error.',
        metric: {
            containment: 'per produced word block: first reference token with start inside [word.start, word.end); delta = word.start - token.start',
            lineScoped: 'produced lines paired to reference lines by text similarity + 20s time proximity (min 0.5), then character LCS inside the pair',
            split: 'head = first word of a produced line, inner = the rest',
            pooled: 'overall = every matched word; head/inner = splitHeadInner across all scored songs',
        },
        pooled,
        songs,
    };
    const outPath = join(outDir, `offline-${arm}.json`);
    writeFileSync(outPath, `${JSON.stringify(payload, null, 1)}\n`, 'utf8');
    console.log(`[wordref] arm ${arm} pooled (line-scoped): overall MAE ${pooled.overall.maeSec ?? '-'}s`
        + ` (head ${pooled.head.maeSec ?? '-'} / inner ${pooled.inner.maeSec ?? '-'}),`
        + ` n=${pooled.overall.n}/${producedWords} words, ${pooled.songsScored} songs`);
    console.log(`[wordref] wrote ${outPath}`);
    process.exit(0);
}

const songs = [];
for (const refSong of REFERENCE_SONGS) {
    const refPath = join(referenceDir, `${refSong.key}.json`);
    if (!existsSync(refPath)) continue;
    const reference = JSON.parse(readFileSync(refPath, 'utf8'));
    const entry = findEntry(refSong.title);
    if (!entry) {
        songs.push({ key: refSong.key, title: refSong.title, skipped: 'not in p0 word-timings (20-song set)' });
        continue;
    }
    const candidateLines = (entry.words ?? []).map((words, index) => ({
        startTime: entry.lines?.[index]?.start ?? 0,
        endTime: entry.lines?.[index]?.end ?? 0,
        words: words.map(word => ({ text: word.text, startTime: word.start, endTime: word.end })),
    }));
    const totalWords = candidateLines.reduce((sum, line) => sum + line.words.length, 0);
    const lineScopedMeasurement = measureWordsLineScoped(reference, candidateLines);
    const containment = summarize(measureWordsTimeContainment(reference, candidateLines), totalWords);
    const lineScoped = summarize(lineScopedMeasurement, totalWords);
    const record = {
        key: refSong.key,
        title: refSong.title,
        p0Title: entry.title,
        p0Arm: entry.bestArm,
        producer: 'p0 5s-window arm (align-p0/word-timings.json)',
        reference: { lines: reference.lines.length, tokens: reference.tokens.length, reliability: reference.stats?.reliability ?? null },
        producedLines: candidateLines.length,
        containment,
        lineScoped: { ...lineScoped, unmatchedLines: lineScopedMeasurement.unmatchedLines },
    };
    songs.push(record);
    const c = containment.overall;
    const l = lineScoped.overall;
    console.log(`[wordref] ${refSong.title}: containment MAE ${c.maeSec ?? '-'}s (head ${containment.head.maeSec ?? '-'} / inner ${containment.inner.maeSec ?? '-'}, n=${c.n}/${totalWords})`
        + ` | line-scoped MAE ${l.maeSec ?? '-'}s (head ${lineScoped.head.maeSec ?? '-'} / inner ${lineScoped.inner.maeSec ?? '-'}, unmatched lines ${record.lineScoped.unmatchedLines})`);
}

mkdirSync(outDir, { recursive: true });
const payload = {
    generatedAt: new Date().toISOString(),
    timingsPath,
    referenceDir,
    note: 'Agreement with an independent algorithm-generated reference (LDDC v0.9.2). Not ground-truth error.',
    metric: {
        containment: 'per produced word block: first reference token with start inside [word.start, word.end); delta = word.start - token.start',
        lineScoped: 'produced lines paired to reference lines by text similarity + 20s time proximity (min 0.5), then character LCS inside the pair',
        split: 'head = first word of a produced line, inner = the rest',
    },
    songs,
};
writeFileSync(join(outDir, 'offline-p0b.json'), `${JSON.stringify(payload, null, 1)}\n`, 'utf8');
console.log(`[wordref] wrote ${join(outDir, 'offline-p0b.json')}`);
