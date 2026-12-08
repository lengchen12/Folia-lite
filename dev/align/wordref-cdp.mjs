#!/usr/bin/env node
/**
 * Phase 2 of the word-by-word lyrics experiment: drive the running app over CDP and run the arms.
 *
 * Arms (per-line word timings, compared against the cleaned LDDC reference):
 *   A  product-standard   generateWordTimingLyrics(song, { transcript: 'standard' })
 *   B  product-fine       generateWordTimingLyrics(song, { transcript: 'fine' })
 *   C  embedded-lines     runLineAlignment with fixed windows from the FLAC's own line-timed lyrics
 *   D  asr-fine           runLineAlignment with 5 s ASR dictation windows (independent of lyric times)
 *   E  oracle-lines       runLineAlignment with fixed windows from the reference's own line starts
 *   F  onset-refine       A + onset refinement of each word's start (refineOnsets: true)
 *
 * F is the second attempt after A/B showed the error lives inside the line (head MAE 0.010 s, inner
 * 0.412 s): the vocal stem's onsets only move a word's start, never its order, its end or its line.
 * Everything else (reference, pairing, scoring) is the same code path as A, so F differs from A by
 * exactly the refinement step.
 *
 * The app must already run with `--remote-debugging-port=9222` and serve http://localhost:3000.
 * Only existing product functions are called; nothing under src/ is modified and nothing is written
 * back into the music library.
 *
 * Usage: node dev/align/wordref-cdp.mjs [--arms A,B,C,E] [--songs all|key,key] [--out dir] [--cdp url] [--list]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import {
    REFERENCE_SONGS,
    errorStats,
    measureWordsLineScoped,
    measureWordsTimeContainment,
    parseArgs,
    serializeEnhancedLrc,
    splitHeadInner,
} from './wordref-common.mjs';

const ARMS = ['A', 'B', 'C', 'D', 'E', 'F'];
const ARM_LABEL = {
    A: 'product-standard (generateWordTimingLyrics transcript=standard)',
    B: 'product-fine (generateWordTimingLyrics transcript=fine)',
    C: 'embedded-lines (FLAC line-timed lyrics as fixed windows)',
    D: 'asr-fine (5 s ASR windows, transcript=fine)',
    E: 'oracle-lines (reference line starts as fixed windows; upper-bound reference)',
    F: 'onset-refine (A + vocal-stem onsets move word starts only; refineOnsets=true)',
};

const options = parseArgs(process.argv.slice(2));
if (options.help) {
    console.log([
        'Usage: node dev/align/wordref-cdp.mjs [options]',
        '',
        '  --arms <list>   comma-separated arms to run (default A,B,C,E); any of A,B,C,D,E,F',
        '                  A product standard, B product fine, C embedded lyric line windows,',
        '                  D 5 s ASR windows, E reference line windows (oracle upper bound),',
        '                  F A + onset refinement (only moves word starts; refineOnsets=true)',
        '  --songs <list>  all (default) or comma-separated reference keys',
        `                  (${REFERENCE_SONGS.map(song => song.key).join(', ')})`,
        '  --out <dir>     artifact directory (default data/artifacts/wordref)',
        '  --ref <dir>     cleaned reference directory (default <out>/reference)',
        '  --cdp <url>     CDP endpoint (default http://127.0.0.1:9222)',
        '  --list          only list the songs the app currently has, then exit',
        '  --force         re-run arms already present in <out>/report.json (default: reuse them)',
        '  --help          show this message',
        '',
        'Requires: vite on http://localhost:3000 and the app started with --remote-debugging-port=9222.',
        'Artifacts go under data/artifacts/wordref only; the music library is never modified.',
    ].join('\n'));
    process.exit(0);
}

const outDir = resolve(options.out ?? 'data/artifacts/wordref');
const referenceDir = resolve(options.ref ?? join(outDir, 'reference'));
const cdp = options.cdp ?? 'http://127.0.0.1:9222';
const armList = String(options.arms ?? 'A,B,C,E').split(',').map(value => value.trim().toUpperCase()).filter(Boolean);
for (const arm of armList) {
    if (!ARMS.includes(arm)) {
        console.error(`[wordref] unknown arm: ${arm} (known: ${ARMS.join(',')})`);
        process.exit(1);
    }
}
const wantedKeys = options.songs && options.songs !== 'all'
    ? String(options.songs).split(',').map(value => value.trim().toLowerCase()).filter(Boolean)
    : null;

const allReferences = REFERENCE_SONGS.map(song => {
    const path = join(referenceDir, `${song.key}.json`);
    if (!existsSync(path)) {
        console.error(`[wordref] missing cleaned reference: ${path} (run wordref-reference.mjs first)`);
        process.exit(1);
    }
    return { ...song, reference: JSON.parse(readFileSync(path, 'utf8')) };
});
const references = wantedKeys ? allReferences.filter(song => wantedKeys.includes(song.key)) : allReferences;

const browser = await chromium.connectOverCDP(cdp);
const page = browser.contexts()[0].pages().find(candidate => candidate.url().includes('localhost:3000'));
if (!page) {
    console.error('[wordref] no localhost:3000 page on the CDP endpoint');
    process.exit(1);
}
await page.waitForLoadState('domcontentloaded').catch(() => {});
await page.waitForTimeout(1500);

const fetchInfo = title => page.evaluate(async ({ title }) => {
    const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase();
    const { getLocalSongs } = await import('/src/services/db.ts');
    const { buildUnifiedLocalSong } = await import('/src/services/playbackAdapters.ts');
    const library = await getLocalSongs();
    const wanted = normalize(title);
    const song = library.find(candidate => {
        const have = normalize(candidate.title);
        return have === wanted || have.includes(wanted) || wanted.includes(have);
    });
    if (!song) return { ok: false, failure: 'song-not-found', detail: title };
    const playbackSong = buildUnifiedLocalSong({ localSong: song, matchedSong: null, coverUrl: null, preferOnlineMetadata: false });
    return {
        ok: true,
        songId: song.id,
        matchedTitle: song.title,
        durationSec: song.duration / 1000,
        localOrigin: song.localLyricsOrigin ?? null,
        playbackDurationMs: playbackSong.durationMs,
    };
}, { title });

const runArm = (arm, title, refLines) => page.evaluate(async ({ arm, title, refLines, chunkSeconds }) => {
    const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase();
    const db = await import('/src/services/db.ts');
    const { buildUnifiedLocalSong } = await import('/src/services/playbackAdapters.ts');
    const { resolveLocalSongLyrics } = await import('/src/utils/lyrics/localSongLyrics.ts');
    const { generateWordTimingLyrics } = await import('/src/services/lyrics/wordTimingRun.ts');
    const { runLineAlignment } = await import('/src/services/lyrics/textTimingRun.ts');
    const { asrWindowsFor, asrLineRequests } = await import('/src/services/lyrics/asrLineWindows.ts');
    const { alignLanguageFor, isSingableLine, wordsFromAlignedLine } = await import('/src/utils/lyrics/wordTiming.ts');
    const { WORD_GAP_SECONDS, LINE_GAP_SECONDS } = await import('/src/services/lyrics/wordTimingRun.ts');

    const library = await db.getLocalSongs();
    const wanted = normalize(title);
    const song = library.find(candidate => {
        const have = normalize(candidate.title);
        return have === wanted || have.includes(wanted) || wanted.includes(have);
    });
    if (!song) return { ok: false, failure: 'song-not-found', detail: title };
    const playbackSong = buildUnifiedLocalSong({ localSong: song, matchedSong: null, coverUrl: null, preferOnlineMetadata: false });
    const timedLines = lyrics => (lyrics?.lines ?? []).filter(line => Number.isFinite(line.startTime) && Number.isFinite(line.endTime) && line.endTime > line.startTime && isSingableLine(line.fullText));
    const fromAnswers = (requests, answers) => requests.map((request, index) => ({
        text: request.text,
        startTime: request.start,
        endTime: request.end,
        words: wordsFromLine(request.text, answers[index]),
    }));
    // The product's own word derivation (same helper generateWordTimingLyrics uses), so arm C/E is
    // compared on the same footing as A/B: null lines are ones the aligner refused.
    const wordsFromLine = (fullText, result) => {
        const words = wordsFromAlignedLine(fullText, result);
        return words ? words.map(word => ({ text: word.text, startTime: word.startTime, endTime: word.endTime })) : [];
    };
    // Mirrors applyAnswersToLines' global layout (30 ms between words, 80 ms between lines, a line's
    // own [start,end] is the budget, overflow pushes the tail out instead of piling words up).
    const layoutWords = lines => {
        let cursor = 0;
        return lines.map((line, position) => {
            const words = line.words ?? [];
            if (words.length === 0) return line;
            const timed = line.endTime > line.startTime;
            const nextStart = lines.slice(position + 1)
                .find(item => item.words?.length && item.endTime > item.startTime)?.startTime ?? Number.POSITIVE_INFINITY;
            const low = Math.max(timed ? line.startTime : 0, cursor > 0 ? cursor + LINE_GAP_SECONDS : 0);
            const needed = Math.max(0, words.length - 1) * WORD_GAP_SECONDS;
            const high = timed
                ? Math.max(low + needed, Math.min(line.endTime, nextStart - LINE_GAP_SECONDS))
                : Math.max(low + needed, words[words.length - 1].startTime + WORD_GAP_SECONDS);
            const span = Math.max(0, high - low);
            const step = Math.min(WORD_GAP_SECONDS, span / Math.max(1, words.length - 1));
            const first = words[0].startTime;
            const measured = words[words.length - 1].startTime - first;
            const totalWeight = words.reduce((sum, word) => sum + Math.max(1, word.text.replace(/\s+/gu, '').length), 0);
            let walked = 0;
            const starts = words.map((word, index) => {
                const weight = Math.max(1, word.text.replace(/\s+/gu, '').length);
                const ratio = measured > 0.001
                    ? (word.startTime - first) / measured
                    : totalWeight > 0 ? walked / totalWeight : index / Math.max(1, words.length - 1);
                walked += weight;
                return low + Math.min(1, Math.max(0, ratio)) * span;
            });
            for (let index = 1; index < starts.length; index += 1) starts[index] = Math.max(starts[index], starts[index - 1] + step);
            const overflow = starts[starts.length - 1] - high;
            if (overflow > 0 && starts.length > 1) {
                for (let index = 0; index < starts.length; index += 1) starts[index] -= (overflow * index) / (starts.length - 1);
                for (let index = 1; index < starts.length; index += 1) starts[index] = Math.max(starts[index], starts[index - 1] + step);
            }
            const lastDuration = Math.max(WORD_GAP_SECONDS, timed
                ? Math.max(0, line.endTime - starts[starts.length - 1])
                : words[words.length - 1].endTime - words[words.length - 1].startTime);
            const repaired = words.map((word, index) => ({
                text: word.text,
                startTime: Math.round(starts[index] * 1000) / 1000,
                endTime: Math.round((index + 1 < starts.length ? starts[index + 1] : starts[starts.length - 1] + lastDuration) * 1000) / 1000,
            }));
            cursor = repaired[repaired.length - 1].endTime;
            return { ...line, words: repaired };
        });
    };
    const localLyrics = (await resolveLocalSongLyrics(song, 'local').catch(() => null))?.lyrics;
    const embeddedLyrics = (await resolveLocalSongLyrics(song, 'embedded').catch(() => null))?.lyrics;
    const productRequests = timedLines(localLyrics).map(line => ({ text: line.fullText, start: line.startTime, end: line.endTime }));
    const startedAt = performance.now();
    const elapsed = () => Math.round(performance.now() - startedAt);
    try {
        if (arm === 'A' || arm === 'B' || arm === 'F') {
            const res = await generateWordTimingLyrics(playbackSong, {
                transcript: arm === 'B' ? 'fine' : 'standard',
                refineOnsets: arm === 'F',
                onProgress: () => {},
            });
            if (!res.ok) return { ok: false, failure: res.failure, detail: res.detail, elapsedMs: elapsed() };
            const doc = typeof res.fia === 'string' ? JSON.parse(res.fia) : res.fia;
            return {
                ok: true,
                alignedLines: res.alignedLines,
                totalLines: res.totalLines,
                lineDrift: res.lineDrift,
                elapsedMs: elapsed(),
                lines: (doc.lyrics?.lines ?? []).map(line => ({
                    text: line.fullText ?? '',
                    startTime: line.startTime,
                    endTime: line.endTime,
                    words: (line.words ?? []).map(word => ({ text: word.text, startTime: word.startTime, endTime: word.endTime })),
                })),
            };
        }
        if (arm === 'C' || arm === 'E' || arm === 'D') {
            let requests;
            let deriveWindows;
            if (arm === 'C') {
                requests = timedLines(embeddedLyrics).map(line => ({ text: line.fullText, start: line.startTime, end: line.endTime }));
            } else if (arm === 'E') {
                requests = refLines
                    .map(line => ({ text: line.text, start: line.start, end: line.end }))
                    // Spoken credit lines are not sung; an oracle window over silence would only add noise.
                    .filter(line => !/^(lyrics|composed|produced|written|arranged|performed)\s*by\b/i.test(line.text));
            } else {
                requests = productRequests;
                const texts = productRequests.map(request => request.text);
                const durationSec = playbackSong.durationMs / 1000;
                deriveWindows = samples => asrWindowsFor(texts, samples, durationSec, { chunkSeconds }).then(windows => (windows ? asrLineRequests(windows) : null));
            }
            if (!requests || requests.length < 5) return { ok: false, failure: 'too-few-requests', detail: String(requests?.length ?? 0), elapsedMs: elapsed() };
            const language = alignLanguageFor(
                requests.map(request => ({ fullText: request.text, startTime: request.start })),
                `${song.title ?? ''} ${(song.artists ?? []).map(artist => artist?.name ?? '').join(' ')}`,
            );
            const res = await runLineAlignment(playbackSong, requests, language, { onProgress: () => {}, deriveWindows });
            if (!res.ok) return { ok: false, failure: res.failure, detail: res.detail, elapsedMs: elapsed() };
            return {
                ok: true,
                language,
                windowsFrom: res.windowsFrom ?? null,
                elapsedMs: elapsed(),
                lines: layoutWords(fromAnswers(res.requests ?? requests, res.answers)),
            };
        }
        return { ok: false, failure: 'unknown-arm', elapsedMs: elapsed() };
    } catch (error) {
        return { ok: false, failure: 'threw', detail: String(error?.stack?.split('\n')[0] ?? error), elapsedMs: elapsed() };
    }
}, { arm, title, refLines, chunkSeconds: 5 });

if (options.list) {
    for (const song of references) {
        const info = await fetchInfo(song.title);
        console.log(info.ok ? `  ${song.title} -> ${info.matchedTitle} (${info.songId}, ${info.durationSec}s, origin=${info.localOrigin})` : `  ${song.title} -> NOT FOUND`);
    }
    process.exit(0);
}

const round = (value, digits = 3) => (typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : value);
const percent = value => (typeof value === 'number' ? `${(value * 100).toFixed(1)}%` : '-');
const seconds = value => (typeof value === 'number' ? value.toFixed(3) : '-');

const report = {
    generatedAt: new Date().toISOString(),
    cdp,
    note: 'Agreement with an independent algorithm-generated reference (LDDC enhanced LRC). Not ground-truth error.',
    arms: Object.fromEntries(armList.map(arm => [arm, ARM_LABEL[arm]])),
    songs: [],
};
mkdirSync(join(outDir, 'lyrics'), { recursive: true });
mkdirSync(join(outDir, 'word-timings'), { recursive: true });
for (const arm of armList) mkdirSync(join(outDir, 'lyrics', arm), { recursive: true });

const previousSongs = (() => {
    const previousPath = join(outDir, 'report.json');
    if (!existsSync(previousPath)) return new Map();
    try {
        return new Map((JSON.parse(readFileSync(previousPath, 'utf8')).songs ?? []).map(song => [song.key, song]));
    } catch {
        return new Map();
    }
})();

for (const song of references) {
    const ref = song.reference;
    console.log(`[wordref] ${song.title}: ${armList.join(',')} ...`);
    const startedAt = Date.now();
    const info = await fetchInfo(song.title);
    if (!info.ok) {
        console.error(`[wordref] ${song.title}: FAILED ${info.failure}`);
        report.songs.push({ key: song.key, title: song.title, failed: info.failure });
        continue;
    }
    const perArm = {};
    for (const arm of armList) {
        const cached = options.force ? null : previousSongs.get(song.key)?.arms?.[arm];
        // 'threw' is this script, 'vocals-failed' was a transient worker shutdown: never reuse either as a result.
        if (cached && cached.failure !== 'threw' && cached.failure !== 'vocals-failed') {
            perArm[arm] = cached;
            console.log(`[wordref]   ${arm}: cached (${cached.ok ? 'ok' : cached.failure})`);
            continue;
        }
        const armResult = await runArm(arm, song.title, ref.lines.map(line => ({ text: line.text, start: line.start, end: line.end })));
        if (!armResult.ok) {
            perArm[arm] = { ok: false, failure: armResult.failure, detail: armResult.detail ?? null, elapsedMs: armResult.elapsedMs };
            console.log(`[wordref]   ${arm}: FAILED ${armResult.failure} ${armResult.detail ?? ''} (${armResult.elapsedMs}ms)`);
            continue;
        }
        const lines = armResult.lines.map(line => ({ startTime: line.startTime, endTime: line.endTime, words: line.words ?? [] }));
        const totalWords = lines.reduce((sum, line) => sum + line.words.length, 0);
        const measurement = measureWordsLineScoped(ref, lines);
        const matched = measurement.words.filter(word => word.matched);
        const stats = errorStats(matched.map(word => word.delta));
        const split = splitHeadInner(measurement.words);
        perArm[arm] = {
            ok: true,
            elapsedMs: armResult.elapsedMs,
            language: armResult.language ?? null,
            windowsFrom: armResult.windowsFrom ?? null,
            alignedLines: armResult.alignedLines ?? null,
            totalLines: armResult.totalLines ?? null,
            lineDrift: armResult.lineDrift ?? null,
            producedLines: lines.length,
            producedWords: totalWords,
            matchedLines: measurement.matchedLines,
            unmatchedLines: measurement.unmatchedLines,
            matchedWords: stats.n,
            wordCoverage: round(stats.n / Math.max(1, totalWords)),
            overall: stats,
            head: split.head,
            inner: split.inner,
            containment: errorStats(measureWordsTimeContainment(ref, lines).words.filter(word => word.matched).map(word => word.delta)),
        };
        writeFileSync(join(outDir, 'lyrics', arm, `${song.key}.lrc`), serializeEnhancedLrc(
            armResult.lines.map(line => ({ startTime: line.startTime, endTime: line.endTime, words: line.words ?? [] })),
            { ti: song.title, ar: song.artist, al: arm },
        ), 'utf8');
        console.log(`[wordref]   ${arm}: MAE ${seconds(stats.maeSec)}s | head ${seconds(split.head.maeSec)} / inner ${seconds(split.inner.maeSec)}`
            + ` | within100ms ${percent(stats.within100ms)} | signed ${seconds(stats.signedMedianSec)}s`
            + ` | matched ${stats.n}/${totalWords} words, ${measurement.unmatchedLines} lines unmatched | ${armResult.elapsedMs}ms`);
        const timingPath = join(outDir, 'word-timings', `${song.key}.json`);
        const timing = existsSync(timingPath) ? JSON.parse(readFileSync(timingPath, 'utf8')) : {
            key: song.key, title: song.title, songId: info.songId, durationSec: info.durationSec, reference: ref.stats, arms: {},
        };
        timing.arms[arm] = armResult.lines.map(line => ({
            text: line.text,
            start: line.startTime,
            end: line.endTime,
            words: (line.words ?? []).map(word => ({ text: word.text, startTime: word.startTime, endTime: word.endTime })),
        }));
        writeFileSync(timingPath, `${JSON.stringify(timing, null, 1)}\n`, 'utf8');
    }
    report.songs.push({
        key: song.key,
        title: song.title,
        artist: song.artist,
        songId: info.songId,
        durationSec: info.durationSec,
        localOrigin: info.localOrigin ?? null,
        reference: ref.stats,
        arms: perArm,
        elapsedMs: Date.now() - startedAt,
    });
    writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 1)}\n`, 'utf8');
    console.log(`[wordref] ${song.title} done in ${Math.round((Date.now() - startedAt) / 1000)}s`);
}

// Merge anything this run did not (re)produce, so a renderer reload mid-run does not lose earlier songs
// or arms: take whole song records from report.json, and rebuild missing arms from word-timings/<key>.json.
{
    const byKey = new Map(report.songs.map(song => [song.key, song]));
    for (const song of allReferences) {
        const ref = song.reference;
        const timingPath = join(outDir, 'word-timings', `${song.key}.json`);
        const timing = existsSync(timingPath) ? JSON.parse(readFileSync(timingPath, 'utf8')) : null;
        let current = byKey.get(song.key);
        if (!current) {
            const previous = previousSongs.get(song.key);
            current = previous ? { ...previous, arms: { ...(previous.arms ?? {}) } } : {
                key: song.key, title: song.title, artist: song.artist,
                songId: timing?.songId ?? null, durationSec: timing?.durationSec ?? null,
                localOrigin: null, reference: ref.stats, arms: {},
            };
            report.songs.push(current);
            byKey.set(song.key, current);
        }
        if (!current.arms) current.arms = {};
        for (const [arm, rawLines] of Object.entries(timing?.arms ?? {})) {
            const existing = current.arms[arm];
            if (existing && existing.ok !== undefined && existing.rebuiltFromWordTimings !== true) continue;
            const lines = rawLines.map(line => ({
                startTime: line.start ?? line.startTime,
                endTime: line.end ?? line.endTime,
                words: (line.words ?? []).map(word => ({ text: word.text, startTime: word.start ?? word.startTime, endTime: word.end ?? word.endTime })),
            }));
            const producedWords = lines.reduce((sum, line) => sum + line.words.length, 0);
            const measurement = measureWordsLineScoped(ref, lines);
            const stats = errorStats(measurement.words.filter(word => word.matched).map(word => word.delta));
            const split = splitHeadInner(measurement.words);
            current.arms[arm] = {
                ok: true,
                rebuiltFromWordTimings: true,
                elapsedMs: null,
                language: null,
                windowsFrom: null,
                producedLines: lines.length,
                producedWords,
                matchedLines: measurement.matchedLines,
                unmatchedLines: measurement.unmatchedLines,
                matchedWords: stats.n,
                wordCoverage: round(stats.n / Math.max(1, producedWords)),
                overall: stats,
                head: split.head,
                inner: split.inner,
                containment: errorStats(measureWordsTimeContainment(ref, lines).words.filter(word => word.matched).map(word => word.delta)),
            };
            console.log(`[wordref]   ${song.title} ${arm}: rebuilt from word-timings (${stats.n}/${producedWords} words)`);
        }
    }
    const order = new Map(REFERENCE_SONGS.map((song, index) => [song.key, index]));
    report.songs.sort((a, b) => (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99));
}

// Pooled summary per arm, split head/inner, recomputed from the saved per-song timings.
const pooled = {};
const pooledArms = ARMS.filter(arm => report.songs.some(song => song.arms?.[arm]?.ok));
for (const arm of pooledArms) {
    const deltas = [];
    const headDeltas = [];
    const innerDeltas = [];
    for (const song of report.songs) {
        if (!song.arms?.[arm]?.ok) continue;
        const ref = allReferences.find(item => item.key === song.key)?.reference;
        const timingPath = join(outDir, 'word-timings', `${song.key}.json`);
        if (!ref || !existsSync(timingPath)) continue;
        const timing = JSON.parse(readFileSync(timingPath, 'utf8'));
        const measurement = measureWordsLineScoped(ref, (timing.arms[arm] ?? []).map(line => ({
            startTime: line.start ?? line.startTime,
            endTime: line.end ?? line.endTime,
            words: line.words.map(word => ({ text: word.text, startTime: word.start ?? word.startTime, endTime: word.end ?? word.endTime })),
        })));
        for (const word of measurement.words) {
            if (!word.matched) continue;
            deltas.push(word.delta);
            (word.wordIndex === 0 ? headDeltas : innerDeltas).push(word.delta);
        }
    }
    pooled[arm] = { overall: errorStats(deltas), head: errorStats(headDeltas), inner: errorStats(innerDeltas) };
}
report.pooled = pooled;
writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 1)}\n`, 'utf8');

const armTable = ['| 臂 | 歌数 | 匹配词数 | MAE(s) | 中位(s) | P90(s) | ≤50ms | ≤100ms | ≤200ms | 带符号中位(s) |', '|---|---|---|---|---|---|---|---|---|---|'];
for (const arm of pooledArms) {
    const stats = pooled[arm]?.overall ?? {};
    armTable.push(`| ${arm} | ${report.songs.filter(song => song.arms?.[arm]?.ok).length} | ${stats.n ?? 0} | ${seconds(stats.maeSec)} | ${seconds(stats.medianAbsSec)} | ${seconds(stats.p90AbsSec)} | ${percent(stats.within50ms)} | ${percent(stats.within100ms)} | ${percent(stats.within200ms)} | ${seconds(stats.signedMedianSec)} |`);
}
const splitTable = ['| 臂 | 行首 MAE(s) | 行首中位(s) | 行内 MAE(s) | 行内中位(s) | 行首 n | 行内 n |', '|---|---|---|---|---|---|---|'];
for (const arm of pooledArms) {
    const head = pooled[arm]?.head ?? {};
    const inner = pooled[arm]?.inner ?? {};
    splitTable.push(`| ${arm} | ${seconds(head.maeSec)} | ${seconds(head.medianAbsSec)} | ${seconds(inner.maeSec)} | ${seconds(inner.medianAbsSec)} | ${head.n ?? 0} | ${inner.n ?? 0} |`);
}
const perSongTable = ['| 歌 | 参照行/token | 臂 | MAE(s) | 行首(s) | 行内(s) | ≤100ms | 匹配词/总词 | 未匹配行 |', '|---|---|---|---|---|---|---|---|---|'];
for (const song of report.songs) {
    if (!song.arms) continue;
    for (const arm of pooledArms) {
        const item = song.arms[arm];
        if (!item?.ok) continue;
        perSongTable.push(`| ${song.title} | ${song.reference?.lines ?? '-'}/${song.reference?.tokens ?? '-'} | ${arm} | ${seconds(item.overall.maeSec)} | ${seconds(item.head.maeSec)} | ${seconds(item.inner.maeSec)} | ${percent(item.overall.within100ms)} | ${item.matchedWords}/${item.producedWords} | ${item.unmatchedLines} |`);
    }
}
const referenceTable = ['| 歌 | 参照行 | token 数 | 首 token(s) | 末 token(s) | 曲长(s) | 末 token 距尾(s) | 删译文行 | 删名单行 | 可靠度 |', '|---|---|---|---|---|---|---|---|---|---|'];
for (const song of allReferences) {
    const stats = song.reference.stats ?? {};
    const reliability = stats.reliability?.label ?? '-';
    const flags = (stats.reliability?.flags ?? []).join('/');
    referenceTable.push(`| ${song.title} | ${stats.lines ?? '-'} | ${stats.tokens ?? '-'} | ${seconds(stats.firstStartSec)} | ${seconds(stats.lastEndSec)} | ${seconds(stats.durationSec)} | ${seconds(stats.lastTagVsDurationSec)} | ${stats.removed?.translation ?? '-'} | ${stats.removed?.credit ?? '-'} | ${reliability}${flags ? `（${flags}）` : ''} |`);
}
const armLegend = ['| 臂 | 定义 |', '|---|---|'];
for (const arm of pooledArms) armLegend.push(`| ${arm} | ${ARM_LABEL[arm]} |`);
const emptyArms = [];
for (const song of report.songs) {
    for (const arm of pooledArms) {
        const item = song.arms?.[arm];
        if (item?.ok && item.matchedWords > 0) continue;
        emptyArms.push(`| ${song.title} | ${arm} | ${item?.ok ? '0 词' : (item?.failure ?? '未运行')} | ${item?.detail ?? '-'} |`);
    }
}
const markdown = [
    '# 逐字歌词准确性对照实验（LDDC 独立参照）',
    '',
    `生成时间：${report.generatedAt}`,
    '',
    '> 参照是 LDDC v0.9.2 生成的增强 LRC（在线曲库算法产物），本身不是人工金标准，因此下表衡量的是「与独立参照的一致程度」，不是「相对真值的误差」。',
    '> 比对口径：先按行文本（相似度 ≥0.5 且行起点相距 ≤20 s）把产品行与参照行配对，行内做字符级 LCS；每个产品词块归到它覆盖到的第一个参照 token，误差 = 词块起点 − token 起点。行首 = 每行第 1 个词，行内 = 其余。',
    '',
    '## 臂',
    '', ...armLegend, '',
    '## 参照统计',
    '', ...referenceTable, '',
    '## 汇总',
    '', ...armTable, '',
    '口径提醒：',
    '- A/B/E 的窗口起点直接取自行时间（A=曲库歌词行时间，E=参照行起点），产品又把每行首词钉在行起点，所以 A/E 的「行首误差≈0」是结构性结果，不代表行级窗口天然准确；行首误差只在 C（内嵌 LRC 行时间与参照不同）上有信息量。',
    '- A 与 B 的 `transcript` 只在「歌词行无时间、需要听写窗口」时才有区别；本实验 8 首的曲库歌词全部带行时间，故 A/B 数字逐位相同（可作为开关无效的验证）。',
    '- F 是在 A 的输出上再跑一次起音细化（只动词起点：±120 ms 搜索、最小位移 20 ms、词间/词尾各留 30 ms；词序、行时间、词尾不变），因此 F−A 就是「人声起音候选」的净效应。',
    '- C 的行匹配更严（内嵌歌词行数与文本常与参照不同），匹配到的词数少于其他臂，跨臂比较时看同一首歌内相对差。',
    '',
    '## 行首 vs 行内',
    '', ...splitTable, '',
    '## 逐曲',
    '', ...perSongTable, '',
    ...(emptyArms.length ? ['## 未产出/失败的臂', '', '| 歌 | 臂 | 结果 | 细节 |', '|---|---|---|---|', ...emptyArms, ''] : []),
    '## 复现',
    '',
    '```powershell',
    '$env:ELECTRON_RUN_AS_NODE=$null; $env:ELECTRON_DEV=\'true\'',
    'Start-Process node.exe node_modules\\vite\\bin\\vite.js --port 3000 --strictPort',
    'Start-Process node_modules\\electron\\dist\\electron.exe . --remote-debugging-port=9222',
    'node dev\\align\\wordref-reference.mjs          # 解析/清洗 LDDC 参照',
    'node dev\\align\\wordref-libdump.mjs            # 曲库歌词快照',
    'node dev\\align\\wordref-cdp.mjs --arms A,B,C,D,E --songs all --out data/artifacts/wordref',
    'node dev\\align\\wordref-offline.mjs             # 用上一轮 p0 产物做离线比对',
    '```',
].join('\n');
writeFileSync(join(outDir, 'report.md'), markdown, 'utf8');
console.log(`[wordref] wrote ${join(outDir, 'report.json')} and report.md`);
// Never call browser.close(): with connectOverCDP it would close the app itself.
process.exit(0);
