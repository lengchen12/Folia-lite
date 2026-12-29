#!/usr/bin/env node
/**
 * Sampled benchmark for embedded, line-timed lyrics from the local library.
 *
 * For every sampled song the production generateWordTimingLyrics pipeline gets the embedded
 * line-timed LRC parsed by the product parser and must produce word-level FIA without ASR.
 * Metrics:
 *  - line start movement relative to the embedded timestamp
 *  - line end movement, trim count and gap to the next line start
 *  - line/word coverage and failure codes
 *
 * Usage: node dev/align/library-bench.mjs [--limit N] [--out dir] [--cdp url]
 *        [--library .tmp/current-library.json]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const options = {};
for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = args[i + 1];
    if (!next || next.startsWith('--')) options[key] = true;
    else { options[key] = next; i += 1; }
}
if (options.help) {
    console.log('Usage: node dev/align/library-bench.mjs [--limit N] [--out dir] [--cdp url] [--library file] [--sample file]');
    process.exit(0);
}

const outDir = resolve(options.out ?? 'data/artifacts/library-bench');
const cdp = options.cdp ?? 'http://127.0.0.1:9222';
const libraryPath = resolve(options.library ?? '.tmp/current-library.json');
const samplePath = resolve(options.sample ?? join(outDir, 'sample.json'));
mkdirSync(outDir, { recursive: true });

const library = JSON.parse(readFileSync(libraryPath, 'utf8'));
const starById = new Map();
for (const playlist of library.playlists ?? []) {
    const stars = playlist.builtinStars ?? (playlist.kind === 'favorite' ? 5 : 0);
    if (!stars) continue;
    for (const id of playlist.songIds ?? []) starById.set(id, Math.max(starById.get(id) ?? 0, stars));
}

const hash = value => {
    let h = 2166136261;
    for (let i = 0; i < value.length; i += 1) {
        h ^= value.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
};
const languageOf = song => {
    const text = song.embeddedLyricsContent ?? '';
    if (/[\u3040-\u30ff]/.test(text)) return 'ja';
    if (/[\uac00-\ud7af]/.test(text)) return 'ko';
    if (/[\u4e00-\u9fff]/.test(text)) return 'zh';
    if (/[A-Za-z]/.test(text)) return 'en';
    return 'other';
};
const eligible = (library.songs ?? [])
    .filter(song => !song.hiddenByUser && !song.mergedIntoId)
    .filter(song => typeof song.embeddedLyricsContent === 'string' && /\[\d{1,3}:\d{2}/.test(song.embeddedLyricsContent))
    .filter(song => song.duration > 0);

const buildSample = () => {
    const sorted = list => [...list].sort((a, b) => {
        const diff = hash(`${a.id}|${a.title}|20261229`) - hash(`${b.id}|${b.title}|20261229`);
        return diff || String(a.id).localeCompare(String(b.id));
    });
    const ratedPick = [];
    for (const [star, quota] of [[5, 9], [4, 6], [3, 4], [2, 3], [1, 2]]) {
        ratedPick.push(...sorted(eligible.filter(song => starById.get(song.id) === star)).slice(0, quota));
    }
    const unrated = eligible.filter(song => !starById.get(song.id));
    const unratedPick = [];
    for (const [lang, quota] of [['en', 6], ['ja', 3], ['ko', 2], ['zh', 4], ['other', 1]]) {
        unratedPick.push(...sorted(unrated.filter(song => languageOf(song) === lang)).slice(0, quota));
    }
    return [...ratedPick, ...unratedPick];
};

let sampled = buildSample();
if (existsSync(samplePath) && !options.forceSample) {
    try {
        const saved = JSON.parse(readFileSync(samplePath, 'utf8'));
        if (Array.isArray(saved) && saved.length > 0) sampled = saved;
    } catch { /* regenerate */ }
}
const sample = sampled.map(song => ({
    id: song.id,
    title: song.title,
    artists: song.artists ?? song.artist ?? '',
    fileName: song.fileName,
    filePath: song.filePath,
    durationMs: song.duration,
    stars: starById.get(song.id) ?? 0,
    language: languageOf(song),
}));
writeFileSync(samplePath, `${JSON.stringify(sample, null, 1)}\n`, 'utf8');

const limit = options.limit ? Math.max(1, Number(options.limit)) : sample.length;
const selected = sample.slice(0, limit);
console.log(`[libbench] sample ${sample.length}, running ${selected.length}; out ${outDir}`);
for (const song of sample) {
    console.log(`[libbench] sample: ${song.stars || '-'}★ ${song.language} ${song.title} (${song.artists}) ${song.durationMs ? `${(song.durationMs / 1000).toFixed(0)}s` : ''}`);
}

const round = (value, digits = 3) => typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : value;
const stats = values => {
    const sorted = [...values].sort((a, b) => a - b);
    if (sorted.length === 0) return { n: 0 };
    const abs = sorted.map(value => Math.abs(value));
    const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
    const mae = abs.reduce((sum, value) => sum + value, 0) / abs.length;
    const pct = limit => (limit >= abs.length ? abs.at(-1) : abs[Math.min(abs.length - 1, Math.floor(abs.length * limit))]);
    return {
        n: sorted.length,
        mean: round(mean),
        median: round(sorted[Math.floor(sorted.length * 0.5)]),
        mae: round(mae),
        p50: round(pct(0.5)),
        p90: round(pct(0.9)),
        p95: round(pct(0.95)),
        max: round(abs.at(-1)),
        within100ms: round(abs.filter(value => value <= 0.1).length / sorted.length),
        within200ms: round(abs.filter(value => value <= 0.2).length / sorted.length),
        within500ms: round(abs.filter(value => value <= 0.5).length / sorted.length),
        within1000ms: round(abs.filter(value => value <= 1).length / sorted.length),
    };
};
const percentile = (sorted, ratio) => sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * ratio)))];

const browser = await chromium.connectOverCDP(cdp);
const page = browser.contexts()[0].pages().find(candidate => candidate.url().includes('localhost:3000'));
if (!page) throw new Error('no localhost:3000 page on the CDP endpoint');
await page.waitForLoadState('domcontentloaded').catch(() => {});
await page.waitForTimeout(1000);

const runSong = (songId) => page.evaluate(async ({ songId }) => {
    const q = `?t=${Date.now()}`;
    const db = await import(`/src/services/db.ts${q}`);
    const { buildUnifiedLocalSong } = await import(`/src/services/playbackAdapters.ts${q}`);
    const { parseLRC } = await import(`/src/utils/lyrics/parserCore.ts${q}`);
    const { isSingableLine } = await import(`/src/utils/lyrics/wordTiming.ts${q}`);
    const { generateWordTimingLyrics } = await import(`/src/services/lyrics/wordTimingRun.ts${q}`);
    const { parseFoliaLyricDocument } = await import(`/src/utils/lyrics/foliaLyricDocument.ts${q}`);
    const localSong = await db.getLocalSong(songId);
    if (!localSong) return { ok: false, failure: 'song-not-found' };
    const embedded = localSong.embeddedLyricsContent ?? '';
    if (!embedded) return { ok: false, failure: 'embedded-lyrics-missing' };
    const lyrics = parseLRC(embedded);
    const input = lyrics.lines.map(line => ({
        text: line.fullText,
        start: line.startTime,
        end: line.endTime,
        singable: isSingableLine(line.fullText),
    }));
    const song = buildUnifiedLocalSong({ localSong, matchedSong: null, coverUrl: null, preferOnlineMetadata: false });
    const startedAt = performance.now();
    let result;
    try {
        result = await generateWordTimingLyrics(song, {
            lyrics,
            distribution: 'proportional',
            onProgress: () => {},
        });
    } catch (error) {
        return { ok: false, failure: 'exception', detail: String(error?.stack ?? error), input, elapsedMs: Math.round(performance.now() - startedAt) };
    }
    const elapsedMs = Math.round(performance.now() - startedAt);
    if (!result.ok) return { ok: false, failure: result.failure, detail: result.detail ?? null, input, elapsedMs };
    const parsed = parseFoliaLyricDocument(result.fia);
    if (!parsed) return { ok: false, failure: 'fia-parse-failed', input, elapsedMs };
    const output = parsed.lines.map(line => ({
        text: line.fullText ?? line.text ?? '',
        start: line.startTime,
        end: line.endTime,
        words: (line.words ?? []).map(word => ({ text: word.text, start: word.startTime, end: word.endTime })),
    }));
    return {
        ok: true,
        elapsedMs,
        language: result.language,
        alignedLines: result.alignedLines,
        totalLines: result.totalLines,
        lineDrift: result.lineDrift,
        lineStartDrift: result.lineStartDrift,
        trimmed: result.trimmed,
        unsung: result.unsung,
        fallback: result.fallback,
        sheetOffset: result.sheetOffset,
        input,
        output,
    };
}, { songId });

const report = {
    generatedAt: new Date().toISOString(),
    source: libraryPath,
    cdp,
    sampleCount: sample.length,
    songs: [],
};
const wait = ms => new Promise(resolveWait => setTimeout(resolveWait, ms));

for (let index = 0; index < selected.length; index += 1) {
    const entry = selected[index];
    console.log(`[libbench] ${index + 1}/${selected.length} ${entry.title} (${entry.stars || '-'}★ ${entry.language}) ...`);
    let result;
    try {
        result = await Promise.race([
            runSong(entry.id),
            new Promise((_, reject) => setTimeout(() => reject(new Error('song-timeout')), 6 * 60 * 1000)),
        ]);
    } catch (error) {
        result = { ok: false, failure: 'benchmark-error', detail: String(error?.message ?? error) };
        if (/Execution context|Target page|Navigation|destroyed/i.test(String(error?.message ?? error))) {
            await wait(2000);
        }
    }
    const record = { ...entry, ...result };
    if (result.ok) {
        const lines = [];
        let alignedLooks = 0;
        for (let i = 0; i < result.input.length; i += 1) {
            const inp = result.input[i];
            const out = result.output[i];
            if (!inp?.singable || !out || !Number.isFinite(inp.start) || !Number.isFinite(inp.end) || inp.end <= inp.start) continue;
            const words = out.words ?? [];
            if (words.length > 0) alignedLooks += 1;
            const next = result.input.slice(i + 1).find(item => item.singable && Number.isFinite(item.start) && item.start >= inp.end - 0.05)
                ?? result.input.slice(i + 1).find(item => item.singable && Number.isFinite(item.start) && item.start > inp.start);
            const nextOut = result.output.slice(i + 1).find((item, offset) => {
                const nextIndex = i + 1 + offset;
                return result.input[nextIndex]?.singable && item && Number.isFinite(item.start) && item.start > inp.start;
            });
            lines.push({
                index: i,
                text: inp.text,
                inputStart: inp.start,
                inputEnd: inp.end,
                outputStart: out.start,
                outputEnd: out.end,
                startDelta: out.start - inp.start,
                endDelta: out.end - inp.end,
                trim: inp.end - out.end,
                nextInputStart: next?.start ?? null,
                gapToNext: next ? next.start - out.end : null,
                nextOutputStart: nextOut?.start ?? null,
                gapToNextOutput: nextOut ? nextOut.start - out.end : null,
                inputDuration: inp.end - inp.start,
                outputDuration: out.end - out.start,
                wordCount: words.length,
                wordsMonotonic: words.every((word, wi) => wi === 0 || word.start >= words[wi - 1].start),
                firstWordAtLineStart: words.length > 0 ? Math.abs(words[0].start - out.start) <= 0.02 : false,
                lastWordAtLineEnd: words.length > 0 ? Math.abs(words.at(-1).end - out.end) <= 0.08 : false,
            });
        }
        const startDeltas = lines.map(line => line.startDelta);
        const endDeltas = lines.map(line => line.endDelta);
        const gaps = lines.map(line => line.gapToNext).filter(value => value !== null);
        const outputGaps = lines.map(line => line.gapToNextOutput).filter(value => value !== null);
        const trimDeltas = lines.map(line => line.trim);
        const inputDuration = lines.reduce((sum, line) => sum + line.inputDuration, 0);
        const outputDuration = lines.reduce((sum, line) => sum + line.outputDuration, 0);
        const summary = {
            evaluatedLines: lines.length,
            linesWithWords: alignedLooks,
            start: stats(startDeltas),
            end: stats(endDeltas),
            trimPositive: stats(trimDeltas.filter(value => value > 0)),
            trimmed150: lines.filter(line => line.trim >= 0.15).length,
            extended150: lines.filter(line => line.endDelta >= 0.15).length,
            gapToNext: stats(gaps),
            negativeGaps: gaps.filter(value => value < 0).length,
            smallGaps: gaps.filter(value => value >= 0 && value < 0.08).length,
            gapToNextOutput: stats(outputGaps),
            negativeOutputGaps: outputGaps.filter(value => value < 0).length,
            smallOutputGaps: outputGaps.filter(value => value >= 0 && value < 0.08).length,
            outputOverInputDuration: inputDuration > 0 ? round(outputDuration / inputDuration) : null,
            wordsMonotonic: lines.filter(line => !line.wordsMonotonic).length,
            firstWordAtLineStart: lines.filter(line => line.firstWordAtLineStart).length,
            lastWordAtLineEnd: lines.filter(line => line.lastWordAtLineEnd).length,
            zeroWordLines: lines.filter(line => line.wordCount === 0).length,
        };
        record.summary = summary;
        record.lines = lines;
        console.log(`[libbench]   ok ${entry.title}: ${result.elapsedMs}ms ${result.language} aligned ${result.alignedLines}/${result.totalLines} lines=${lines.length} start MAE ${summary.start.mae}s p90 ${summary.start.p90}s within500 ${(summary.start.within500ms * 100).toFixed(1)}% | end trim>=.15 ${summary.trimmed150} ext>=.15 ${summary.extended150} gaps<0 ${summary.negativeGaps} | words0 ${summary.zeroWordLines}`);
    } else {
        console.log(`[libbench]   FAILED ${entry.title}: ${result.failure} ${result.detail ?? ''} (${result.elapsedMs ?? 0}ms)`);
    }
    report.songs.push(record);
    writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 1)}\n`, 'utf8');
    if (index + 1 < selected.length) await wait(300);
}

const okSongs = report.songs.filter(song => song.ok);
const allLines = okSongs.flatMap(song => song.lines ?? []);
const allGaps = allLines.map(line => line.gapToNext).filter(value => value !== null);
const allOutputGaps = allLines.map(line => line.gapToNextOutput).filter(value => value !== null);
const aggregate = {
    songsRun: report.songs.length,
    songsOk: okSongs.length,
    failures: report.songs.filter(song => !song.ok).reduce((acc, song) => {
        acc[song.failure] = (acc[song.failure] ?? 0) + 1;
        return acc;
    }, {}),
    elapsedMs: {
        total: report.songs.reduce((sum, song) => sum + (song.elapsedMs ?? 0), 0),
        avg: Math.round(report.songs.filter(song => song.elapsedMs).reduce((sum, song) => sum + song.elapsedMs, 0) / Math.max(1, report.songs.filter(song => song.elapsedMs).length)),
    },
    evaluatedLines: allLines.length,
    lineStart: stats(allLines.map(line => line.startDelta)),
    lineEnd: stats(allLines.map(line => line.endDelta)),
    gapToNext: stats(allGaps),
    gapToNextOutput: stats(allOutputGaps),
    trimmed150: allLines.filter(line => line.trim >= 0.15).length,
    extended150: allLines.filter(line => line.endDelta >= 0.15).length,
    negativeGaps: allGaps.filter(value => value < 0).length,
    smallGaps: allGaps.filter(value => value >= 0 && value < 0.08).length,
    negativeOutputGaps: allOutputGaps.filter(value => value < 0).length,
    smallOutputGaps: allOutputGaps.filter(value => value >= 0 && value < 0.08).length,
    zeroWordLines: allLines.filter(line => line.wordCount === 0).length,
    linesWithWords: allLines.filter(line => line.wordCount > 0).length,
    wordsMonotonic: allLines.filter(line => !line.wordsMonotonic).length,
    firstWordAtLineStart: allLines.filter(line => line.firstWordAtLineStart).length,
    lastWordAtLineEnd: allLines.filter(line => line.lastWordAtLineEnd).length,
    fallbackSongs: okSongs.filter(song => song.fallback).length,
    sheetOffsetSongs: okSongs.filter(song => song.sheetOffset).length,
    averageCoverage: okSongs.length > 0 ? round(okSongs.reduce((sum, song) => sum + song.alignedLines / Math.max(1, song.totalLines), 0) / okSongs.length) : null,
    perSong: okSongs.map(song => ({
        title: song.title,
        stars: song.stars,
        language: song.language,
        elapsedMs: song.elapsedMs,
        aligned: `${song.alignedLines}/${song.totalLines}`,
        lines: song.summary.evaluatedLines,
        startMae: song.summary.start.mae,
        startP90: song.summary.start.p90,
        startWithin500: song.summary.start.within500ms,
        endMae: song.summary.end.mae,
        trimmed150: song.summary.trimmed150,
        extended150: song.summary.extended150,
        negativeGaps: song.summary.negativeGaps,
        zeroWordLines: song.summary.zeroWordLines,
        fallback: song.fallback,
        sheetOffset: song.sheetOffset,
    })),
};
report.aggregate = aggregate;
writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 1)}\n`, 'utf8');
console.log('[libbench] aggregate', JSON.stringify({
    songsOk: aggregate.songsOk,
    songsRun: aggregate.songsRun,
    failures: aggregate.failures,
    lines: aggregate.evaluatedLines,
    lineStart: aggregate.lineStart,
    lineEnd: aggregate.lineEnd,
    gapToNext: aggregate.gapToNext,
    gapToNextOutput: aggregate.gapToNextOutput,
    trimmed150: aggregate.trimmed150,
    extended150: aggregate.extended150,
    negativeGaps: aggregate.negativeGaps,
    smallGaps: aggregate.smallGaps,
    negativeOutputGaps: aggregate.negativeOutputGaps,
    smallOutputGaps: aggregate.smallOutputGaps,
    zeroWordLines: aggregate.zeroWordLines,
    wordsMonotonic: aggregate.wordsMonotonic,
    firstWordAtLineStart: aggregate.firstWordAtLineStart,
    lastWordAtLineEnd: aggregate.lastWordAtLineEnd,
    averageCoverage: aggregate.averageCoverage,
    fallbackSongs: aggregate.fallbackSongs,
    sheetOffsetSongs: aggregate.sheetOffsetSongs,
}, null, 1));
console.log(`[libbench] wrote ${join(outDir, 'report.json')}`);
// Never call browser.close(): connectOverCDP would close the app.
process.exit(0);
