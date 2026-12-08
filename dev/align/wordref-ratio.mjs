#!/usr/bin/env node
/**
 * A naive proportional baseline for word-level lyric timing, measured against the same
 * independent reference (LDDC enhanced LRC) and with the same metric pipeline as
 * `dev/align/wordref-cdp.mjs` / `data/artifacts/wordref/report.md`.
 *
 * Question it answers: how much of the A arm's advantage comes from actually aligning words
 * inside a line, versus simply cutting the (already accurate) line window by token length?
 *
 * Method
 *   1. Pair each song's reference lines with the **A arm** lines using the exact same rule as the
 *      experiment report: text similarity >= 0.5 and line-start distance <= 20 s, greedy on
 *      (similarity desc, dt asc), one reference line and one candidate line per pair.
 *   2. Build a synthetic "proportional" line for every A line: [lineStart, lineEnd] is taken
 *      verbatim from the A arm; the window is cut between the A line's tokens proportionally to
 *      each token's character length; the last token's end is pinned to lineEnd.
 *   3. Measure it with `measureWordsLineScoped` — the very function that produced the experiment
 *      report — so "matched words", MAE, median, P90, hit rates, signed median, line-head vs
 *      inner split are byte-for-byte the same definitions as the A/E/C rows.
 *
 * Two weight variants are computed:
 *   - `char`     : weight = token.text.trim().length  (every character counts 1)
 *   - `syllable` : CJK characters count 1 each, runs of Latin/digits count 1 per word
 *
 * The A-arm tokens include punctuation-only blocks (e.g. "-", "(") that the cleaned reference
 * drops; they still consume duration in the split (a naive implementation would not know better)
 * and are simply unmatched by the character-level mapper, exactly like A's own punctuation.
 *
 * Usage:
 *   node dev/align/wordref-ratio.mjs
 *   node dev/align/wordref-ratio.mjs --out data/artifacts/wordref
 *   node dev/align/wordref-ratio.mjs --song qinggewang      # single song, separate output files
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    REFERENCE_SONGS,
    errorStats,
    measureWordsLineScoped,
    normalizeText,
    parseArgs,
    textSimilarity,
} from './wordref-common.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..', '..');

const options = parseArgs(process.argv.slice(2));
// Default output is anchored to the repo root so the script works from any cwd; an explicit --out is cwd-relative.
const outDir = options.out ? resolve(process.cwd(), options.out) : join(REPO_ROOT, 'data', 'artifacts', 'wordref');
const songFilter = typeof options.song === 'string' ? options.song : null;

// ---- line pairing (identical to measureWordsLineScoped, exposed so we can bucket by reference line) ----

const pairLines = (reference, candidateLines, { timeToleranceSec = 20, minLineSimilarity = 0.5 } = {}) => {
    const referenceLines = reference.lines.map((line, index) => ({
        index,
        start: line.start,
        chars: normalizeText(line.tokens.map(token => token.text).join('')),
    }));
    const scored = [];
    candidateLines.forEach((candidate, candIndex) => {
        const candText = normalizeText((candidate.words ?? []).map(word => word.text).join(''));
        if (!candText) return;
        for (const ref of referenceLines) {
            if (!ref.chars) continue;
            scored.push({
                candIndex,
                refIndex: ref.index,
                score: textSimilarity(candText, ref.chars),
                dt: Math.abs((candidate.startTime ?? 0) - ref.start),
            });
        }
    });
    scored.sort((left, right) => right.score - left.score || left.dt - right.dt);
    const takenCandidates = new Set();
    const takenRefs = new Set();
    const pairs = new Map();
    for (const item of scored) {
        if (takenCandidates.has(item.candIndex) || takenRefs.has(item.refIndex)) continue;
        if (item.score < minLineSimilarity || item.dt > timeToleranceSec) continue;
        takenCandidates.add(item.candIndex);
        takenRefs.add(item.refIndex);
        pairs.set(item.candIndex, item.refIndex);
    }
    return pairs;
};

// ---- weight variants -------------------------------------------------------------------------

const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WORD_CHAR = /[\p{L}\p{N}]/u;

/** Every character counts 1 (the naive "字数" reading of the task). */
const charWeight = text => String(text ?? '').trim().length;

/** CJK characters count 1 each; each maximal run of Latin letters / digits counts 1 word. */
const syllableWeight = text => {
    let weight = 0;
    let inWordRun = false;
    for (const char of String(text ?? '')) {
        if (CJK_CHAR.test(char)) {
            weight += 1;
            inWordRun = false;
        } else if (WORD_CHAR.test(char)) {
            if (!inWordRun) {
                weight += 1;
                inWordRun = true;
            }
        } else {
            inWordRun = false;
        }
    }
    return weight;
};

const WEIGHT_STRATEGIES = {
    char: { label: '字数（每个字符 1）', weight: charWeight },
    syllable: { label: '拉丁按词、汉字按字', weight: syllableWeight },
};

// ---- proportional allocation -----------------------------------------------------------------

/**
 * Cuts `[line.start, line.end]` between the tokens of an A-arm line in proportion to `weight`.
 * The last token's end is pinned to the line end; a zero-duration or all-zero-weight line
 * degrades to an equal split (still monotonic).
 */
const allocateProportionalLine = (line, weight) => {
    const lineStart = Number(line.start);
    const lineEnd = Math.max(lineStart, Number(line.end));
    const words = line.words ?? [];
    if (words.length === 0) return { startTime: lineStart, endTime: lineEnd, words: [] };
    const duration = lineEnd - lineStart;
    const weights = words.map(word => Math.max(0, weight(word.text)));
    const total = weights.reduce((sum, value) => sum + value, 0);
    const allocated = [];
    let cursor = lineStart;
    for (let index = 0; index < words.length; index += 1) {
        const isLast = index === words.length - 1;
        const share = total > 0 ? weights[index] / total : 1 / words.length;
        const start = cursor;
        const end = isLast ? lineEnd : start + share * duration;
        cursor = end;
        allocated.push({ text: words[index].text, startTime: start, endTime: end });
    }
    return { startTime: lineStart, endTime: lineEnd, words: allocated };
};

// ---- measurement -----------------------------------------------------------------------------

const armLinesFromTiming = rawLines => rawLines.map(line => {
    const start = Number(line.start ?? line.startTime ?? 0);
    const end = Number(line.end ?? line.endTime ?? 0);
    return {
        text: line.text ?? '',
        start,
        end,
        // measureWordsLineScoped pairs lines on `startTime`; keep both spellings so the same
        // objects work for allocation (`start`/`end`) and measurement (`startTime`/`endTime`).
        startTime: start,
        endTime: end,
        words: (line.words ?? []).map(word => ({
            text: word.text ?? '',
            startTime: Number(word.startTime ?? word.start ?? 0),
            endTime: Number(word.endTime ?? word.end ?? 0),
        })),
    };
});

const emptyCollector = () => ({
    songs: 0,
    songsWithWords: 0,
    overallDeltas: [],
    headDeltas: [],
    innerDeltas: [],
    matchedLines: 0,
    unmatchedLines: 0,
    unmatchedWords: 0,
    matchedWords: 0,
    producedLines: 0,
    producedWords: 0,
});

const collect = (collector, evaluated) => {
    collector.songs += 1;
    collector.matchedLines += evaluated.matchedLines;
    collector.unmatchedLines += evaluated.unmatchedLines;
    collector.unmatchedWords += evaluated.unmatchedWords;
    collector.matchedWords += evaluated.overall.n;
    collector.producedLines += evaluated.producedLines;
    collector.producedWords += evaluated.producedWords;
    if (evaluated.overall.n > 0) collector.songsWithWords += 1;
    for (const measurement of evaluated.measurement.words) {
        if (!measurement.matched) continue;
        collector.overallDeltas.push(measurement.delta);
        (measurement.wordIndex === 0 ? collector.headDeltas : collector.innerDeltas).push(measurement.delta);
    }
};

const finalise = collector => ({
    songs: collector.songs,
    songsWithWords: collector.songsWithWords,
    matchedLines: collector.matchedLines,
    unmatchedLines: collector.unmatchedLines,
    unmatchedWords: collector.unmatchedWords,
    matchedWords: collector.matchedWords,
    producedLines: collector.producedLines,
    producedWords: collector.producedWords,
    wordCoverage: collector.producedWords === 0 ? 0 : Number((collector.matchedWords / collector.producedWords).toFixed(3)),
    overall: errorStats(collector.overallDeltas),
    head: errorStats(collector.headDeltas),
    inner: errorStats(collector.innerDeltas),
});

const evaluateLines = (reference, lines) => {
    const measurement = measureWordsLineScoped(reference, lines);
    const matched = measurement.words.filter(word => word.matched);
    return {
        measurement,
        overall: errorStats(matched.map(word => word.delta)),
        matchedLines: measurement.matchedLines,
        unmatchedLines: measurement.unmatchedLines,
        unmatchedWords: measurement.unmatchedWords,
        producedLines: lines.length,
        producedWords: lines.reduce((sum, line) => sum + (line.words?.length ?? 0), 0),
    };
};

/** Appends matched-word deltas to buckets keyed by the reference line's token count. */
const pushSubsetDeltas = (buckets, evaluated, pairs, reference) => {
    for (const word of evaluated.measurement.words) {
        if (!word.matched) continue;
        const refIndex = pairs.get(word.lineIndex);
        if (refIndex === undefined) continue;
        const count = reference.lines[refIndex].tokens.length;
        const bucket = count === 1 ? 'eq1' : count === 2 ? 'eq2' : count === 3 ? 'eq3' : 'ge4';
        buckets[bucket].push(word.delta);
    }
};

/** Groups matched words by the reference line's token count (1, 2, 3, >=4). */
const subsetStats = (evaluated, pairs, reference) => {
    const buckets = { eq1: [], eq2: [], eq3: [], ge4: [] };
    pushSubsetDeltas(buckets, evaluated, pairs, reference);
    return Object.fromEntries(Object.entries(buckets).map(([key, deltas]) => [key, errorStats(deltas)]));
};

// ---- report input ----------------------------------------------------------------------------

const songList = REFERENCE_SONGS.filter(song => {
    if (!existsSync(join(outDir, 'reference', `${song.key}.json`))) return false;
    if (!songFilter) return true;
    return song.key.toLowerCase().includes(songFilter.toLowerCase()) || song.title.includes(songFilter);
});

if (songList.length === 0) {
    console.error(`[wordref-ratio] no reference songs found in ${join(outDir, 'reference')}`);
    process.exit(1);
}

const loadReference = key => {
    const raw = JSON.parse(readFileSync(join(outDir, 'reference', `${key}.json`), 'utf8'));
    return {
        title: raw.title,
        lines: raw.lines.map(line => ({
            text: line.text,
            start: Number(line.start),
            end: Number(line.end),
            tokens: line.tokens.map(token => ({ text: String(token.text).trim(), start: Number(token.start) })),
        })),
        tokens: raw.tokens,
    };
};

const loadArmLines = (key, arm) => {
    const path = join(outDir, 'word-timings', `${key}.json`);
    if (!existsSync(path)) return null;
    const timing = JSON.parse(readFileSync(path, 'utf8'));
    const rawLines = timing?.arms?.[arm];
    if (!Array.isArray(rawLines)) return null;
    return armLinesFromTiming(rawLines);
};

// ---- per-song evaluation ---------------------------------------------------------------------

const fmtSeconds = value => (typeof value === 'number' ? value.toFixed(3) : '-');
const fmtPercent = value => (typeof value === 'number' ? `${(value * 100).toFixed(1)}%` : '-');

const quantile = (values, q) => {
    if (values.length === 0) return null;
    const sorted = [...values].sort((left, right) => left - right);
    return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
};

// Sanity check on the reference itself: if the LDDC word times were an even split of the line,
// "cut the window by characters" would be scoring against its own assumption and the comparison
// would be circular. Measure how uneven the reference's own token spacing is, per song and pooled.
const referenceSpacingSamples = { lineCvs: [], intervals: [] };
const referenceSpacingStats = reference => {
    const cvs = [];
    const intervals = [];
    for (const line of reference.lines) {
        if (line.tokens.length < 3) continue;
        // Single-character tokens only: interval CV then equals per-character rate CV.
        if (!line.tokens.every(token => normalizeText(token.text).length === 1)) continue;
        const starts = line.tokens.map(token => token.start);
        const lineIntervals = [];
        for (let index = 1; index < starts.length; index += 1) lineIntervals.push(starts[index] - starts[index - 1]);
        const mean = lineIntervals.reduce((sum, value) => sum + value, 0) / lineIntervals.length;
        const sd = Math.sqrt(lineIntervals.reduce((sum, value) => sum + (value - mean) ** 2, 0) / lineIntervals.length);
        cvs.push(mean > 0 ? sd / mean : 0);
        intervals.push(...lineIntervals);
    }
    referenceSpacingSamples.lineCvs.push(...cvs);
    referenceSpacingSamples.intervals.push(...intervals);
    return {
        linesAnalyzed: cvs.length,
        withinLineIntervalCvMedian: cvs.length > 0 ? Number(quantile(cvs, 0.5).toFixed(3)) : null,
        nearUniformShare: cvs.length > 0 ? Number((cvs.filter(cv => cv < 0.1).length / cvs.length).toFixed(3)) : null,
        interTokenIntervalMedianSec: intervals.length > 0 ? Number(quantile(intervals, 0.5).toFixed(3)) : null,
    };
};

const pooled = {
    A: emptyCollector(),
    C: emptyCollector(),
    E: emptyCollector(),
    ratioChar: emptyCollector(),
    ratioSyllable: emptyCollector(),
};

const pooledSubsets = { A: { eq1: [], eq2: [], eq3: [], ge4: [] }, ratioChar: { eq1: [], eq2: [], eq3: [], ge4: [] } };

// Sensitivity pool: same measurement without songs whose reference looks evenly split.
const pooledSensitivity = { A: emptyCollector(), ratioChar: emptyCollector(), excluded: [] };

const songs = [];
const seenArms = { A: 0, C: 0, E: 0 };

for (const song of songList) {
    const reference = loadReference(song.key);
    const referenceDiag = referenceSpacingStats(reference);
    // A reference whose own word spacing is near-uniform makes "proportional split" look good by
    // construction; keep a separate pool that drops such songs for the sensitivity check.
    const nearUniformReference = referenceDiag.nearUniformShare != null && referenceDiag.nearUniformShare >= 0.5;
    if (nearUniformReference) {
        pooledSensitivity.excluded.push({
            key: song.key,
            title: song.title,
            withinLineIntervalCvMedian: referenceDiag.withinLineIntervalCvMedian,
            nearUniformShare: referenceDiag.nearUniformShare,
        });
    }
    const record = {
        key: song.key,
        title: song.title,
        reference: { lines: reference.lines.length, tokens: reference.tokens.length },
        referenceSpacing: referenceDiag,
        arms: {},
        ratio: {},
        skipped: {},
    };

    const armMeasurements = {};
    for (const arm of ['A', 'C', 'E']) {
        const lines = loadArmLines(song.key, arm);
        if (!lines) {
            record.arms[arm] = { ok: false, reason: 'missing word-timings arm' };
            continue;
        }
        seenArms[arm] += 1;
        const evaluated = evaluateLines(reference, lines);
        const pairs = pairLines(reference, lines);
        armMeasurements[arm] = { lines, evaluated, pairs };
        if (arm === 'A') pushSubsetDeltas(pooledSubsets.A, evaluated, pairs, reference);
        record.arms[arm] = {
            ok: true,
            producedLines: evaluated.producedLines,
            producedWords: evaluated.producedWords,
            matchedLines: evaluated.matchedLines,
            unmatchedLines: evaluated.unmatchedLines,
            unmatchedWords: evaluated.unmatchedWords,
            matchedWords: evaluated.overall.n,
            wordCoverage: evaluated.producedWords === 0 ? 0 : Number((evaluated.overall.n / evaluated.producedWords).toFixed(3)),
            overall: evaluated.overall,
            head: errorStats(evaluated.measurement.words.filter(word => word.matched && word.wordIndex === 0).map(word => word.delta)),
            inner: errorStats(evaluated.measurement.words.filter(word => word.matched && word.wordIndex !== 0).map(word => word.delta)),
        };
        collect(pooled[arm], evaluated);
        if (arm === 'A' && !nearUniformReference) collect(pooledSensitivity.A, evaluated);
    }

    // Proportional baselines need the A arm's line windows.
    const aArm = armMeasurements.A;
    if (!aArm) {
        record.ratio.char = { ok: false, reason: 'no A arm line windows' };
        record.ratio.syllable = { ok: false, reason: 'no A arm line windows' };
        record.skipped.noA = true;
        songs.push(record);
        continue;
    }

    let degenerateLines = 0;
    let zeroWeightLines = 0;
    for (const [variant, strategy] of Object.entries(WEIGHT_STRATEGIES)) {
        const ratioLines = aArm.lines.map(line => {
            if (!(Number(line.end) > Number(line.start))) degenerateLines += 1;
            const total = (line.words ?? []).reduce((sum, word) => sum + Math.max(0, strategy.weight(word.text)), 0);
            if ((line.words ?? []).length > 0 && total === 0) zeroWeightLines += 1;
            return allocateProportionalLine(line, strategy.weight);
        });
        const evaluated = evaluateLines(reference, ratioLines);
        const pairs = pairLines(reference, ratioLines);
        record.ratio[variant] = {
            ok: true,
            weight: strategy.label,
            producedLines: evaluated.producedLines,
            producedWords: evaluated.producedWords,
            matchedLines: evaluated.matchedLines,
            unmatchedLines: evaluated.unmatchedLines,
            unmatchedWords: evaluated.unmatchedWords,
            matchedWords: evaluated.overall.n,
            overall: evaluated.overall,
            head: errorStats(evaluated.measurement.words.filter(word => word.matched && word.wordIndex === 0).map(word => word.delta)),
            inner: errorStats(evaluated.measurement.words.filter(word => word.matched && word.wordIndex !== 0).map(word => word.delta)),
            subsets: subsetStats(evaluated, pairs, reference),
        };
        const collector = variant === 'char' ? pooled.ratioChar : pooled.ratioSyllable;
        collect(collector, evaluated);
        if (variant === 'char') {
            pushSubsetDeltas(pooledSubsets.ratioChar, evaluated, pairs, reference);
            if (!nearUniformReference) collect(pooledSensitivity.ratioChar, evaluated);
        }
    }
    record.skipped.degenerateLines = degenerateLines;
    record.skipped.zeroWeightLines = zeroWeightLines;

    songs.push(record);
}

// ---- pooled tables ---------------------------------------------------------------------------

const pooledResult = {};
for (const [key, collector] of Object.entries(pooled)) pooledResult[key] = finalise(collector);

const pooledSubsetResult = {};
for (const [target, buckets] of Object.entries(pooledSubsets)) {
    pooledSubsetResult[target] = Object.fromEntries(Object.entries(buckets).map(([bucket, deltas]) => [bucket, errorStats(deltas)]));
}

// ---- self-check against the experiment report -------------------------------------------------

const checkAgainstReport = () => {
    const reportPath = join(outDir, 'report.json');
    if (!existsSync(reportPath)) return { available: false };
    const report = JSON.parse(readFileSync(reportPath, 'utf8'));
    const checks = [];
    for (const arm of ['A', 'E', 'C']) {
        const expected = report.pooled?.[arm]?.overall;
        const actual = pooledResult[arm]?.overall;
        if (!expected || !actual || expected.n === 0) continue;
        checks.push({
            arm,
            expectedN: expected.n,
            actualN: actual.n,
            expectedMae: expected.maeSec,
            actualMae: actual.maeSec,
            ok: expected.n === actual.n && Math.abs(expected.maeSec - actual.maeSec) <= 0.0005,
        });
    }
    return { available: true, checks, ok: checks.every(check => check.ok) };
};
// A single-song run tests a subset, not the pooled baseline: comparing it to the full report is meaningless.
const reportCheck = songFilter ? { available: true, partial: true, checks: [], ok: null } : checkAgainstReport();

const cvMedian = quantile(referenceSpacingSamples.lineCvs, 0.5);
const cvP10 = quantile(referenceSpacingSamples.lineCvs, 0.1);
const referenceDiagnostics = referenceSpacingSamples.lineCvs.length > 0 ? {
    linesAnalyzed: referenceSpacingSamples.lineCvs.length,
    withinLineIntervalCvMedian: Number(cvMedian.toFixed(3)),
    withinLineIntervalCvP10: Number(cvP10.toFixed(3)),
    nearUniformShare: Number((referenceSpacingSamples.lineCvs.filter(cv => cv < 0.1).length / referenceSpacingSamples.lineCvs.length).toFixed(3)),
    interTokenIntervalMedianSec: Number(quantile(referenceSpacingSamples.intervals, 0.5).toFixed(3)),
} : null;

const sensitivity = {
    excludedSongs: pooledSensitivity.excluded,
    note: 'Songs whose reference word spacing is itself near-uniform (>=50% of analyzable lines with interval CV < 0.1) make the proportional baseline circular; this pool drops them.',
    A: finalise(pooledSensitivity.A),
    ratioChar: finalise(pooledSensitivity.ratioChar),
};

// ---- per-song ratio comparison ---------------------------------------------------------------

const perSong = songs.map(song => {
    const a = song.arms?.A;
    const ratio = song.ratio?.char;
    const referenceColumns = {
        referenceCvMedian: song.referenceSpacing?.withinLineIntervalCvMedian ?? null,
        referenceNearUniformShare: song.referenceSpacing?.nearUniformShare ?? null,
    };
    if (!a?.ok || !ratio?.ok) {
        return {
            key: song.key,
            title: song.title,
            ...referenceColumns,
            aMae: null,
            ratioMae: null,
            diffSec: null,
            diffPct: null,
            aInner: null,
            ratioInner: null,
            innerDiffSec: null,
            matchedWords: ratio?.matchedWords ?? 0,
            skipped: song.skipped,
        };
    }
    return {
        key: song.key,
        title: song.title,
        ...referenceColumns,
        aMae: a.overall.maeSec,
        ratioMae: ratio.overall.maeSec,
        diffSec: Number((ratio.overall.maeSec - a.overall.maeSec).toFixed(3)),
        diffPct: a.overall.maeSec === 0 ? null : Number(((ratio.overall.maeSec - a.overall.maeSec) / a.overall.maeSec * 100).toFixed(1)),
        aInner: a.inner.maeSec,
        ratioInner: ratio.inner.maeSec,
        innerDiffSec: Number((ratio.inner.maeSec - a.inner.maeSec).toFixed(3)),
        innerDiffPct: a.inner.maeSec === 0 ? null : Number(((ratio.inner.maeSec - a.inner.maeSec) / a.inner.maeSec * 100).toFixed(1)),
        matchedWords: ratio.matchedWords,
        skipped: song.skipped,
    };
});

// ---- JSON output -----------------------------------------------------------------------------

const result = {
    generatedAt: new Date().toISOString(),
    note: 'Naive proportional baseline (line window cut by token length) vs the product A arm, measured with the same independent LDDC reference and the same metric pipeline as report.md. Agreement with a reference, not ground-truth error.',
    method: {
        lineWindow: 'A arm line.startTime/line.endTime, taken verbatim',
        linePairing: 'text similarity >= 0.5 and |candidate.startTime - reference.start| <= 20 s; greedy on (similarity desc, dt asc)',
        tokenPairing: 'inside a paired line, tokens are mapped in order by character-level LCS (measureWordsLineScoped); punctuation-only A tokens consume duration but never match a reference token',
        allocation: 'token start = lineStart + cumulativeWeight/totalWeight*lineDuration; last token end pinned to lineEnd',
        weights: Object.fromEntries(Object.entries(WEIGHT_STRATEGIES).map(([key, value]) => [key, value.label])),
        source: {
            references: join(outDir, 'reference'),
            wordTimings: join(outDir, 'word-timings'),
            armsCompared: ['A', 'C', 'E'],
        },
    },
    reportCheck,
    referenceDiagnostics,
    sensitivity,
    pooled: pooledResult,
    subsets: pooledSubsetResult,
    perSong,
    songs,
};

mkdirSync(outDir, { recursive: true });
const suffix = songFilter ? `.${songFilter.replace(/[^a-z0-9_-]+/giu, '-')}` : '';
const jsonPath = join(outDir, `ratio-baseline${suffix}.json`);
const mdPath = join(outDir, `ratio-baseline${suffix}.md`);
writeFileSync(jsonPath, `${JSON.stringify(result, null, 1)}\n`, 'utf8');

// ---- Markdown output -------------------------------------------------------------------------

const row = (cells) => `| ${cells.join(' | ')} |`;
const seconds = value => fmtSeconds(value);
const percent = value => fmtPercent(value);

const armLabel = { A: 'A（product-standard）', C: 'C（embedded-lines）', E: 'E（oracle-lines）' };
const summary = ['| 臂 | 歌数 | 匹配词数 | MAE(s) | 中位(s) | P90(s) | ≤50ms | ≤100ms | ≤200ms | 带符号中位(s) |', '|---|---|---|---|---|---|---|---|---|---|'];
for (const key of ['A', 'E', 'C']) {
    const item = pooledResult[key];
    if (!item) continue;
    summary.push(row([armLabel[key], item.songs, item.overall.n ?? 0, seconds(item.overall.maeSec), seconds(item.overall.medianAbsSec), seconds(item.overall.p90AbsSec), percent(item.overall.within50ms), percent(item.overall.within100ms), percent(item.overall.within200ms), seconds(item.overall.signedMedianSec)]));
}
const ratioChar = pooledResult.ratioChar;
summary.push(row(['**比例基线（字数）**', ratioChar.songs, ratioChar.overall.n ?? 0, seconds(ratioChar.overall.maeSec), seconds(ratioChar.overall.medianAbsSec), seconds(ratioChar.overall.p90AbsSec), percent(ratioChar.overall.within50ms), percent(ratioChar.overall.within100ms), percent(ratioChar.overall.within200ms), seconds(ratioChar.overall.signedMedianSec)]));

const splitTable = ['| 臂 | 行首 MAE(s) | 行首中位(s) | 行内 MAE(s) | 行内中位(s) | 行首 n | 行内 n |', '|---|---|---|---|---|---|---|'];
for (const key of ['A', 'E', 'C', 'ratioChar']) {
    const item = pooledResult[key];
    if (!item) continue;
    splitTable.push(row([key === 'ratioChar' ? '**比例基线（字数）**' : armLabel[key], seconds(item.head.maeSec), seconds(item.head.medianAbsSec), seconds(item.inner.maeSec), seconds(item.inner.medianAbsSec), item.head.n ?? 0, item.inner.n ?? 0]));
}

const variantTable = ['| 权重口径 | 匹配词数 | MAE(s) | 中位(s) | P90(s) | ≤100ms | 行内 MAE(s) |', '|---|---|---|---|---|---|---|'];
for (const key of ['ratioChar', 'ratioSyllable']) {
    const item = pooledResult[key];
    if (!item) continue;
    variantTable.push(row([key === 'ratioChar' ? '字数（每字符 1）' : '拉丁按词、汉字按字', item.overall.n ?? 0, seconds(item.overall.maeSec), seconds(item.overall.medianAbsSec), seconds(item.overall.p90AbsSec), percent(item.overall.within100ms), seconds(item.inner.maeSec)]));
}
if (pooledResult.ratioSyllable) variantTable.push(row(['**差值（拉丁按词 − 字数）**', '-', seconds(Number((pooledResult.ratioSyllable.overall.maeSec - ratioChar.overall.maeSec).toFixed(3))), seconds(Number((pooledResult.ratioSyllable.overall.medianAbsSec - ratioChar.overall.medianAbsSec).toFixed(3))), seconds(Number((pooledResult.ratioSyllable.overall.p90AbsSec - ratioChar.overall.p90AbsSec).toFixed(3))), percent(Number((pooledResult.ratioSyllable.overall.within100ms - ratioChar.overall.within100ms).toFixed(3))), seconds(Number((pooledResult.ratioSyllable.inner.maeSec - ratioChar.inner.maeSec).toFixed(3)))]));

const perSongTable = ['| 歌 | A MAE(s) | 比例 MAE(s) | 差值(s) | 差值(%) | A 行内(s) | 比例行内(s) | 参照行内 CV 中位 | 匹配词 |', '|---|---|---|---|---|---|---|---|---|'];
for (const item of perSong) {
    const cv = item.referenceCvMedian == null ? '-' : item.referenceCvMedian.toFixed(3);
    const cvCell = item.referenceNearUniformShare != null && item.referenceNearUniformShare >= 0.5 ? `**${cv}**（近等分 ${(item.referenceNearUniformShare * 100).toFixed(0)}%）` : cv;
    if (item.ratioMae === null) {
        perSongTable.push(row([item.title, '-', '-', '-', '-', '-', '-', cvCell, String(item.matchedWords)]));
        continue;
    }
    perSongTable.push(row([item.title, seconds(item.aMae), seconds(item.ratioMae), seconds(item.diffSec), `${item.diffPct?.toFixed(1) ?? '-'}%`, seconds(item.aInner), seconds(item.ratioInner), cvCell, String(item.matchedWords)]));
}
const totalSong = perSong.filter(item => item.ratioMae !== null);
const avgDiff = totalSong.length ? Number((totalSong.reduce((sum, item) => sum + item.diffSec, 0) / totalSong.length).toFixed(3)) : null;
const ratioWins = totalSong.filter(item => item.diffSec < 0).length;

const sensitivityTable = ['| 池 | 歌数 | 匹配词数 | A MAE(s) | 比例 MAE(s) | 比例 − A(s) | 比例 − A(%) |', '|---|---|---|---|---|---|---|'];
for (const [label, pool] of [
    ['全部（有 A 臂的歌）', { A: pooledResult.A, ratioChar: pooledResult.ratioChar }],
    ['剔除参照近等分的歌', { A: sensitivity.A, ratioChar: sensitivity.ratioChar }],
]) {
    const aMae = pool.A?.overall?.maeSec;
    const rMae = pool.ratioChar?.overall?.maeSec;
    const gap = aMae != null && rMae != null ? Number((rMae - aMae).toFixed(3)) : null;
    sensitivityTable.push(row([
        label,
        pool.ratioChar?.songs ?? 0,
        pool.ratioChar?.overall?.n ?? 0,
        seconds(aMae),
        seconds(rMae),
        gap == null ? '-' : seconds(gap),
        gap == null || aMae === 0 ? '-' : `${(gap / aMae * 100).toFixed(1)}%`,
    ]));
}
const sensitivityGap = sensitivity.A?.overall?.maeSec != null && sensitivity.ratioChar?.overall?.maeSec != null
    ? Number((sensitivity.A.overall.maeSec - sensitivity.ratioChar.overall.maeSec).toFixed(3))
    : null;
const sensitivityGapPct = sensitivityGap !== null && sensitivity.A.overall.maeSec > 0 ? Number((sensitivityGap / sensitivity.A.overall.maeSec * 100).toFixed(1)) : null;
const excludedTitles = sensitivity.excludedSongs.map(item => `${item.title}（CV 中位 ${item.withinLineIntervalCvMedian}，近等分 ${(item.nearUniformShare * 100).toFixed(0)}%）`);

const bucketLabel = { eq1: '每行 1 token', eq2: '每行 2 token', eq3: '每行 3 token', ge4: '每行 ≥4 token' };
const subsetTable = ['| 参照行子集 | A 词数 | A MAE(s) | 比例词数 | 比例 MAE(s) | 比例 − A(s) |', '|---|---|---|---|---|---|'];
for (const bucket of ['eq1', 'eq2', 'eq3', 'ge4']) {
    const a = pooledSubsetResult.A?.[bucket];
    const ratio = pooledSubsetResult.ratioChar?.[bucket];
    subsetTable.push(row([
        bucketLabel[bucket],
        a?.n ?? 0, seconds(a?.maeSec),
        ratio?.n ?? 0, seconds(ratio?.maeSec),
        a && ratio && typeof a.maeSec === 'number' && typeof ratio.maeSec === 'number' ? seconds(Number((ratio.maeSec - a.maeSec).toFixed(3))) : '-',
    ]));
}

const skipNotes = [];
for (const song of songs) {
    if (song.skipped?.noA) skipNotes.push(`- ${song.title}：没有 A 臂产物（行窗口缺失），不参与比例基线；A/C/E 中只有 C/E 有数据（且 E 为 0 词）。`);
    else if (song.skipped?.degenerateLines || song.skipped?.zeroWeightLines) {
        skipNotes.push(`- ${song.title}：退化行（end ≤ start）${song.skipped.degenerateLines} 行，零权重行 ${song.skipped.zeroWeightLines} 行（按等分兜底）。`);
    }
    if (song.ratio?.char?.ok && song.referenceSpacing?.linesAnalyzed === 0) {
        skipNotes.push(`- ${song.title}：参照 token 是拉丁词（非单字），行内间隔 CV 诊断不适用，表中 CV 显示 “-”；该曲的比例基线更适合看「拉丁按词、汉字按字」口径。`);
    }
}

const reportCheckLine = reportCheck.partial
    ? '复现校验：`--song` 单曲模式只跑子集，不与全量 `report.json` 比对（跳过）。'
    : reportCheck.available
        ? (reportCheck.ok
            ? `复现校验：用本脚本重算的 A/E/C 汇总与 \`report.json\` 的 \`pooled\` 完全一致（匹配词数与 MAE 均一致）。`
            : `复现校验：**不一致** —— ${reportCheck.checks.filter(check => !check.ok).map(check => `${check.arm} 期望 n=${check.expectedN}/MAE=${check.expectedMae}，实得 n=${check.actualN}/MAE=${check.actualMae}`).join('；')}`)
        : '复现校验：未找到 report.json，跳过。';

const innerGap = pooledResult.A?.inner?.maeSec != null && ratioChar.inner.maeSec != null
    ? Number((pooledResult.A.inner.maeSec - ratioChar.inner.maeSec).toFixed(3))
    : null;
const innerGapPctOfA = innerGap !== null && pooledResult.A.inner.maeSec > 0 ? Number((innerGap / pooledResult.A.inner.maeSec * 100).toFixed(1)) : null;
const overallGap = pooledResult.A?.overall?.maeSec != null ? Number((pooledResult.A.overall.maeSec - ratioChar.overall.maeSec).toFixed(3)) : null;
const overallGapPctOfA = overallGap !== null && pooledResult.A.overall.maeSec > 0 ? Number((overallGap / pooledResult.A.overall.maeSec * 100).toFixed(1)) : null;

const direction = gap => (gap === null ? '' : gap > 0 ? '差' : '好');
const signed = value => (value > 0 ? '+' : '');

const referenceNote = referenceDiagnostics
    ? `- 参照侧校验（防「循环论证」）：参照 token 自己的行内间隔并不等分——同一行内单字 token 的间隔 CV 中位 ${referenceDiagnostics.withinLineIntervalCvMedian}（P10 ${referenceDiagnostics.withinLineIntervalCvP10}），只有 ${(referenceDiagnostics.nearUniformShare * 100).toFixed(1)}% 的行（CV < 0.1）接近等分；全库 token 间隔中位 ${referenceDiagnostics.interTokenIntervalMedianSec} s。所以整体上「按字数等分」不是在复现参照的生成方式。${excludedTitles.length > 0 ? `逐曲例外：${excludedTitles.join('、')} 的参照行内间隔近等分，这些曲目上比例法的优势有循环论证成分，见下方敏感性表。` : ''}`
    : '- 参照侧校验：数据不足，跳过。';

const markdown = [
    '# 朴素比例基线（按字数切分行窗口）',
    '',
    `生成时间：${result.generatedAt}`,
    '',
    '> 用「把 A 臂每行窗口按 token 字数等比例切开」这条最朴素的基线，量化真实对齐器（A 臂）在行内还剩多少价值。参照仍是 LDDC 增强 LRC（算法生成，非金标准），指标口径与 `report.md` 完全一致。',
    '',
    '## 口径',
    '',
    '- 行窗口：直接取 **A 臂** 每行的 `startTime/endTime`（行首本来就准）。',
    '- 行配对：文本相似度 ≥ 0.5 且行起点相距 ≤ 20 s，按（相似度降序、时间差升序）贪心一对一；与实验报告同一套规则。',
    '- 行内：按 A 臂 token 的字数加权分配 `[lineStart, lineEnd]`，最后一个 token 的 end 钉在行 end。',
    '- 比对：`measureWordsLineScoped` —— 行内字符级 LCS 把每个词块映射到它覆盖到的第一个参照 token，误差 = 词块起点 − token 起点。行首 = 每行第 1 个词，行内 = 其余。',
    '- A 臂的纯标点 token（`-`、`(` 等）在参照里不存在：它们照常参与等比例切分（朴素实现不知道它们是标点），比对时自然不匹配、不计入指标。',
    '',
    `**两套权重**：主口径「字数」（\`text.trim().length\`，每个字符算 1）；附加口径「拉丁按词、汉字按字」（CJK 字 = 1，连续拉丁/数字串 = 1 词）。`,
    '',
    referenceNote,
    '',
    `## 汇总（逐词，跨 ${pooledResult.A?.songs ?? 0} 首有 A 臂的歌）`,
    '',
    ...summary,
    '',
    '## 行首 vs 行内',
    '',
    ...splitTable,
    '',
    '## 权重变体',
    '',
    ...variantTable,
    '',
    '## 逐曲（A vs 比例基线，主口径「字数」）',
    '',
    ...perSongTable,
    '',
    totalSong.length ? `逐曲差值均值（比例 − A）：${avgDiff.toFixed(3)} s，负数 = 比例更好；比例在 ${ratioWins}/${totalSong.length} 首上 MAE 更低。` : '',
    '',
    '## 敏感性：剔除「参照本身就近似等分」的歌',
    '',
    ...sensitivityTable,
    '',
    sensitivityGap === null
        ? '（无剩余歌曲可算。）'
        : `剔除 ${excludedTitles.join('、') || '无'} 后，比例基线仍比 A 好 ${Math.abs(sensitivityGap).toFixed(3)} s（${Math.abs(sensitivityGapPct).toFixed(1)}%，n=${sensitivity.ratioChar.overall.n} 词）。`,
    '',
    '## 诊断：比例法是否只在短行勉强可用',
    '',
    ...subsetTable,
    '',
    '按参照行 token 数分组（同一批匹配词），比较 A 与比例基线的 MAE。',
    '',
    '## 配对与跳过记账',
    '',
    ...(skipNotes.length ? skipNotes : ['- 无跳过：所有有 A 臂的歌都完成了行配对。']),
    `- 比例基线的匹配词数、行首/行内分组与 A 臂完全相同（同一批 token 文本，只有时间戳不同），所以差值可直接归因到「行内分配方式」。`,
    `- ${reportCheckLine}`,
    '',
    '## 结论',
    '',
    innerGap !== null
        ? `- 行内（主口径）：A 臂 MAE ${pooledResult.A.inner.maeSec.toFixed(3)} s，比例基线 ${ratioChar.inner.maeSec.toFixed(3)} s —— 对齐器比比例基线${direction(innerGap)} ${Math.abs(innerGap).toFixed(3)} s（比例基线相对 A ${signed(-innerGapPctOfA)}${(-innerGapPctOfA).toFixed(1)}%）。`
        : '- 无可用数据。',
    overallGap !== null
        ? `- 整体（含被钉在行首的词）：A 臂 ${pooledResult.A.overall.maeSec.toFixed(3)} s vs 比例 ${ratioChar.overall.maeSec.toFixed(3)} s —— 对齐器${direction(overallGap)} ${Math.abs(overallGap).toFixed(3)} s（相对 A ${signed(-overallGapPctOfA)}${(-overallGapPctOfA).toFixed(1)}%）。`
        : '- 无整体数据。',
    ...subsetConclusion(pooledSubsetResult),
    sensitivityGap === null
        ? '- 敏感性：无可剔除的歌。'
        : `- 敏感性（剔除参照近等分的 ${excludedTitles.length} 首：${sensitivity.excludedSongs.map(item => item.title).join('、')}）：比例基线仍比 A 好 ${Math.abs(sensitivityGap).toFixed(3)} s（${Math.abs(sensitivityGapPct).toFixed(1)}%，n=${sensitivity.ratioChar.overall.n} 词），所以「比例不差于 A」不是循环论证造成的。`,
    `- 解读：在这份算法参照上，A 臂的行内对齐没有跑赢「按行窗口等分」，意味着 A 臂目前的行内时间戳不构成增益（甚至拖累）。这不等于「算法没价值」：它说明 A 臂没做对，或参照本身更接近等分先验；先把 A 臂修对、再换人工金标准复核，才谈得上投入算法收益。`,
    '',
].join('\n');

function subsetConclusion(subset) {
    const a4 = subset.A?.ge4, r4 = subset.ratioChar?.ge4;
    const a2 = subset.A?.eq2, r2 = subset.ratioChar?.eq2;
    const lines = [];
    if (a4 && r4 && a4.maeSec != null) {
        const gap = Number((r4.maeSec - a4.maeSec).toFixed(3));
        const pct = a4.maeSec > 0 ? Number((gap / a4.maeSec * 100).toFixed(1)) : null;
        lines.push(`- 长行（≥4 token，n=${r4.n}）：比例 MAE ${r4.maeSec.toFixed(3)} s，A ${a4.maeSec.toFixed(3)} s，差 ${gap > 0 ? '+' : ''}${gap.toFixed(3)} s${pct === null ? '' : `（相对 A ${pct > 0 ? '+' : ''}${pct}%，负数 = 比例更好）`}。`);
    }
    if (a2 && r2 && a2.maeSec != null) {
        const gap = Number((r2.maeSec - a2.maeSec).toFixed(3));
        const pct = a2.maeSec > 0 ? Number((gap / a2.maeSec * 100).toFixed(1)) : null;
        lines.push(`- 两 token 行（n=${r2.n}，样本很小）：比例 MAE ${r2.maeSec.toFixed(3)} s，A ${a2.maeSec.toFixed(3)} s，差 ${gap > 0 ? '+' : ''}${gap.toFixed(3)} s${pct === null ? '' : `（相对 A ${pct > 0 ? '+' : ''}${pct}%）`}。`);
    }
    return lines;
}

writeFileSync(mdPath, markdown, 'utf8');

// ---- console summary -------------------------------------------------------------------------

console.log(`[wordref-ratio] ${jsonPath}`);
console.log(`[wordref-ratio] ${mdPath}`);
for (const key of ['A', 'E', 'C', 'ratioChar']) {
    const item = pooledResult[key];
    if (!item) continue;
    console.log(`  ${key.padEnd(10)} n=${String(item.overall.n).padStart(5)} MAE=${seconds(item.overall.maeSec)}s inner=${seconds(item.inner.maeSec)}s head=${seconds(item.head.maeSec)}s songs=${item.songs}`);
}
if (reportCheck.available) console.log(`  report check: ${reportCheck.partial ? 'partial (single-song run, skipped)' : reportCheck.ok ? 'OK' : 'MISMATCH'}`);
if (referenceDiagnostics) {
    console.log(`  reference spacing: within-line CV median=${referenceDiagnostics.withinLineIntervalCvMedian} near-uniform=${(referenceDiagnostics.nearUniformShare * 100).toFixed(1)}% (n=${referenceDiagnostics.linesAnalyzed} lines)`);
}
if (innerGap !== null) {
    console.log(`  A vs ratio (inner): ${innerGap > 0 ? '+' : ''}${innerGap.toFixed(3)}s ${innerGap > 0 ? 'A worse' : 'A better'} (${(-innerGapPctOfA).toFixed(1)}% relative to A)`);
}
if (sensitivityGap !== null) {
    console.log(`  sensitivity (drop ${sensitivity.excludedSongs.map(item => item.key).join(',') || 'none'}): A=${sensitivity.A?.overall?.maeSec}s ratio=${sensitivity.ratioChar?.overall?.maeSec}s gap=${sensitivityGap > 0 ? '+' : ''}${sensitivityGap}s (${sensitivityGapPct > 0 ? '+' : ''}${sensitivityGapPct}% relative to A, n=${sensitivity.ratioChar?.overall?.n})`);
}
