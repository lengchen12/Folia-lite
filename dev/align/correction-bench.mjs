#!/usr/bin/env node
/**
 * Real-audio benchmark for the existing-line-timestamps correction path.
 *
 * The reference sidecars supply the lyric text and the ground-truth timestamps. The product
 * gets only the text plus perturbed line start/end times (or the exact reference times in the
 * `clean` scenario), runs the production generateWordTimingLyrics pipeline (no ASR path), and
 * we compare the resulting line boundaries and word starts with the sidecar.
 *
 * Usage: node dev/align/correction-bench.mjs [--songs all|key,key] [--scenarios clean,noisy]
 *        [--out dir] [--cdp url]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import {
    SIDECAR_SONGS,
    errorStats,
    normalizeText,
    parseArgs,
} from './wordref-common.mjs';

const VALID_KEYS = [
    'my-heart',
    'qinggewang',
    'kuailechongbai',
    'shanqiu',
    'ruyuan',
    'fukua',
    'putaochengshushi',
    'zhuiguangzhe',
    'ribuluo',
];

const options = parseArgs(process.argv.slice(2));
if (options.help) {
    console.log([
        'Usage: node dev/align/correction-bench.mjs [options]',
        '  --songs <list>      all (default) or comma-separated keys',
        '  --scenarios <list>  noisy,clean (default: noisy)',
        '  --out <dir>         artifact directory (default data/artifacts/correction-bench)',
        '  --cdp <url>         CDP endpoint (default http://127.0.0.1:9222)',
        '  --reference <dir>   cleaned sidecar references (default data/artifacts/sidecar-bench/reference)',
    ].join('\n'));
    process.exit(0);
}

const outDir = resolve(options.out ?? 'data/artifacts/correction-bench');
const referenceDir = resolve(options.reference ?? 'data/artifacts/sidecar-bench/reference');
const cdp = options.cdp ?? 'http://127.0.0.1:9222';
const scenarios = String(options.scenarios ?? 'noisy')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);
const wanted = options.songs && options.songs !== 'all'
    ? String(options.songs).split(',').map(value => value.trim().toLowerCase()).filter(Boolean)
    : null;
const songs = SIDECAR_SONGS
    .filter(song => VALID_KEYS.includes(song.key))
    .filter(song => !wanted || wanted.includes(song.key));
if (songs.length === 0) throw new Error('no songs selected');
mkdirSync(outDir, { recursive: true });

const references = songs.map(song => {
    const path = join(referenceDir, `${song.key}.json`);
    if (!existsSync(path)) throw new Error(`missing reference: ${path}`);
    const ref = JSON.parse(readFileSync(path, 'utf8'));
    if (!ref.lines?.length) throw new Error(`reference has no lines: ${song.key}`);
    return { ...song, reference: ref };
});

const round = (value, digits = 3) => typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : value;
const sec = value => typeof value === 'number' ? `${value.toFixed(3)}s` : '-';
const percent = value => typeof value === 'number' ? `${(value * 100).toFixed(1)}%` : '-';

// Small deterministic PRNG (mulberry32) so the noisy scenario is reproducible.
const seeded = seed => {
    let state = seed >>> 0;
    return () => {
        state += 0x6d2b79f5;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

const buildInput = (ref, scenario) => {
    const lines = ref.lines.map(line => ({
        fullText: line.text,
        startTime: line.start,
        endTime: line.end,
        words: [],
    }));
    if (scenario === 'clean') return { lines, shifted: [] };
    if (scenario !== 'noisy' && scenario !== 'lrc') throw new Error(`unknown scenario: ${scenario}`);
    if (scenario === 'lrc') {
        const random = seeded(20261231);
        for (let index = 0; index < lines.length; index += 1) {
            const refLine = ref.lines[index];
            const next = ref.lines[index + 1];
            const start = Math.max(0, refLine.start + (random() * 2 - 1) * 0.6);
            const end = next ? Math.max(start + 0.1, next.start - 0.05) : refLine.end + 2;
            lines[index].startTime = round(start);
            lines[index].endTime = round(end);
        }
        return { lines, shifted: lines };
    }
    const random = seeded(20261229);
    for (let index = 0; index < lines.length; index += 1) {
        const refLine = ref.lines[index];
        const next = ref.lines[index + 1];
        const startJitter = (random() * 2 - 1) * 0.25;
        const start = Math.max(0, refLine.start + startJitter);
        let end = refLine.end + (random() * 1.6 - 0.2);
        if (next) end = Math.min(end, Math.max(start + 0.1, next.start - 0.05));
        end = Math.max(end, start + 0.1);
        lines[index].startTime = round(start);
        lines[index].endTime = round(end);
    }
    return { lines, shifted: lines };
};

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
    return {
        start: errorStats(starts),
        end: errorStats(ends),
        startSignedMedian: errorStats(startSigned).signedMedianSec,
        endSignedMedian: errorStats(endSigned).signedMedianSec,
    };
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
        const length = refChars.length;
        const width = wordChars.length;
        if (length > 0 && width > 0) {
            const dp = Array.from({ length: length + 1 }, () => new Uint16Array(width + 1));
            for (let i = length - 1; i >= 0; i -= 1) {
                for (let j = width - 1; j >= 0; j -= 1) {
                    dp[i][j] = refChars[i] === wordChars[j]
                        ? dp[i + 1][j + 1] + 1
                        : Math.max(dp[i + 1][j], dp[i][j + 1]);
                }
            }
            let i = 0;
            let j = 0;
            while (i < length && j < width) {
                if (refChars[i] === wordChars[j]) {
                    if (!firstTokenOfWord.has(wordOwner[j])) firstTokenOfWord.set(wordOwner[j], refOwner[i]);
                    i += 1;
                    j += 1;
                } else if (dp[i + 1][j] >= dp[i][j + 1]) {
                    i += 1;
                } else {
                    j += 1;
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
    return {
        matchedWords: measurements.length,
        unmatchedWords: unmatched,
        stats: errorStats(deltas),
        head: errorStats(head),
        inner: errorStats(inner),
        endStats: errorStats(endDeltas),
    };
};

const browser = await chromium.connectOverCDP(cdp);
const page = browser.contexts()[0].pages().find(candidate => candidate.url().includes('localhost:3000'));
if (!page) throw new Error('no localhost:3000 page on the CDP endpoint');
// Reload so the production modules picked up by dynamic import are not stale between runs.
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);

const libraryDump = JSON.parse(readFileSync('data/artifacts/wordref/library.json', 'utf8'));
const resolveSongId = async (key, reference) => {
    const matches = await page.evaluate(async ({ title, artist }) => {
        const db = await import('/src/services/db.ts');
        const songs = await db.getLocalSongs();
        const norm = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
        const wantedTitle = norm(title);
        const wantedArtist = norm(artist);
        return songs
            .filter(song => norm(song.title) === wantedTitle)
            .filter(song => !wantedArtist || norm(`${song.filePath ?? ''} ${song.artist ?? ''} ${song.artists ?? ''}`).includes(wantedArtist))
            .map(song => song.id);
    }, { title: reference.title, artist: reference.artist });
    if (matches.length > 0) return matches[0];
    return libraryDump.songs?.find(item => item.key === key)?.songId;
};

const runSong = (songId, inputLines) => page.evaluate(async ({ songId, inputLines }) => {
    const db = await import('/src/services/db.ts');
    const { buildUnifiedLocalSong } = await import('/src/services/playbackAdapters.ts');
    const { generateWordTimingLyrics } = await import('/src/services/lyrics/wordTimingRun.ts');
    const { parseFoliaLyricDocument } = await import('/src/utils/lyrics/foliaLyricDocument.ts');
    const { redistributeWordsByLength } = await import('/src/utils/lyrics/wordTiming.ts');

    const library = await db.getLocalSongs();
    const localSong = library.find(candidate => candidate.id === songId);
    if (!localSong) return { ok: false, failure: 'song-not-found', songId };
    const song = buildUnifiedLocalSong({ localSong, matchedSong: null, coverUrl: null, preferOnlineMetadata: false });
    const lines = inputLines.map((line, index) => ({
        fullText: line.fullText,
        startTime: line.startTime,
        endTime: line.endTime,
        words: [],
    }));
    const startedAt = performance.now();
    const result = await generateWordTimingLyrics(song, {
        lyrics: { lines, isWordByWord: false },
        distribution: 'aligned',
        onProgress: () => {},
    });
    const elapsedMs = Math.round(performance.now() - startedAt);
    if (!result.ok) return { ok: false, failure: result.failure, detail: result.detail ?? null, elapsedMs };
    const parsed = parseFoliaLyricDocument(result.fia);
    if (!parsed) return { ok: false, failure: 'fia-parse-failed', elapsedMs };
    const toCandidate = line => ({
        start: line.startTime,
        end: line.endTime,
        words: line.words.map(word => ({
            text: word.text,
            startTime: word.startTime,
            endTime: word.endTime,
        })),
    });
    const alignedLines = parsed.lines.map(toCandidate);
    const proportionalLines = parsed.lines.map(line => {
        const redistributed = line.words.length > 1 ? redistributeWordsByLength(line) : line;
        return {
            start: redistributed.startTime,
            end: redistributed.endTime,
            words: redistributed.words.map(word => ({
                text: word.text,
                startTime: word.startTime,
                endTime: word.endTime,
            })),
        };
    });
    return {
        ok: true,
        elapsedMs,
        language: result.language,
        alignedLines: result.alignedLines,
        totalLines: result.totalLines,
        lineDrift: result.lineDrift,
        lineStartDrift: result.lineStartDrift,
        trimmed: result.trimmed,
        sheetOffset: result.sheetOffset,
        aligned: alignedLines,
        proportional: proportionalLines,
        derived: {
            line: result.alignedLines,
            startDrift: result.lineStartDrift,
            trimmed: result.trimmed,
        },
    };
}, { songId, inputLines });

const report = { generatedAt: new Date().toISOString(), cdp, scenarios, songs: [] };
for (const song of references) {
    const ref = song.reference;
    song.songId = song.songId ?? await resolveSongId(song.key, ref);
    if (!song.songId) {
        console.log(`[correction] ${song.title}: songId not found`);
        report.songs.push({ key: song.key, title: song.title, failure: 'song-id-not-found' });
        continue;
    }
    const songRecord = { key: song.key, title: song.title, artist: song.artist, songId: song.songId, scenarios: {} };
    for (const scenario of scenarios) {
        const input = buildInput(ref, scenario);
        const baseline = lineStats(ref.lines, input.lines.map(line => ({ start: line.startTime, end: line.endTime })));
        console.log(`[correction] ${song.title} / ${scenario}: running ...`);
        const result = await runSong(song.songId, input.lines);
        if (!result.ok) {
            console.log(`[correction]   FAILED ${result.failure} ${result.detail ?? ''} (${result.elapsedMs ?? 0}ms)`);
            songRecord.scenarios[scenario] = { ok: false, failure: result.failure, detail: result.detail ?? null, elapsedMs: result.elapsedMs ?? null, baseline };
            continue;
        }
        const aligned = result.aligned;
        const proportional = result.proportional;
        const alignedLine = lineStats(ref.lines, aligned);
        const alignedWords = wordStatsByIndex(ref.lines, aligned);
        const proportionalWords = wordStatsByIndex(ref.lines, proportional);
        const totalRefWords = ref.lines.reduce((sum, line) => sum + line.tokens.length, 0);
        const candidateWords = proportional.reduce((sum, line) => sum + line.words.length, 0);
        const record = {
            ok: true,
            elapsedMs: result.elapsedMs,
            language: result.language,
            alignedLines: result.alignedLines,
            totalLines: result.totalLines,
            lineDrift: result.lineDrift,
            lineStartDrift: result.lineStartDrift,
            trimmed: result.trimmed,
            sheetOffset: result.sheetOffset,
            baseline,
            line: {
                start: alignedLine.start,
                end: alignedLine.end,
                startSignedMedian: round(alignedLine.startSignedMedian),
                endSignedMedian: round(alignedLine.endSignedMedian),
            },
            word: {
                aligned: {
                    matchedWords: alignedWords.matchedWords,
                    unmatchedWords: alignedWords.unmatchedWords,
                    totalCandidateWords: candidateWords,
                    totalReferenceTokens: totalRefWords,
                    start: alignedWords.stats,
                    head: alignedWords.head,
                    inner: alignedWords.inner,
                    end: alignedWords.endStats,
                },
                proportional: {
                    matchedWords: proportionalWords.matchedWords,
                    unmatchedWords: proportionalWords.unmatchedWords,
                    totalCandidateWords: candidateWords,
                    totalReferenceTokens: totalRefWords,
                    start: proportionalWords.stats,
                    head: proportionalWords.head,
                    inner: proportionalWords.inner,
                    end: proportionalWords.endStats,
                },
            },
        };
        songRecord.scenarios[scenario] = record;
        writeFileSync(join(outDir, `${song.key}.${scenario}.json`), `${JSON.stringify({ reference: ref, input: input.lines, candidate: aligned }, null, 1)}\n`, 'utf8');
        console.log(`[correction]   ${scenario} (${(result.elapsedMs / 1000).toFixed(1)}s): input start MAE ${sec(baseline.start.maeSec)} end MAE ${sec(baseline.end.maeSec)}`);
        console.log(`[correction]   line: start MAE ${sec(alignedLine.start.maeSec)} p90 ${sec(alignedLine.start.p90AbsSec)} within500 ${percent(alignedLine.start.within500ms)} | end MAE ${sec(alignedLine.end.maeSec)} p90 ${sec(alignedLine.end.p90AbsSec)} within500 ${percent(alignedLine.end.within500ms)}`);
        console.log(`[correction]   word aligned: MAE ${sec(alignedWords.stats.maeSec)} head ${sec(alignedWords.head.maeSec)} / inner ${sec(alignedWords.inner.maeSec)} within100 ${percent(alignedWords.stats.within100ms)} endMAE ${sec(alignedWords.endStats.maeSec)} matched ${alignedWords.matchedWords}/${candidateWords}`);
        console.log(`[correction]   word proportional: MAE ${sec(proportionalWords.stats.maeSec)} head ${sec(proportionalWords.head.maeSec)} / inner ${sec(proportionalWords.inner.maeSec)} within100 ${percent(proportionalWords.stats.within100ms)} endMAE ${sec(proportionalWords.endStats.maeSec)} matched ${proportionalWords.matchedWords}/${candidateWords}`);
    }
    report.songs.push(songRecord);
}

// Aggregate per scenario across songs, combining per-song absolute error statistics by rebuilding
// weighted means from the stored measurements is not possible here; use the per-song counts and
// mean MAE weighted by sample count as a close aggregate, and report per-song values in full.
for (const scenario of scenarios) {
    const records = report.songs.map(song => song.scenarios?.[scenario]).filter(record => record?.ok);
    const aggregate = {
        songs: records.length,
        baselineStartMae: round(records.reduce((sum, record) => sum + record.baseline.start.maeSec * record.baseline.start.n, 0) / Math.max(1, records.reduce((sum, record) => sum + record.baseline.start.n, 0))),
        inputEndMae: round(records.reduce((sum, record) => sum + record.baseline.end.maeSec * record.baseline.end.n, 0) / Math.max(1, records.reduce((sum, record) => sum + record.baseline.end.n, 0))),
        lineStartMae: round(records.reduce((sum, record) => sum + record.line.start.maeSec * record.line.start.n, 0) / Math.max(1, records.reduce((sum, record) => sum + record.line.start.n, 0))),
        lineEndMae: round(records.reduce((sum, record) => sum + record.line.end.maeSec * record.line.end.n, 0) / Math.max(1, records.reduce((sum, record) => sum + record.line.end.n, 0))),
        wordAlignedMae: round(records.reduce((sum, record) => sum + record.word.aligned.start.maeSec * record.word.aligned.start.n, 0) / Math.max(1, records.reduce((sum, record) => sum + record.word.aligned.start.n, 0))),
        wordProportionalMae: round(records.reduce((sum, record) => sum + record.word.proportional.start.maeSec * record.word.proportional.start.n, 0) / Math.max(1, records.reduce((sum, record) => sum + record.word.proportional.start.n, 0))),
    };
    report[scenario] = aggregate;
    console.log(`[correction] aggregate ${scenario}: line start MAE ${sec(aggregate.lineStartMae)} | end MAE ${sec(aggregate.lineEndMae)} | word aligned ${sec(aggregate.wordAlignedMae)} | word proportional ${sec(aggregate.wordProportionalMae)}`);
}

writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 1)}\n`, 'utf8');
console.log(`[correction] wrote ${join(outDir, 'report.json')}`);
// Never call browser.close(): with connectOverCDP it would close the app itself.
process.exit(0);
