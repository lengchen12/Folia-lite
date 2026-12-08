// dev/align/p0-cdp.mjs
// P0: the four-arm experiment for lyric timing, run against the real dev app.
//
// The question this answers is not "does the aligner work" (it does) but "which of the three
// available clocks improves the line and word times we already get, and by how much".
//
//   A  shipping: dictation windows, MFA inside them (what the app does today)
//   B  +wider windows: same run, but each window's right edge is pushed towards the next line's
//      first word. The hypothesis: lines whose last syllable is sung late lose their tail because
//      the window closes at the last matched transcript character plus padding.
//   C  B + onset snapping: each word start is moved to the nearest strong onset of the separated
//      vocal stem when one is closer than 120 ms. This is the only arm allowed to change times.
//   D  C + beat filter: the same snap, but only where the onset also sits within 60 ms of a beat
//      subdivision. It tests whether the beat tells us anything the onset does not.
//
// The reference is embedded timed lyrics (made by a person), never our own output - see the note in
// accuracy-cdp.mjs. Line starts are compared directly; word timing has no person-made reference on
// this machine, so word-level numbers are descriptive (cramping, spread, jitter), not accuracy.
//
//   npm run dev
//   ELECTRON_DEV=true electron . --remote-debugging-port=9222
//   node dev/align/p0-cdp.mjs --list
//   node dev/align/p0-cdp.mjs --songs 24 --include-flagged --out data/artifacts/align-p0
//   node dev/align/p0-cdp.mjs --apply --out data/artifacts/align-p0     (write the best arm)
//   node dev/align/p0-cdp.mjs --restore --out data/artifacts/align-p0   (put the library back)
//
// One JSON object on stdout; artifacts under --out.

import { chromium } from 'playwright';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv;
const argOf = (name, fallback) => {
    const at = argv.indexOf(`--${name}`);
    return at >= 0 && argv[at + 1] && !argv[at + 1].startsWith('--') ? argv[at + 1] : fallback;
};
const flag = name => argv.includes(`--${name}`);
const cdp = argOf('cdp', 'http://127.0.0.1:9222');
const songLimit = Number.parseInt(argOf('songs', '24'), 10);
const outDir = argOf('out', 'data/artifacts/align-p0');
const language = argOf('lang', 'zh');
const windowPad = Number.parseFloat(argOf('extra-window', '0.9'));
const snapRadius = Number.parseFloat(argOf('snap', '0.12'));
// 0 means "the worker's default 25 s draft window". A smaller number gives the anchoring pass a
// finer clock at the cost of transcription accuracy.
const chunkSeconds = Number.parseFloat(argOf('chunk', '0')) || 0;
const listOnly = flag('list');
const titleFilter = argOf('title', '');
const applyBest = flag('apply');
const restore = flag('restore');

const browser = await chromium.connectOverCDP(cdp).catch(error => {
    console.error(`[p0] cannot talk to ${cdp}: ${error.message}`);
    console.error('[p0] start the dev app with --remote-debugging-port=9222 first');
    process.exit(1);
});
const pages = browser.contexts().flatMap(context => context.pages());
const page = pages.find(candidate => candidate.url().includes('localhost:3000')) ?? pages[0];
if (!page) {
    console.error('[p0] no page: is the dev app showing the library?');
    process.exit(1);
}

// Vite keeps an ES module graph alive for the page's lifetime, so a file edited between runs would
// still be served from the old graph. Reload first; it costs a few seconds and keeps the numbers honest.
if (argOf('reload', '1') !== '0') {
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(6000);
}
page.on('console', message => { const t = message.text(); if (t.includes('[windows-debug]') || t.includes('[LyricsWindows]')) console.log('[page]', t); });
// ---- apply / restore: put the best arm into the library for a listening test ----
if (applyBest || restore) {
    const timingPath = join(outDir, 'word-timings.json');
    const backupPath = join(outDir, 'backup.json');
    if (!existsSync(timingPath)) {
        console.error('[p0] no word-timings.json in ' + outDir + ' - measure first');
        process.exit(1);
    }
    const timings = JSON.parse(readFileSync(timingPath, 'utf8'));
    // Restore walks the same list as apply, so a song that had no library lyrics before the
    // experiment gets its lyrics cleared instead of keeping the generated ones forever.
    const entries = timings;
    const saved = restore && existsSync(backupPath) ? JSON.parse(readFileSync(backupPath, 'utf8')) : [];
    const previous = new Map(saved.map(item => [item.songId, item]));
    const backupMap = [...previous.values()];
    const outcome = await page.evaluate(async ({ entries, mode, backupMap: savedItems }) => {
        const backupById = new Map(savedItems.map(item => [item.songId, item]));
        const { getLocalSongs, saveLocalSong } = await import('/src/services/db.ts');
        const byId = new Map((await getLocalSongs()).map(song => [song.id, song]));
        const applied = [];
        const missing = [];
        const previous = [];
        for (const entry of entries) {
            const song = byId.get(entry.songId);
            if (!song) { missing.push(entry.title); continue; }
            if (mode === 'restore') {
                const before = backupById.get(song.id) ?? null;
                await saveLocalSong({
                    ...song,
                    localLyricsContent: before?.content ?? undefined,
                    localLyricsOrigin: before?.origin ?? undefined,
                    localLyricsFormat: before?.format ?? undefined,
                    hasLocalLyrics: before?.hasLocalLyrics ?? undefined,
                });
                applied.push(entry.title);
                continue;
            }
            const lines = entry.lines ?? [];
            const words = entry.words ?? [];
            if (lines.length === 0 || words.length === 0) { missing.push(entry.title); continue; }
            previous.push({
                songId: song.id,
                title: entry.title,
                content: song.localLyricsContent ?? null,
                origin: song.localLyricsOrigin ?? null,
                format: song.localLyricsFormat ?? null,
                hasLocalLyrics: song.hasLocalLyrics ?? null,
            });
            const { buildFoliaLyricDocument, serializeFoliaLyricDocument } = await import('/src/utils/lyrics/foliaLyricDocument.ts');
            const { buildUnifiedLocalSong } = await import('/src/services/playbackAdapters.ts');
            const { saveGeneratedLyrics } = await import('/src/services/lyrics/generatedLyrics.ts');
            const lyrics = {
                isWordByWord: true,
                lines: lines.map((line, index) => ({
                    fullText: line.text,
                    startTime: line.start,
                    endTime: line.end,
                    words: (words[index] ?? []).map(word => ({ text: word.text, startTime: word.start, endTime: word.end })),
                })),
            };
            const document = buildFoliaLyricDocument(lyrics, {
                song: {
                    title: song.title,
                    artist: (song.importedMetadata?.artistNames ?? []).join(' / '),
                    album: song.importedMetadata?.albumName,
                    durationMs: song.duration,
                },
                source: 'local',
            });
            const songResult = buildUnifiedLocalSong({ localSong: song, matchedSong: null, coverUrl: null, preferOnlineMetadata: false });
            const ok = await saveGeneratedLyrics(songResult, serializeFoliaLyricDocument(document));
            if (ok) applied.push(entry.title); else missing.push(entry.title);
        }
        return { mode, applied, missing, total: entries.length, previous };
    }, { entries, mode: restore ? 'restore' : 'apply', backupMap });
    if (!restore && outcome.previous?.length) {
        writeFileSync(backupPath, JSON.stringify(outcome.previous, null, 0), 'utf8');
        console.log('[p0] backup of the previous lyrics: ' + backupPath);
    }
    console.log('[p0] ' + outcome.mode + ': ' + outcome.applied.length + ' / ' + outcome.total
        + (outcome.missing.length ? ', missing ' + outcome.missing.join(' | ') : ''));
    process.exit(0);
}

const result = await page.evaluate(async ({ listOnly, songLimit, language, windowPad, snapRadius, titleFilter, chunkSeconds }) => {
    const { getLocalSongs } = await import('/src/services/db.ts');
    const { resolveLocalSongLyrics } = await import('/src/utils/lyrics/localSongLyrics.ts');
    const { runLineAlignment } = await import('/src/services/lyrics/textTimingRun.ts');
    const { asrWindowsFor, asrLineRequests } = await import('/src/services/lyrics/asrLineWindows.ts');
    const { getPlaybackAnalysisTarget } = await import('/src/services/playbackRecovery/representationRegistry.ts');
    const { readStoredBeatGrid } = await import('/src/services/analysis/beatGrid.ts');

    const round = value => Number(value.toFixed(3));
    const round2 = value => Number(value.toFixed(2));
    const CJK = /[\u3400-\u9fff]/gu;
    // Credits are any line whose leading label is a job title: "作词：…", "和音 Bvox：G.E.M.",
    // "制作人 Producer：…". Kept general on purpose — the list of credits in real files is endless.
    const CREDIT_WORDS = /(作词|作曲|编曲|填词|原唱|演唱|翻唱|出品|制作|监制|混音|母带|和声|和音|Bvox|吉他|贝斯|贝司|鼓|钢琴|弦乐|大提琴|小提琴|录音|统筹|企划|营销|发行|OP|SP|ISRC|版权|授权|策划|设计|美术|封面|导演|剪辑|摄影|配唱|人声|音频|后期|词|曲)/iu;
    const CREDIT = text => {
        const prefix = /^([^:：]{0,26})[:：]/u.exec(text);
        return prefix !== null && CREDIT_WORDS.test(prefix[1]);
    };
    const NOTE = /^[【[][^】\]]*[】\]]$/u;
    const PLACEHOLDER = /^[\s.·•…—\-_~*＊、,，。!！?？]+$/u;
    // "男：" and "女：" are stage directions for the reader, not sung words. Leaving them in the
    // reference poisons the measurement: their window is empty, so the aligner steals time from the
    // neighbouring line and the error shows up as a few seconds on the song.
    const SPEAKER = /^(?:男|女|合|合唱|对唱|独唱|伴唱|主唱|和声|旁白|rap|RAP)\s*[:：]?\s*$/u;
    // Our own batch marker. It is a line we wrote into the library, not words anybody sang, so it has
    // no performance to measure against.
    const BATCH_MARKER = /^(?:机器批量生成|machine[\s-]*generated)$/iu;
    const singable = lines => lines.filter(line => {
        const text = line.fullText.trim();
        return Boolean(text) && !CREDIT(text) && !NOTE.test(text) && !PLACEHOLDER.test(text) && !SPEAKER.test(text) && !BATCH_MARKER.test(text);
    });
    // "珊瑚海 - 周杰伦 / 梁心颐" is a title card at the top of a tagged file, also not sung.
    const looksLikeHeader = (line, index, lines) => {
        if (index > 2 || !/\s[-–—]\s/u.test(line.fullText)) return false;
        const next = lines[index + 1];
        return !next || next.startTime - line.startTime > 4;
    };
    const lyricsOf = lines => {
        const cleaned = singable(lines);
        return cleaned.filter((line, index) => !looksLikeHeader(line, index, cleaned));
    };
    const timedLinesOf = lyrics => (lyrics?.lines ?? []).filter(
        line => Number.isFinite(line.startTime) && Number.isFinite(line.endTime) && line.endTime > line.startTime && line.fullText?.trim(),
    );

    // ---- onset detection: RMS + spectral-flux peaks on the separated vocal stem (16 kHz) ----
    const makeFft = size => {
        const re = new Float64Array(size);
        const im = new Float64Array(size);
        const cos = new Float64Array(size / 2);
        const sin = new Float64Array(size / 2);
        for (let index = 0; index < size / 2; index += 1) {
            cos[index] = Math.cos((-2 * Math.PI * index) / size);
            sin[index] = Math.sin((-2 * Math.PI * index) / size);
        }
        const run = (input, output) => {
            re.set(input);
            im.fill(0);
            for (let i = 1, j = 0; i < size; i += 1) {
                let bit = size >> 1;
                for (; j & bit; bit >>= 1) j ^= bit;
                j ^= bit;
                if (i < j) {
                    const tr = re[i]; re[i] = re[j]; re[j] = tr;
                    const ti = im[i]; im[i] = im[j]; im[j] = ti;
                }
            }
            for (let len = 2; len <= size; len <<= 1) {
                const half = len >> 1;
                const step = size / len;
                for (let start = 0; start < size; start += len) {
                    for (let k = 0; k < half; k += 1) {
                        const wr = cos[k * step];
                        const wi = sin[k * step];
                        const a = start + k;
                        const b = a + half;
                        const vr = re[b] * wr - im[b] * wi;
                        const vi = re[b] * wi + im[b] * wr;
                        re[b] = re[a] - vr;
                        im[b] = im[a] - vi;
                        re[a] += vr;
                        im[a] += vi;
                    }
                }
            }
            for (let bin = 0; bin < size / 2; bin += 1) output[bin] = Math.hypot(re[bin], im[bin]);
        };
        return run;
    };

    const detectOnsets = (samples, rate) => {
        const windowSize = 1024;
        const hop = 160; // 10 ms
        const frames = Math.max(0, Math.floor((samples.length - windowSize) / hop));
        if (frames < 8) return { onsets: [], flux: [], rms: [], hop, rate };
        const size = 1024;
        const runFft = makeFft(size);
        const hann = new Float32Array(size);
        for (let index = 0; index < size; index += 1) hann[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / size);
        const spectrum = new Float64Array(size / 2);
        let previous = null;
        const flux = new Float32Array(frames);
        const rms = new Float32Array(frames);
        const frameBuffer = new Float32Array(size);
        for (let frame = 0; frame < frames; frame += 1) {
            const offset = frame * hop;
            let energy = 0;
            for (let index = 0; index < size; index += 1) {
                const value = samples[offset + index] ?? 0;
                frameBuffer[index] = value * hann[index];
                energy += value * value;
            }
            rms[frame] = Math.sqrt(energy / size);
            runFft(frameBuffer, spectrum);
            let sum = 0;
            for (let bin = 1; bin < size / 2; bin += 1) {
                const current = Math.log1p(spectrum[bin]);
                if (previous) sum += Math.max(0, current - previous[bin]);
            }
            flux[frame] = sum / (size / 2);
            previous = previous ? previous : new Float64Array(size / 2);
            for (let bin = 0; bin < size / 2; bin += 1) previous[bin] = Math.log1p(spectrum[bin]);
        }
        // Normalise against a rolling 3 s window so a quiet verse and a loud chorus are comparable.
        const half = Math.round(1.5 / (hop / rate));
        const onsets = [];
        for (let frame = 2; frame < frames - 2; frame += 1) {
            if (!(flux[frame] > flux[frame - 1] && flux[frame] >= flux[frame + 1])) continue;
            let sum = 0;
            let sumSquares = 0;
            let count = 0;
            for (let probe = Math.max(0, frame - half); probe <= Math.min(frames - 1, frame + half); probe += 1) {
                const value = flux[probe];
                sum += value;
                sumSquares += value * value;
                count += 1;
            }
            const mean = sum / Math.max(1, count);
            const deviation = Math.sqrt(Math.max(0, sumSquares / Math.max(1, count) - mean * mean));
            if (deviation <= 0) continue;
            const salience = (flux[frame] - mean) / deviation;
            if (salience < 0.6) continue;
            onsets.push({ time: round2((frame * hop) / rate), salience: round(salience) });
        }
        return { onsets, flux: Array.from(flux).filter((value, index) => index % 10 === 0), rms: Array.from(rms).filter((value, index) => index % 10 === 0), hop, rate };
    };

    const wordsOf = (answers) => answers.map(answer => (answer?.words ?? []).filter(word => word && word.text?.trim()));

    // Snap word starts to nearby onsets. Monotonic inside a line: a snap may not cross the previous
    // word, and may not run past the word's own end. Only the start moves - the aligner's duration is
    // left alone, because the next onset is the honest end of this one.
    const snapWords = (words, onsets, radius, accept) => {
        let changed = 0;
        let considered = 0;
        const next = words.map(lineWords => {
            let previous = -Infinity;
            return lineWords.map(word => {
                considered += 1;
                let best = null;
                for (const onset of onsets) {
                    const delta = onset.time - word.start;
                    if (Math.abs(delta) > radius) continue;
                    if (Math.abs(delta) < 0.002) continue;
                    if (!accept(onset, word)) continue;
                    if (!best || onset.salience > best.salience) best = onset;
                }
                if (!best) {
                    previous = Math.max(previous, word.start);
                    return word;
                }
                const start = Math.max(previous + 0.001, Math.min(word.end - 0.02, best.time));
                if (Math.abs(start - word.start) < 0.005) {
                    previous = Math.max(previous, word.start);
                    return word;
                }
                changed += 1;
                previous = Math.max(previous, start);
                return { ...word, start };
            });
        });
        return { words: next, changed, considered };
    };

    const metricsOf = (reference, words) => {
        const errors = [];
        const rows = [];
        let wordsTotal = 0;
        let wordsCramped = 0;
        const intervals = [];
        for (let index = 0; index < reference.length; index += 1) {
            const expected = reference[index];
            const lineWords = words[index] ?? [];
            wordsTotal += lineWords.length;
            for (let wordIndex = 1; wordIndex < lineWords.length; wordIndex += 1) {
                const delta = lineWords[wordIndex].start - lineWords[wordIndex - 1].start;
                intervals.push(delta);
                if (delta < 0.045) wordsCramped += 1;
            }
            const first = lineWords[0];
            if (!first) {
                rows.push({ line: index + 1, text: expected.fullText.slice(0, 20), expected: round2(expected.startTime), produced: null, error: null });
                continue;
            }
            const error = first.start - expected.startTime;
            errors.push(error);
            rows.push({ line: index + 1, text: expected.fullText.slice(0, 20), expected: round2(expected.startTime), produced: round2(first.start), error: round2(error) });
        }
        const absolute = errors.map(Math.abs).sort((a, b) => a - b);
        const at = fraction => (absolute.length === 0 ? null : absolute[Math.min(absolute.length - 1, Math.floor(absolute.length * fraction))]);
        const sortedIntervals = intervals.slice().sort((a, b) => a - b);
        // A whole-timeline offset is a different disease from local jitter: a song whose lines are all
        // 2 s late is usable (one global shift fixes it), while a song whose words wander by 2 s is not.
        // So report the error with the song's own median shift subtracted, too.
        const sortedErrors = errors.slice().sort((a, b) => a - b);
        const medianSigned = sortedErrors.length ? sortedErrors[Math.floor(sortedErrors.length / 2)] : null;
        const shifted = medianSigned === null ? [] : errors.map(error => Math.abs(error - medianSigned)).sort((a, b) => a - b);
        const maeOf = values => (values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length) : null);
        return {
            placed: errors.length,
            lines: reference.length,
            maeSec: maeOf(absolute),
            medianSignedSec: medianSigned === null ? null : round(medianSigned),
            shiftRemovedMaeSec: maeOf(shifted),
            medianSec: at(0.5),
            p90Sec: at(0.9),
            within: {
                '0.1': errors.filter(error => Math.abs(error) <= 0.1).length,
                '0.3': errors.filter(error => Math.abs(error) <= 0.3).length,
                '0.5': errors.filter(error => Math.abs(error) <= 0.5).length,
                '1.0': errors.filter(error => Math.abs(error) <= 1).length,
            },
            signedMeanSec: errors.length ? round(errors.reduce((sum, value) => sum + value, 0) / errors.length) : null,
            words: wordsTotal,
            cramped: wordsCramped,
            medianWordGapSec: sortedIntervals.length ? round(sortedIntervals[Math.floor(sortedIntervals.length / 2)]) : null,
            rows,
        };
    };

    const songs = await getLocalSongs();
    const sources = { embeddedTimed: 0, embeddedAny: 0, localAsset: 0 };
    const candidates = [];
    for (const song of songs) {
        if (!song.hasEmbeddedLyrics && !song.localLyricsAssetId) continue;
        const embedded = await resolveLocalSongLyrics(song, 'embedded').catch(() => null);
        if (!embedded?.lyrics) continue;
        sources.embeddedAny += 1;
        const timed = timedLinesOf(embedded.lyrics);
        if (timed.length > 0) sources.embeddedTimed += 1;
        if (song.localLyricsAssetId) sources.localAsset += 1;
        const reference = lyricsOf(timed);
        if (reference.length < 12) continue;
        const text = reference.map(line => line.fullText).join('');
        const cjk = (text.match(CJK) ?? []).length;
        if (language === 'zh' && cjk < text.replace(/\s/gu, '').length * 0.4) continue;
        const gaps = reference.slice(1).map((line, index) => line.startTime - reference[index].startTime);
        const sortedGaps = gaps.slice().sort((a, b) => a - b);
        const medianGap = sortedGaps[Math.floor(sortedGaps.length / 2)] ?? 0;
        const ruler = medianGap > 0 && gaps.filter(gap => Math.abs(gap - medianGap) < 0.05).length > gaps.length * 0.7;
        const crowded = gaps.filter(gap => gap < 0.9).length > gaps.length * 0.3;
        candidates.push({
            songId: song.id,
            title: song.title || song.fileName || song.id,
            durationSec: Math.round((song.duration ?? 0) / 1000),
            referenceLines: reference.length,
            firstStartSec: round2(reference[0].startTime),
            medianGapSec: round2(medianGap),
            flagged: ruler ? 'ruler' : crowded ? 'crowded' : reference[0].startTime < 0.3 ? 'zero-start' : null,
        });
    }
    candidates.sort((a, b) => b.referenceLines - a.referenceLines);
    const filtered = titleFilter ? candidates.filter(candidate => candidate.title.includes(titleFilter)) : candidates;

    if (listOnly) return { mode: 'list', totalSongs: songs.length, sources, candidates };
    const usable = filtered.slice(0, songLimit);
    const measured = [];
    const artifacts = [];
    for (const candidate of usable) {
        const song = songs.find(entry => entry.id === candidate.songId);
        const embedded = await resolveLocalSongLyrics(song, 'embedded');
        const reference = lyricsOf(timedLinesOf(embedded?.lyrics));
        const texts = reference.map(line => line.fullText);
        const durationSec = (song.duration ?? 0) / 1000;
        const playbackSong = { ...song, isLocal: true, localRef: { songId: song.id }, durationMs: song.duration };
        const { key } = getPlaybackAnalysisTarget(playbackSong);
        const startedAt = performance.now();

        // A: the shipping path, with the vocal stem captured on the way through so the other arms do
        // not have to separate it again.
        let samples = null;
        const preliminary = reference.map((line, index) => ({
            text: line.fullText,
            start: Math.max(0, line.startTime - 0.5),
            end: Math.min(durationSec, Math.max(line.startTime + 0.5, (reference[index + 1]?.startTime ?? durationSec) - 0.15)),
        }));
        let capturedWindows = null;
        const armA = await runLineAlignment(playbackSong, preliminary, language, {
            deriveWindows: async stem => {
                samples = stem;
                const windows = await asrWindowsFor(texts, stem, durationSec, chunkSeconds ? { chunkSeconds } : {});
                capturedWindows = windows;
                return windows ? asrLineRequests(windows) : null;
            },
        });
        if (!armA.ok) {
            measured.push({ songId: candidate.songId, title: candidate.title, failure: armA.failure });
            continue;
        }
        const wordsA = wordsOf(armA.answers);

        // B: same windows, right edge pushed towards the next line. Capped so a line cannot swallow
        // the next one's first word.
        const widened = armA.requests.map((request, index) => {
            const nextStart = armA.requests[index + 1]?.start;
            const ceiling = nextStart ? Math.max(request.start + 0.4, nextStart - 0.05) : durationSec;
            return { ...request, end: Math.min(ceiling, request.end + windowPad) };
        });
        const armB = await runLineAlignment(playbackSong, widened, language);
        if (!armB.ok) {
            measured.push({ songId: candidate.songId, title: candidate.title, failure: `windows:${armB.failure}` });
            continue;
        }
        const wordsB = wordsOf(armB.answers);

        // C/D: onsets from the stem A captured. Without a stem there is nothing to snap to.
        let snapC = null;
        let snapD = null;
        let beatInfo = null;
        if (samples) {
            const detected = detectOnsets(samples, 16000);
            const beat = await readStoredBeatGrid(key).catch(() => null);
            const subdivisions = [];
            if (beat) {
                const beats = beat.beats ?? [];
                for (let index = 0; index < beats.length; index += 1) {
                    const current = beats[index];
                    const next = beats[index + 1];
                    subdivisions.push(current);
                    if (next && next > current) {
                        subdivisions.push(current + (next - current) / 2);
                        subdivisions.push(current + (next - current) / 4);
                        subdivisions.push(current + ((next - current) * 3) / 4);
                    }
                }
                subdivisions.sort((a, b) => a - b);
                const nearest = time => {
                    if (subdivisions.length === 0) return null;
                    let low = 0;
                    let high = subdivisions.length - 1;
                    while (low < high) {
                        const middle = (low + high) >> 1;
                        if (subdivisions[middle] < time) low = middle + 1;
                        else high = middle;
                    }
                    const candidates = [subdivisions[low - 1], subdivisions[low]].filter(value => value !== undefined);
                    let best = null;
                    for (const value of candidates) {
                        const delta = Math.abs(value - time);
                        if (best === null || delta < best) best = delta;
                    }
                    return best;
                };
                const onGrid = wordsB.flat().map(word => nearest(word.start)).filter(value => value !== null);
                const sorted = onGrid.slice().sort((a, b) => a - b);
                beatInfo = {
                    beats: beats.length,
                    onGridMedianSec: sorted.length ? round(sorted[Math.floor(sorted.length / 2)]) : null,
                    onGridWithin60ms: sorted.length ? round(onGrid.filter(value => value <= 0.06).length / sorted.length) : null,
                };
            }
            const threshold = (() => {
                const sorted = detected.onsets.map(onset => onset.salience).sort((a, b) => a - b);
                return sorted.length ? sorted[Math.floor(sorted.length * 0.5)] : 0;
            })();
            snapC = snapWords(wordsB, detected.onsets.filter(onset => onset.salience >= threshold), snapRadius, () => true);
            snapD = snapWords(wordsB, detected.onsets.filter(onset => onset.salience >= threshold), snapRadius, (onset) => {
                if (!subdivisions.length) return true;
                let best = Infinity;
                for (const value of subdivisions) best = Math.min(best, Math.abs(value - onset.time));
                return best <= 0.06;
            });
            beatInfo = { ...(beatInfo ?? { beats: 0 }), onsets: detected.onsets.length, onsetThreshold: round(threshold), shiftedByC: snapC.changed, shiftedByD: snapD.changed };
        }

        const arms = {
            A: { ...metricsOf(reference, wordsA), windowsFrom: armA.windowsFrom },
            B: { ...metricsOf(reference, wordsB), windowsFrom: armB.windowsFrom, windowPadSec: windowPad },
        };
        if (snapC) arms.C = { ...metricsOf(reference, snapC.words), shifted: snapC.changed, considered: snapC.considered };
        if (snapD) arms.D = { ...metricsOf(reference, snapD.words), shifted: snapD.changed, considered: snapD.considered };
        if (beatInfo) arms.beat = beatInfo;

        // The artifact is the arm we would actually ship, which the caller decides after the summary;
        // here we keep every arm's words so the decision can be made without re-running the app.
        const armWords = { A: wordsA, B: wordsB, C: snapC?.words ?? null, D: snapD?.words ?? null };
        artifacts.push({
            songId: song.id,
            title: candidate.title,
            durationSec,
            key,
            reference: reference.map(line => ({ text: line.fullText, start: round2(line.startTime), end: round2(line.endTime) })),
            words: armWords,
        });
        measured.push({
            songId: candidate.songId,
            title: candidate.title,
            durationSec: candidate.durationSec,
            referenceLines: reference.length,
            debugRows: {
                windows: (capturedWindows ?? []).slice(0, 8).map(w => ({ start: round2(w.start), end: round2(w.end) })),
                armAText: wordsOf(armA.answers).slice(0, 8).map(words => words.map(word => word.text).join('')),
                reference: reference.map(line => ({ at: round2(line.startTime), text: line.fullText })),
                armA: wordsOf(armA.answers).map(words => (words[0] ? round2(words[0].startTime ?? words[0].start) : null)),
            },
            elapsedMs: Math.round(performance.now() - startedAt),
            arms,
        });
    }

    return { mode: 'measured', measured, artifacts, sources, candidates };
}, { listOnly, songLimit, language, windowPad, snapRadius, titleFilter, chunkSeconds });

console.log(JSON.stringify({ mode: result.mode, totalSongs: result.totalSongs, sources: result.sources, candidates: result.candidates?.slice(0, 8), measured: result.measured?.length, note: result.note }, null, 2));

if (result.mode === 'list') {
    await browser.close().catch(() => {});
    process.exit(0);
}

// ---- summary + artifacts ----
const measured = result.measured ?? [];
const round = value => Number(value.toFixed(3));
const armNames = ['A', 'B', 'C', 'D'];
const summary = {};
for (const name of armNames) {
    const rows = measured.map(entry => entry.arms?.[name]).filter(Boolean);
    if (rows.length === 0) continue;
    const totalLines = rows.reduce((sum, row) => sum + row.lines, 0);
    const totalPlaced = rows.reduce((sum, row) => sum + row.placed, 0);
    const weighted = key => {
        const usableRows = rows.filter(row => typeof row[key] === 'number');
        const weight = usableRows.reduce((sum, row) => sum + row.lines, 0);
        if (weight === 0) return null;
        return round(usableRows.reduce((sum, row) => sum + row[key] * row.lines, 0) / weight);
    };
    summary[name] = {
        songs: rows.length,
        lines: totalLines,
        placed: totalPlaced,
        placedRatio: round(totalPlaced / Math.max(1, totalLines)),
        maeSec: weighted('maeSec'),
        shiftRemovedMaeSec: weighted('shiftRemovedMaeSec'),
        medianSignedSec: weighted('medianSignedSec'),
        medianSec: weighted('medianSec'),
        p90Sec: weighted('p90Sec'),
        within100ms: round(rows.reduce((sum, row) => sum + row.within['0.1'], 0) / Math.max(1, totalPlaced)),
        within300ms: round(rows.reduce((sum, row) => sum + row.within['0.3'], 0) / Math.max(1, totalPlaced)),
        words: rows.reduce((sum, row) => sum + row.words, 0),
        crampedRatio: round(rows.reduce((sum, row) => sum + row.cramped, 0) / Math.max(1, rows.reduce((sum, row) => sum + row.words, 0))),
        elapsedMs: null,
    };
}

const bestArm = (() => {
    let best = 'A';
    let bestScore = Infinity;
    for (const name of armNames) {
        const entry = summary[name];
        if (!entry || entry.maeSec === null) continue;
        // Judge on the jitter that a single offset cannot explain, then on the share inside 100 ms.
        const score = (entry.shiftRemovedMaeSec ?? entry.maeSec) - entry.within100ms * 0.01;
        if (score < bestScore) {
            bestScore = score;
            best = name;
        }
    }
    return best;
})();

mkdirSync(outDir, { recursive: true });
mkdirSync(join(outDir, 'lyrics'), { recursive: true });

const formatClock = seconds => {
    const safe = Math.max(0, seconds);
    const minutes = Math.floor(safe / 60);
    const rest = safe - minutes * 60;
    return `${String(minutes).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}`;
};

const safeName = title => String(title).replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
const written = [];
for (const entry of result.artifacts ?? []) {
    const words = entry.words?.[bestArm];
    if (!words) continue;
    // Enhanced LRC: <mm:ss.xx> before each word, line start = first word.
    const lines = entry.reference.map((reference, index) => {
        const lineWords = words[index] ?? [];
        if (lineWords.length === 0) return `[${formatClock(reference.start)}]${reference.text}`;
        const body = lineWords.map(word => `<${formatClock(word.start)}>${word.text}`).join('');
        return `[${formatClock(lineWords[0].start)}]${body}`;
    });
    const base = safeName(entry.title);
    writeFileSync(join(outDir, 'lyrics', `${base}.lrc`), `${lines.join('\r\n')}\r\n`, 'utf8');
    written.push(`${base}.lrc`);
}

const report = {
    generatedAt: new Date().toISOString(),
    bestArm,
    windowPadSec: windowPad,
    snapRadiusSec: snapRadius,
    summary,
    songs: measured.map(entry => ({
        title: entry.title,
        referenceLines: entry.referenceLines,
        debugRows: entry.debugRows ?? null,
        elapsedMs: entry.elapsedMs,
        arms: Object.fromEntries(Object.entries(entry.arms ?? {}).map(([name, arm]) => [name, {
            placed: arm.placed,
            maeSec: arm.maeSec,
            shiftRemovedMaeSec: arm.shiftRemovedMaeSec ?? null,
            medianSignedSec: arm.medianSignedSec ?? null,
            medianSec: arm.medianSec,
            p90Sec: arm.p90Sec,
            within100ms: arm.within?.['0.1'],
            within300ms: arm.within?.['0.3'],
            cramped: arm.cramped,
            words: arm.words,
            shifted: arm.shifted ?? null,
            beats: arm.beats ?? null,
            onGridWithin60ms: arm.onGridWithin60ms ?? null,
        }])),
    })),
};
writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
writeFileSync(join(outDir, 'word-timings.json'), JSON.stringify(
    (result.artifacts ?? []).map(entry => ({
        songId: entry.songId,
        title: entry.title,
        durationSec: entry.durationSec,
        bestArm,
        lines: entry.reference ?? [],
        words: entry.words?.[bestArm] ?? [],
    })),
    null,
    0,
), 'utf8');

const table = (['A', 'B', 'C', 'D'].filter(name => summary[name]).map(name => {
    const entry = summary[name];
    return `| ${name} | ${entry.songs} | ${entry.maeSec} | ${entry.shiftRemovedMaeSec} | ${entry.medianSignedSec} | ${entry.medianSec} | ${entry.p90Sec} | ${(entry.within100ms * 100).toFixed(0)}% | ${(entry.within300ms * 100).toFixed(0)}% | ${(entry.crampedRatio * 100).toFixed(1)}% |`;
}).join('\n'));

const markdown = `# P0 对齐实验：四个臂

生成时间：${report.generatedAt}
最佳臂：**${bestArm}**（按「去掉整首偏移后的 MAE」与 ≤100 ms 命中率综合评判）

| 臂 | 歌曲 | MAE (s) | 去偏移 MAE (s) | 偏移中位数 (s) | 中位 (s) | P90 (s) | ≤100 ms | ≤300 ms | 词距 <45 ms 占比 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${table}

「整首偏移」是另一回事：整首偏移 2 s 只需一次全局平移就能救，词内抖动才需要更好的对齐。所以主判据用「去偏移 MAE」。

臂说明：A 现有链路（听写窗口 + MFA）；B 窗口右边界向下一行推 ${windowPad}s；C 在 B 上把词首吸附到 ±${snapRadius}s 内最强的人声起音；D 在 C 上加节拍细分过滤（起音还须落在拍点 60 ms 内）。

逐首明细见 \`report.json\`，逐字时间见 \`word-timings.json\`，可试听的增强 LRC 在 \`lyrics/\`。
`;
writeFileSync(join(outDir, 'report.md'), markdown, 'utf8');

console.log(markdown);
console.log(`[p0] artifacts: ${written.length} lrc in ${join(outDir, 'lyrics')}`);
await browser.close().catch(() => {});
