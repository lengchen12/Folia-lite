#!/usr/bin/env node
/**
 * Benchmarks the product's ASR timing chain against word-timed sidecars in the local library.
 *
 * The reference is the sidecar itself (LDDC enhanced LRC / AMLL TTML), used only for its text and
 * timestamps: reference times are never passed into the ASR chain. For each song the chain gets
 * plain text, estimates windows, runs ASR dictation + forced alignment, then we compare the line
 * start/end times and per-word start times with the sidecar.
 *
 * Usage: node dev/align/sidecar-bench.mjs [--songs all|key,key] [--out dir] [--cdp url] [--chunk 5]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import {
    SIDECAR_SONGS,
    errorStats,
    normalizeText,
    parseArgs,
    readSidecarReference,
    referenceStats,
    textSimilarity,
} from './wordref-common.mjs';

const options = parseArgs(process.argv.slice(2));
if (options.help) {
    console.log([
        'Usage: node dev/align/sidecar-bench.mjs [options]',
        '  --songs <list>  all (default) or comma-separated keys',
        '  --out <dir>     artifact directory (default data/artifacts/sidecar-bench)',
        '  --cdp <url>     CDP endpoint (default http://127.0.0.1:9222)',
        '  --root <dir>    music library root (default D:/音乐/歌曲)',
        '  --chunk <sec>   ASR chunk seconds (default: product 5)',
        '  --refs-only     only rebuild and report cleaned references',
    ].join('\n'));
    process.exit(0);
}

const root = resolve(options.root ?? 'D:/音乐/歌曲');
const outDir = resolve(options.out ?? 'data/artifacts/sidecar-bench');
const referenceDir = join(outDir, 'reference');
const cdp = options.cdp ?? 'http://127.0.0.1:9222';
const chunkSeconds = options.chunk ? Number(options.chunk) : 5;
const wanted = options.songs && options.songs !== 'all'
    ? String(options.songs).split(',').map(value => value.trim().toLowerCase()).filter(Boolean)
    : null;
const songs = SIDECAR_SONGS.filter(song => !wanted || wanted.includes(song.key));
mkdirSync(referenceDir, { recursive: true });

const libraryPath = resolve('data/artifacts/wordref/library.json');
const library = existsSync(libraryPath) ? JSON.parse(readFileSync(libraryPath, 'utf8')) : { songs: [] };
const libraryByKey = new Map((library.songs ?? []).map(song => [song.key, song]));

const references = songs.map(song => {
    const path = join(root, song.sidecar);
    if (!existsSync(path)) throw new Error(`missing sidecar: ${path}`);
    const lib = libraryByKey.get(song.key);
    const libraryTexts = [
        ...(lib?.local?.lines ?? []).map(line => line.text),
        ...(lib?.embedded?.lines ?? []).map(line => line.text),
    ].filter(text => text && text.trim());
    const reference = readSidecarReference(path, { libraryTexts, title: song.title });
    const stats = referenceStats(reference, { durationSec: lib?.durationSec ?? null });
    writeFileSync(join(referenceDir, `${song.key}.json`), `${JSON.stringify({ ...song, source: path, removed: reference.removed, stats, lines: reference.lines, tokens: reference.tokens }, null, 1)}\n`, 'utf8');
    console.log(`[sidecar] ${song.title}: ${stats.lines} lines / ${stats.tokens} tokens | first ${stats.firstStartSec?.toFixed(2)}s, last ${stats.lastEndSec?.toFixed(2)}s`)
    return { ...song, reference, stats };
});

if (options['refs-only'] || options.refsOnly) process.exit(0);

const browser = await chromium.connectOverCDP(cdp);
const page = browser.contexts()[0].pages().find(candidate => candidate.url().includes('localhost:3000'));
if (!page) throw new Error('no localhost:3000 page on the CDP endpoint');
await page.waitForLoadState('domcontentloaded').catch(() => {});
await page.waitForTimeout(1000);

const round = (value, digits = 3) => typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : value;
const percent = value => typeof value === 'number' ? `${(value * 100).toFixed(1)}%` : '-';
const sec = value => typeof value === 'number' ? `${value.toFixed(3)}s` : '-';

const lineStats = (refLines, candidateLines) => {
    const starts = [];
    const ends = [];
    const startSigned = [];
    const endSigned = [];
    for (let index = 0; index < refLines.length; index += 1) {
        const ref = refLines[index];
        const candidate = candidateLines[index];
        if (!candidate) continue;
        starts.push(Math.abs(candidate.start - ref.start));
        ends.push(Math.abs(candidate.end - ref.end));
        startSigned.push(candidate.start - ref.start);
        endSigned.push(candidate.end - ref.end);
    }
    return { start: errorStats(starts), end: errorStats(ends), startSignedMedian: errorStats(startSigned).signedMedianSec, endSignedMedian: errorStats(endSigned).signedMedianSec };
};

const wordStatsByIndex = (refLines, candidateLines) => {
    const measurements = [];
    let unmatched = 0;
    for (let lineIndex = 0; lineIndex < refLines.length; lineIndex += 1) {
        const ref = refLines[lineIndex];
        const candidate = candidateLines[lineIndex];
        const words = candidate?.words ?? [];
        const refTokens = ref.tokens;
        const refChars = [];
        const refOwner = [];
        for (let tokenIndex = 0; tokenIndex < refTokens.length; tokenIndex += 1) {
            for (const char of normalizeText(refTokens[tokenIndex].text)) {
                refChars.push(char);
                refOwner.push(tokenIndex);
            }
        }
        const wordChars = [];
        const wordOwner = [];
        words.forEach((word, wordIndex) => {
            for (const char of normalizeText(word.text)) {
                wordChars.push(char);
                wordOwner.push(wordIndex);
            }
        });
        const firstTokenOfWord = new Map();
        if (refChars.length > 0 && wordChars.length > 0) {
            const n = refChars.length;
            const m = wordChars.length;
            const width = m + 1;
            const table = new Int32Array((n + 1) * width);
            for (let i = 1; i <= n; i += 1) {
                const rowBase = i * width;
                const prevBase = (i - 1) * width;
                for (let j = 1; j <= m; j += 1) {
                    table[rowBase + j] = Math.max(
                        table[prevBase + j],
                        table[rowBase + j - 1],
                        refChars[i - 1] === wordChars[j - 1] ? table[prevBase + j - 1] + 1 : 0,
                    );
                }
            }
            let i = n;
            let j = m;
            while (i > 0 && j > 0) {
                if (refChars[i - 1] === wordChars[j - 1] && table[i * width + j] === table[(i - 1) * width + j - 1] + 1) {
                    const wordIndex = wordOwner[j - 1];
                    const tokenIndex = refOwner[i - 1];
                    const existing = firstTokenOfWord.get(wordIndex);
                    if (existing === undefined || tokenIndex < existing) firstTokenOfWord.set(wordIndex, tokenIndex);
                    i -= 1;
                    j -= 1;
                } else if (table[(i - 1) * width + j] >= table[i * width + j - 1]) {
                    i -= 1;
                } else {
                    j -= 1;
                }
            }
        }
        words.forEach((word, wordIndex) => {
            const tokenIndex = firstTokenOfWord.get(wordIndex);
            if (tokenIndex === undefined) {
                unmatched += 1;
                return;
            }
            const refToken = refTokens[tokenIndex];
            measurements.push({
                lineIndex,
                wordIndex,
                delta: word.startTime - refToken.start,
                word,
                refStart: refToken.start,
                refEnd: refToken.end ?? (tokenIndex + 1 < refTokens.length ? refTokens[tokenIndex + 1].start : ref.end),
            });
        });
    }
    const deltas = measurements.map(item => item.delta);
    const head = measurements.filter(item => item.wordIndex === 0).map(item => item.delta);
    const inner = measurements.filter(item => item.wordIndex > 0).map(item => item.delta);
    const endDeltas = measurements.map(item => item.word.endTime - item.refEnd);
    return { matchedWords: measurements.length, unmatchedWords: unmatched, stats: errorStats(deltas), head: errorStats(head), inner: errorStats(inner), endStats: errorStats(endDeltas) };
};

const runSong = (song, texts) => page.evaluate(async ({ title, artist, texts, chunkSeconds, cacheBust }) => {
    const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase();
    const db = await import('/src/services/db.ts');
    const { buildUnifiedLocalSong } = await import('/src/services/playbackAdapters.ts');
    const { runLineAlignment } = await import('/src/services/lyrics/textTimingRun.ts');
    const { asrWindowsFor, asrLineRequests, ASR_WINDOW_PAD } = await import(`/src/services/lyrics/asrLineWindows.ts?t=${cacheBust}`);
    const { alignLanguageFor, MIN_SONG_COVERAGE, wordsFromAlignedLine } = await import('/src/utils/lyrics/wordTiming.ts');
    const { WORD_GAP_SECONDS, LINE_GAP_SECONDS } = await import('/src/services/lyrics/wordTimingRun.ts');

    const library = await db.getLocalSongs();
    const wanted = normalize(title);
    const candidates = library.filter(candidate => {
        const have = normalize(candidate.title);
        return have === wanted || have.includes(wanted) || wanted.includes(have);
    });
    const song = candidates.find(candidate => normalize(candidate.artist ?? candidate.artists?.[0]?.name ?? '').includes(normalize(artist))) ?? candidates[0];
    if (!song) return { ok: false, failure: 'song-not-found' };
    const playbackSong = buildUnifiedLocalSong({ localSong: song, matchedSong: null, coverUrl: null, preferOnlineMetadata: false });
    const durationMs = playbackSong.durationMs || song.duration || 0;
    const durationSec = durationMs / 1000;
    const language = alignLanguageFor(texts.map(text => ({ fullText: text })), `${song.title ?? ''} ${(song.artists ?? []).map(item => item?.name ?? '').join(' ')}`);

    // Mirrors textTimingRun.estimateLineWindows: the caller's fallback if ASR cannot anchor.
    const CJK_TOKEN = /[\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/u;
    const CJK_PUNCTUATION = /[，。！？、：；"'）]/u;
    const lineWeight = text => {
        let weight = 0;
        for (const token of text.split(/\s+/u)) {
            if (!token) continue;
            if (CJK_TOKEN.test(token)) {
                for (const char of Array.from(token)) if (!CJK_PUNCTUATION.test(char)) weight += 1;
            } else {
                weight += 1 + token.length * 0.15;
            }
        }
        return Math.max(weight, 0.5);
    };
    const weights = texts.map(lineWeight);
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    const estimated = [];
    let cursorEstimate = 0;
    texts.forEach((text, index) => {
        const end = index === texts.length - 1 ? (durationSec > 0 ? durationSec : texts.length) : cursorEstimate + (durationSec * weights[index]) / totalWeight;
        const window = { text, start: cursorEstimate, end: Math.max(end, cursorEstimate) };
        cursorEstimate = window.end;
        estimated.push(window);
    });

    const startedAt = performance.now();
    const aligned = await runLineAlignment(playbackSong, estimated, language, {
        onProgress: () => {},
        deriveWindows: samples => asrWindowsFor(texts, samples, durationSec, { chunkSeconds }).then(windows => windows ? asrLineRequests(windows) : null),
    });
    const elapsedMs = Math.round(performance.now() - startedAt);
    if (!aligned.ok) return { ok: false, failure: aligned.failure, detail: aligned.detail ?? null, elapsedMs, language };

    const requests = aligned.requests;
    const answers = aligned.answers;
    const linedWords = answers.map((answer, index) => wordsFromAlignedLine(texts[index], answer) ?? []);
    const spans = linedWords.map((words, index) => {
        if (answers[index]?.reason || words.length === 0) return null;
        const first = words[0];
        const last = words[words.length - 1];
        return last.endTime > first.startTime ? { start: first.startTime, end: last.endTime } : null;
    });
    let previousEnd = 0;
    const clamped = spans.map(span => {
        if (!span) return null;
        const start = Math.max(span.start, previousEnd);
        if (!(span.end > start)) return null;
        previousEnd = span.end;
        return { start, end: span.end };
    });
    const placed = clamped.filter(Boolean).length;
    const coverage = placed / texts.length;
    const measure = (lineIndex, answer) => {
        if (!answer || answer.reason) return null;
        const words = linedWords[lineIndex];
        if (!words.length) return null;
        return { start: words[0].startTime, end: words[words.length - 1].endTime };
    };
    let lineTiming;
    let lineTimingMode;
    if (coverage < MIN_SONG_COVERAGE && aligned.windowsFrom === 'asr') {
        lineTimingMode = 'asr-request-fallback';
        let previous = 0;
        lineTiming = requests.map(request => {
            const start = Math.max(previous, Math.max(0, request.start - ASR_WINDOW_PAD));
            const end = Math.max(start, Math.max(0, request.end - ASR_WINDOW_PAD));
            previous = end;
            return { start, end };
        });
    } else {
        lineTimingMode = aligned.windowsFrom === 'asr' ? 'aligned-words' : 'caller-fallback';
        const result = clamped.map(span => span ?? { start: 0, end: 0 });
        let index = 0;
        while (index < clamped.length) {
            if (clamped[index]) { index += 1; continue; }
            let endIndex = index;
            while (endIndex < clamped.length && !clamped[endIndex]) endIndex += 1;
            const runStart = index > 0 ? result[index - 1].end : 0;
            const runEnd = endIndex < clamped.length ? Math.max(clamped[endIndex]?.start ?? runStart, runStart) : Math.max(durationSec, runStart);
            const runWeights = texts.slice(index, endIndex).map(lineWeight);
            const total = runWeights.reduce((sum, weight) => sum + weight, 0);
            const span = Math.max(runEnd - runStart, 0);
            let cursor = runStart;
            runWeights.forEach((weight, offset) => {
                const isLast = offset === runWeights.length - 1;
                const end = isLast ? runEnd : cursor + (span * weight) / total;
                result[index + offset] = { start: cursor, end: Math.max(end, cursor) };
                cursor = result[index + offset].end;
            });
            index = endIndex;
        }
        lineTiming = result;
    }

    // Untimed-text product path: line bounds come from the aligned words, then the global
    // word-gap repair lays every line's words out on one timeline.
    const wordLines = [];
    let lineCursor = 0;
    for (let index = 0; index < texts.length; index += 1) {
        const words = linedWords[index];
        const own = measure(index, answers[index]);
        if (!own || words.length === 0) { wordLines.push({ text: texts[index], start: lineTiming[index].start, end: lineTiming[index].end, words: [] }); continue; }
        const nextStart = (() => {
            for (let next = index + 1; next < texts.length; next += 1) {
                const span = measure(next, answers[next]);
                if (span) return span.start;
            }
            return Number.POSITIVE_INFINITY;
        })();
        const lineStart = own.start;
        const lineEnd = own.end;
        const low = Math.max(lineStart, lineCursor > 0 ? lineCursor + LINE_GAP_SECONDS : 0);
        const needed = Math.max(0, words.length - 1) * WORD_GAP_SECONDS;
        const high = Math.max(low + needed, Math.min(lineEnd, nextStart - LINE_GAP_SECONDS));
        const span = Math.max(0, high - low);
        const step = Math.min(WORD_GAP_SECONDS, span / Math.max(1, words.length - 1));
        const firstPosition = words[0].startTime;
        const measured = words[words.length - 1].startTime - firstPosition;
        const totalWordWeight = words.reduce((sum, word) => sum + Math.max(1, word.text.replace(/\s+/gu, '').length), 0);
        let walked = 0;
        const starts = words.map((word, wordIndex) => {
            const weight = Math.max(1, word.text.replace(/\s+/gu, '').length);
            const ratio = measured > 0.001 ? (word.startTime - firstPosition) / measured : totalWordWeight > 0 ? walked / totalWordWeight : wordIndex / Math.max(1, words.length - 1);
            walked += weight;
            return low + Math.min(1, Math.max(0, ratio)) * span;
        });
        for (let wordIndex = 1; wordIndex < starts.length; wordIndex += 1) starts[wordIndex] = Math.max(starts[wordIndex], starts[wordIndex - 1] + step);
        const overflow = starts[starts.length - 1] - high;
        if (overflow > 0) {
            for (let wordIndex = 0; wordIndex < starts.length; wordIndex += 1) starts[wordIndex] -= (overflow * wordIndex) / (starts.length - 1);
            for (let wordIndex = 1; wordIndex < starts.length; wordIndex += 1) starts[wordIndex] = Math.max(starts[wordIndex], starts[wordIndex - 1] + step);
        }
        const lastDuration = Math.max(WORD_GAP_SECONDS, lineEnd - starts[starts.length - 1]);
        const repaired = words.map((word, wordIndex) => ({
            text: word.text,
            startTime: Math.round(starts[wordIndex] * 1000) / 1000,
            endTime: Math.round((wordIndex + 1 < starts.length ? starts[wordIndex + 1] : starts[starts.length - 1] + lastDuration) * 1000) / 1000,
        }));
        const repairedEnd = repaired[repaired.length - 1].endTime;
        lineCursor = repairedEnd;
        wordLines.push({ text: texts[index], start: lineStart, end: Math.max(lineEnd, repairedEnd), words: repaired });
    }

    return {
        ok: true,
        songId: song.id,
        matchedTitle: song.title,
        elapsedMs,
        language,
        windowsFrom: aligned.windowsFrom,
        lineTimingMode,
        coverage,
        placedLines: placed,
        totalLines: texts.length,
        lineTiming,
        wordLines,
        requestWindows: requests.map(request => ({ text: request.text, start: request.start, end: request.end })),
    };
}, { title: song.title, artist: song.artist, texts: song.reference.lines.map(line => line.text), chunkSeconds, cacheBust: Date.now() });

const report = { generatedAt: new Date().toISOString(), cdp, chunkSeconds, songs: [] };
for (const song of references) {
    console.log(`[sidecar] ${song.title}: running ASR chain ...`);
    const result = await runSong(song, song.reference.lines.map(line => line.text));
    if (!result.ok) {
        console.log(`[sidecar]   FAILED ${result.failure} ${result.detail ?? ''}`);
        report.songs.push({ key: song.key, title: song.title, failure: result.failure });
        continue;
    }
    const refLines = song.reference.lines;
    const lines = lineStats(refLines, result.lineTiming);
    const words = wordStatsByIndex(refLines, result.wordLines);
    const totalRefWords = refLines.reduce((sum, line) => sum + line.tokens.length, 0);
    const totalCandidateWords = result.wordLines.reduce((sum, line) => sum + line.words.length, 0);
    const record = {
        key: song.key,
        title: song.title,
        artist: song.artist,
        songId: result.songId,
        elapsedMs: result.elapsedMs,
        language: result.language,
        windowsFrom: result.windowsFrom,
        lineTimingMode: result.lineTimingMode,
        lineCoverage: round(result.coverage),
        placedLines: result.placedLines,
        totalLines: result.totalLines,
        line: { start: lines.start, end: lines.end, startSignedMedian: round(lines.startSignedMedian), endSignedMedian: round(lines.endSignedMedian) },
        word: {
            matchedWords: words.matchedWords,
            unmatchedWords: words.unmatchedWords,
            totalCandidateWords,
            totalReferenceTokens: totalRefWords,
            wordCoverage: round(words.matchedWords / Math.max(1, totalCandidateWords)),
            start: words.stats,
            head: words.head,
            inner: words.inner,
            end: words.endStats,
        },
        reference: { lines: refLines.length, tokens: totalRefWords },
    };
    report.songs.push(record);
    writeFileSync(join(outDir, `${song.key}.json`), `${JSON.stringify({ reference: song.reference, candidate: result }, null, 1)}\n`, 'utf8');
    console.log(`[sidecar]   line: start MAE ${sec(lines.start.maeSec)} p90 ${sec(lines.start.p90AbsSec)} within500ms ${percent(lines.start.within500ms)} | end MAE ${sec(lines.end.maeSec)} p90 ${sec(lines.end.p90AbsSec)} within500ms ${percent(lines.end.within500ms)} | coverage ${percent(result.coverage)} mode=${result.lineTimingMode} (${result.elapsedMs}ms)`);
    console.log(`[sidecar]   word: MAE ${sec(words.stats.maeSec)} | head ${sec(words.head.maeSec)} / inner ${sec(words.inner.maeSec)} | within100ms ${percent(words.stats.within100ms)} | endMAE ${sec(words.endStats.maeSec)} | matched ${words.matchedWords}/${totalCandidateWords} (unmatched ${words.unmatchedWords})`);
}

writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 1)}\n`, 'utf8');
console.log(`[sidecar] wrote ${join(outDir, 'report.json')}`);
// Never call browser.close(): with connectOverCDP it would close the app itself.
process.exit(0);
