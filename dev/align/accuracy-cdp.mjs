// dev/align/accuracy-cdp.mjs
// The accuracy harness for lyric alignment: how far off are the line times we compute?
//
// It needs a RUNNING DEV APP, because the thing under test is the whole chain, not one function:
// lyric reading, the analysis worker's vocal separation, dictation-for-windows, the MFA aligner, and
// the coverage gate. Reimplementing any of that in a script would only measure the script.
//
//   npm run dev                                              (one shell: vite)
//   ELECTRON_DEV=true electron.exe . --remote-debugging-port=9222   (another shell)
//   node dev/align/accuracy-cdp.mjs --list         # what can be a case, and where the timings come from
//   node dev/align/accuracy-cdp.mjs --songs 2 --windows both --dump
//   node dev/align/accuracy-cdp.mjs --title 红色高跟鞋 --windows both --dump
//
// Two launch traps, both paid for once: the phone-home shell may have ELECTRON_RUN_AS_NODE=1 set,
// which makes electron run main.cjs as plain Node (registerSchemesAsPrivileged TypeError); and
// without ELECTRON_DEV=true the window loads file://dist instead of the vite server, so every
// dynamic import of /src/... fails.
//
// WHERE THE REFERENCE COMES FROM, and why it matters
// --------------------------------------------------
// The reference is a lyric timeline a person made, not one of ours. The only such data on this
// machine is what travelled inside the audio file: a timed USLT/SYLT tag, i.e. `embedded` lyrics.
// A local lyric asset can be either an uploaded .lrc (a person) or a timeline our own aligner wrote
// (us) - `localLyricsAssetId` does not say which, so a local asset must never be the reference: the
// measurement would compare the aligner with itself and always look perfect.
//
// A case = a library song with embedded timed lyrics of at least 15 lines, and the pipeline is fed
// the text of those lines only, in order. The library's own local lyrics are not involved.
//
// Embedded lyric files are also not always lyrics: many carry the credit block (writer, arranger,
// mix engineer, label) as timestamped lines, and some carry "......" placeholders. Those are dropped
// from the reference, so the numbers describe sung lines only.
//
// THE ARMS (--windows ...)
// ------------------------
//   asr         the shipping chain: windows come from dictation of this song's vocals.
//   reference   control: windows come from the reference itself (start - 0.3s .. next line - 0.2s).
//               It answers one question - how good is the aligner when the window is right - and it
//               is not a shippable number. If asr is much worse than reference, the windows are the
//               problem; if both are bad, the model is.
//   global      one Viterbi run over the whole sheet, words mapped back by character matching, then
//               one refine pass per line. Measured, rejected: 3.29s on the hard case.
//   voiced      energy segments of the separated vocal stem, sheet spread over sung time instead of
//               over the song's length. Measured, rejected as-is: 4.07s (accurate at both ends,
//               drifting 5-9.5s in the middle).
//   sequential  walk the sheet line by line, each window starting where the previous line ended.
//               Measured, rejected: 11.62s - small windows squeeze lines to their start.
//   both = asr + reference, all = every arm.
//
// Prints one JSON object. Exits non-zero when an arm fails outright.

import { chromium } from 'playwright';

const argOf = (argv, name, fallback) => {
    const at = argv.indexOf(`--${name}`);
    return at >= 0 ? argv[at + 1] : fallback;
};
const listOnly = process.argv.includes('--list');
const includeFlagged = process.argv.includes('--include-flagged');
// Per-line rows: an average hides whether the timeline drifted, jumped once, or was wrong from the start.
const dump = process.argv.includes('--dump');
const cdp = argOf(process.argv, 'cdp', 'http://127.0.0.1:9222');
const songLimit = Number.parseInt(argOf(process.argv, 'songs', '2'), 10);
// Pick a case by name when one of them looked wrong and needs to be understood line by line.
const titleFilter = argOf(process.argv, 'title', '');
// asr = the shipping chain; reference = control with windows taken from the reference; both = A/B.
const windowsMode = argOf(process.argv, 'windows', 'asr');
const alignLanguage = argOf(process.argv, 'align-lang', 'zh');
// Which songs count as cases: 'zh' asks for at least half CJK characters.
const language = argOf(process.argv, 'lang', 'zh');

const browser = await chromium.connectOverCDP(cdp).catch(error => {
    console.error(`[accuracy] cannot talk to ${cdp}: ${error.message}`);
    console.error('[accuracy] start the dev app with --remote-debugging-port=9222 first');
    process.exit(1);
});

const pages = browser.contexts().flatMap(context => context.pages());
const page = pages.find(candidate => candidate.url().includes('localhost:3000')) ?? pages[0];
if (!page) {
    console.error('[accuracy] no page: is the dev app showing the library?');
    process.exit(1);
}

const result = await page.evaluate(async ({ listOnly, includeFlagged, songLimit, language, dump, titleFilter, windowsMode, alignLanguage }) => {
    const { getLocalSongs } = await import('/src/services/db.ts');
    const { resolveLocalSongLyrics } = await import('/src/utils/lyrics/localSongLyrics.ts');
    const { alignTextToAudio, runLineAlignment } = await import('/src/services/lyrics/textTimingRun.ts');
    const { alignLyricLines } = await import('/src/services/analysis/lyricsAlign.ts');

    const CJK = /[\u3400-\u9fff]/gu;
    const songs = await getLocalSongs();

    // Seconds on `Line.startTime`; the pipeline wants a plain array of lines.
    const timedLinesOf = lyrics => (lyrics?.lines ?? [])
        .filter(line => Number.isFinite(line.startTime) && Number.isFinite(line.endTime) && line.endTime > line.startTime && line.fullText?.trim());

    // "编曲 Arranger：谭侃侃" is a credit too, hence the short gap allowed before the colon.
    const CREDIT = /^\s*(作词|作曲|编曲|原唱|演唱|翻唱|出品|制作|监制|混音|母带|和声|吉他|贝斯|鼓|钢琴|弦乐|大提琴|小提琴|录音|统筹|企划|营销|发行|词|曲|OP|SP|ISRC|版权|授权|策划|设计|美术|封面|导演|剪辑|摄影|配唱|人声|音频|后期)[^:：]{0,14}[:：]/i;
    const NOTE = /^[【[][^】\]]*[】\]]$/u;
    const PLACEHOLDER = /^[\s.·•…—\-_~*＊、,，。!！?？]+$/u;
    const singable = lines => lines.filter(line => {
        const text = line.fullText.trim();
        if (!text || CREDIT.test(text) || NOTE.test(text) || PLACEHOLDER.test(text)) return false;
        return true;
    });

    const candidates = [];
    const sources = { embeddedTimed: 0, embeddedAny: 0, localAsset: 0 };
    for (const song of songs) {
        if (!song.hasEmbeddedLyrics && !song.localLyricsAssetId) continue;
        const embedded = await resolveLocalSongLyrics(song, 'embedded').catch(() => null);
        if (embedded?.lyrics) {
            sources.embeddedAny += 1;
            const timed = timedLinesOf(embedded.lyrics);
            if (timed.length > 0) sources.embeddedTimed += 1;
            // Only embedded timings can be a reference; see the header.
            const cleaned = singable(timed);
            if (cleaned.length >= 15) {
                const text = cleaned.map(line => line.fullText).join('');
                const cjk = (text.match(CJK) ?? []).length;
                const gaps = cleaned.slice(1).map((line, index) => line.startTime - cleaned[index].startTime);
                const sortedGaps = gaps.slice().sort((a, b) => a - b);
                const medianGap = sortedGaps[Math.floor(sortedGaps.length / 2)] ?? 0;
                // A ruler: every line spaced to within 50 ms of the same value. People do not write that.
                const ruler = medianGap > 0 && gaps.filter(gap => Math.abs(gap - medianGap) < 0.05).length > gaps.length * 0.7;
                // Lines packed closer than a second are not sung (or the whole timeline is a converter's guess).
                const crowded = gaps.filter(gap => gap < 0.9).length > gaps.length * 0.3;
                // A zero-second first line can be real (no intro) but is also what a converter writes.
                const zeroStart = cleaned[0].startTime < 0.3;
                if (language === 'zh' && cjk < text.replace(/\s/gu, '').length * 0.5) continue;
                candidates.push({
                    songId: song.id,
                    title: song.title || song.fileName || song.id,
                    durationSec: Math.round((song.duration ?? 0) / 1000),
                    rawLines: timed.length,
                    referenceLines: cleaned.length,
                    droppedLines: timed.length - cleaned.length,
                    firstStartSec: Number(cleaned[0].startTime.toFixed(2)),
                    medianGapSec: Number(medianGap.toFixed(2)),
                    flagged: ruler ? 'ruler' : crowded ? 'crowded' : zeroStart ? 'zero-start' : null,
                });
            }
        }
        if (song.localLyricsAssetId) sources.localAsset += 1;
    }

    if (listOnly) return { mode: 'list', totalSongs: songs.length, sources, candidates };

    const byTitle = titleFilter ? candidates.filter(candidate => candidate.title.includes(titleFilter)) : candidates;
    const usable = byTitle.filter(candidate => includeFlagged || !candidate.flagged).slice(0, songLimit);
    if (usable.length === 0) {
        return { mode: 'measure', totalSongs: songs.length, sources, candidates, measured: [], note: 'no usable case: no embedded timed lyrics to compare against' };
    }

    const round = value => Number(value.toFixed(3));
    const round2 = value => Number(value.toFixed(2));

    // `starts` is seconds per reference line; null means "the aligner placed nothing here".
    const armOf = (reference, starts, firstLine, dumpRows) => {
        const errors = [];
        const rows = [];
        for (let index = 0; index < starts.length; index += 1) {
            const expected = reference[firstLine + index];
            if (!expected) break;
            const produced = starts[index];
            if (produced === null) {
                if (dumpRows) rows.push({ line: index + 1, expectedStartSec: round2(expected.startTime), producedStartSec: null, errorSec: null, text: expected.fullText.slice(0, 24) });
                continue;
            }
            errors.push(produced - expected.startTime);
            if (dumpRows) {
                rows.push({
                    line: index + 1,
                    expectedStartSec: round2(expected.startTime),
                    producedStartSec: round2(produced),
                    errorSec: round2(produced - expected.startTime),
                    text: expected.fullText.slice(0, 24),
                });
            }
        }
        const absolute = errors.map(error => Math.abs(error)).sort((a, b) => a - b);
        const percentile = fraction => absolute.length === 0 ? 0 : absolute[Math.min(absolute.length - 1, Math.floor(absolute.length * fraction))];
        return {
            placed: errors.length,
            firstLineOffsetSec: errors.length > 0 ? round(errors[0]) : null,
            signedMeanSec: errors.length > 0 ? round(errors.reduce((sum, error) => sum + error, 0) / errors.length) : null,
            maeSec: absolute.length > 0 ? round(absolute.reduce((sum, error) => sum + error, 0) / absolute.length) : null,
            medianSec: absolute.length > 0 ? round(percentile(0.5)) : null,
            p90Sec: absolute.length > 0 ? round(percentile(0.9)) : null,
            maxSec: absolute.length > 0 ? round(absolute[absolute.length - 1]) : null,
            withinSec: {
                '0.3': errors.filter(error => Math.abs(error) <= 0.3).length,
                '0.5': errors.filter(error => Math.abs(error) <= 0.5).length,
                '1.0': errors.filter(error => Math.abs(error) <= 1).length,
            },
            rows,
        };
    };

    const measured = [];
    for (const candidate of usable) {
        const song = songs.find(entry => entry.id === candidate.songId);
        const embedded = await resolveLocalSongLyrics(song, 'embedded');
        const reference = singable(timedLinesOf(embedded?.lyrics));

        // The song result the pipeline expects: a local ref, and the numbers it reads off the record.
        const playbackSong = {
            ...song,
            isLocal: true,
            localRef: { songId: song.id },
            durationMs: song.duration,
        };

        const texts = reference.map(line => line.fullText);
        const arms = {};

        if (windowsMode === 'asr' || windowsMode === 'both' || windowsMode === 'all') {            const startedAt = performance.now();
            const aligned = await alignTextToAudio(playbackSong, texts);
            const elapsedMs = Math.round(performance.now() - startedAt);
            if (!aligned.ok) {
                arms.asr = { failure: aligned.failure, elapsedMs };
            } else {
                const arm = armOf(reference, aligned.lines.map(line => line.startMs / 1000), aligned.firstLine ?? 0, dump);
                arms.asr = {
                    ...arm,
                    coverage: typeof aligned.coverage === 'number' ? round(aligned.coverage) : null,
                    windowsFrom: aligned.windowsFrom,
                    elapsedMs,
                };
            }
        }

        if (windowsMode === 'reference' || windowsMode === 'both' || windowsMode === 'all') {
            // Windows from the reference itself: the control, not a shippable number.
            const startedAt = performance.now();
            const requests = reference.map((line, index) => {
                const next = reference[index + 1];
                const start = Math.max(0, line.startTime - 0.3);
                const end = Math.max(start + 0.5, next ? next.startTime - 0.2 : line.endTime);
                return { text: line.fullText, start, end };
            });
            const aligned = await runLineAlignment(playbackSong, requests, alignLanguage);
            const elapsedMs = Math.round(performance.now() - startedAt);
            if (!aligned.ok) {
                arms.reference = { failure: aligned.failure, elapsedMs };
            } else {
                const starts = aligned.answers.map(answer => (answer?.words?.[0] ? answer.words[0].start : null));
                const arm = armOf(reference, starts, 0, dump);
                arms.reference = { ...arm, coverage: round(arm.placed / reference.length), windowsFrom: aligned.windowsFrom, elapsedMs };
            }
        }

        if (windowsMode === 'voiced' || windowsMode === 'all') {
            // Windows from where the voice actually is: the separated vocal stem is already in hand,
            // so measure its energy and spread the sheet over sung time instead of over the song's
            // length. Intros and interludes stop stealing time from the words.
            const durationSec = (song.duration ?? 0) / 1000;
            const startedAt = performance.now();
            let voicedStats = null;
            const refined = await runLineAlignment(playbackSong, [{ text: texts[0], start: 0, end: Math.min(durationSec, 12) }], alignLanguage, {
                deriveWindows: async samples => {
                    const rate = 16000;
                    const frame = Math.round(rate * 0.04);
                    const hop = Math.round(rate * 0.02);
                    const energies = [];
                    for (let offset = 0; offset + frame <= samples.length; offset += hop) {
                        let sum = 0;
                        for (let index = 0; index < frame; index += 1) {
                            const value = samples[offset + index];
                            sum += value * value;
                        }
                        energies.push(Math.sqrt(sum / frame));
                    }
                    if (energies.length === 0) return null;
                    const sorted = [...energies].sort((a, b) => a - b);
                    const at = fraction => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
                    const floor = at(0.2);
                    const peak = at(0.95);
                    if (peak <= floor) return null;
                    const threshold = floor + (peak - floor) * 0.18;
                    const timeOf = index => (index * hop) / rate;
                    const spans = [];
                    let open = null;
                    for (let index = 0; index < energies.length; index += 1) {
                        const loud = energies[index] >= threshold;
                        if (loud && open === null) open = timeOf(index);
                        if (!loud && open !== null) {
                            spans.push({ start: open, end: timeOf(index) });
                            open = null;
                        }
                    }
                    if (open !== null) spans.push({ start: open, end: timeOf(energies.length) });
                    // Merge breaths, drop clicks.
                    const merged = [];
                    for (const span of spans) {
                        const last = merged[merged.length - 1];
                        if (last && span.start - last.end < 0.35) last.end = span.end;
                        else merged.push({ ...span });
                    }
                    const voiced = merged.filter(span => span.end - span.start >= 0.3);
                    if (voiced.length === 0) return null;
                    const totalVoiced = voiced.reduce((sum, span) => sum + (span.end - span.start), 0);
                    const voicedAt = fraction => {
                        let remaining = Math.max(0, Math.min(1, fraction)) * totalVoiced;
                        for (const span of voiced) {
                            const width = span.end - span.start;
                            if (remaining <= width) return span.start + remaining;
                            remaining -= width;
                        }
                        return voiced[voiced.length - 1].end;
                    };
                    const charCount = text => Math.max(1, Array.from(text.replace(/[\s\p{P}\p{S}]/gu, '')).length);
                    const counts = reference.map(line => charCount(line.fullText));
                    const totalChars = counts.reduce((sum, count) => sum + count, 0);
                    const starts = [];
                    let consumed = 0;
                    for (const count of counts) {
                        starts.push(voicedAt(consumed / totalChars));
                        consumed += count;
                    }
                    voicedStats = { spans: voiced.length, voicedRatio: round(totalVoiced / durationSec) };
                    return reference.map((line, index) => {
                        const next = starts[index + 1];
                        const start = Math.max(0, starts[index] - 0.6);
                        const end = Math.max(start + 0.6, Math.min(durationSec, next !== undefined ? next + 0.3 : Math.min(durationSec, line.endTime)));
                        return { text: line.fullText, start, end };
                    });
                },
            });
            const elapsedMs = Math.round(performance.now() - startedAt);
            if (!refined.ok) {
                arms.voiced = { failure: refined.failure, elapsedMs };
            } else {
                const arm = armOf(reference, refined.answers.map(answer => (answer?.words?.[0] ? answer.words[0].start : null)), 0, dump);
                arms.voiced = {
                    ...arm,
                    coverage: round(arm.placed / reference.length),
                    windowsFrom: refined.windowsFrom,
                    voiced: voicedStats,
                    elapsedMs,
                };
                // Second pass: the first answers are much better than the guess that produced them at
                // the ends of the song, so re-seed the windows from them and align once more. If the
                // error keeps shrinking, iterating is the fix; if it does not, windows need a stronger
                // signal than anything a heuristic can give.
                const firstStarts = refined.answers.map(answer => (answer?.words?.[0] ? answer.words[0].start : null));
                const requests = reference.map((line, index) => {
                    const next = firstStarts[index + 1];
                    const previous = firstStarts[index] ?? 0;
                    const start = Math.max(0, previous - 0.45);
                    const end = Math.max(start + 0.6, Math.min(durationSec, next !== undefined ? next + 0.25 : Math.min(durationSec, line.endTime)));
                    return { text: line.fullText, start, end };
                });
                const secondStartedAt = performance.now();
                const second = await runLineAlignment(playbackSong, requests, alignLanguage);
                if (second.ok) {
                    const arm2 = armOf(reference, second.answers.map(answer => (answer?.words?.[0] ? answer.words[0].start : null)), 0, dump);
                    arms.voiced2 = {
                        ...arm2,
                        coverage: round(arm2.placed / reference.length),
                        windowsFrom: second.windowsFrom,
                        elapsedMs: Math.round(performance.now() - secondStartedAt),
                    };
                }
            }
        }

        if (windowsMode === 'sequential' || windowsMode === 'all') {
            // No dictation and no whole-song Viterbi: walk the sheet line by line, each window
            // starting where the previous line actually ended. A line can only go wrong locally; it
            // cannot drag the rest of the song with it, which is what the dictation windows do.
            const durationSec = (song.duration ?? 0) / 1000;
            const charCount = text => Array.from(text.replace(/[\s\p{P}\p{S}]/gu, '')).length;
            const startedAt = performance.now();
            const refined = await runLineAlignment(playbackSong, [{ text: texts[0], start: 0, end: Math.min(durationSec, 12) }], alignLanguage, {
                deriveWindows: async samples => {
                    const windows = [];
                    let cursor = 0;
                    for (const line of reference) {
                        const count = Math.max(1, charCount(line.fullText));
                        // Size the window by how long the line can plausibly take, plus room for the
                        // breath or instrumental bar that usually follows the previous line.
                        const cap = Math.min(18, Math.max(4, count * 0.55 + 5));
                        const start = Math.max(0, cursor - 0.4);
                        const end = Math.min(durationSec, Math.max(start + 0.6, cursor + cap));
                        windows.push({ text: line.fullText, start, end });
                        const answer = await alignLyricLines(alignLanguage, samples, [{ text: line.fullText, start, end }]);
                        const words = 'declined' in answer ? [] : answer.aligned?.[0]?.words ?? [];
                        const last = words[words.length - 1];
                        cursor = last && Number.isFinite(last.end) ? Math.max(cursor, last.end) : end;
                    }
                    return windows;
                },
            });
            const elapsedMs = Math.round(performance.now() - startedAt);
            if (!refined.ok) {
                arms.sequential = { failure: refined.failure, elapsedMs };
            } else {
                const arm = armOf(reference, refined.answers.map(answer => (answer?.words?.[0] ? answer.words[0].start : null)), 0, dump);
                arms.sequential = { ...arm, coverage: round(arm.placed / reference.length), windowsFrom: refined.windowsFrom, elapsedMs };
            }
        }

        if (windowsMode === 'global' || windowsMode === 'all') {
            // Two passes with no dictation at all: one Viterbi run over the whole sheet gives every
            // line a rough place that cannot cross its neighbours, then each line is aligned again
            // inside a tight window. Tested here before it becomes a change to the pipeline.
            const durationSec = (song.duration ?? 0) / 1000;
            const joined = texts.join(' ');
            const charsOf = text => Array.from(text.replace(/[\s\p{P}\p{S}]/gu, ''));
            // Characters of the sheet, each tagged with the line it belongs to: the mapping back is
            // done by matching characters, not by spreading them proportionally. A line's share of
            // the words depends on how fast it is sung, which is exactly what we do not know yet.
            const sheetChars = [];
            reference.forEach((line, lineIndex) => {
                for (const char of charsOf(line.fullText)) sheetChars.push({ char, lineIndex });
            });

            let lastMapping = null;
            const startedAt = performance.now();
            const refined = await runLineAlignment(playbackSong, [{ text: joined, start: 0, end: durationSec }], alignLanguage, {
                deriveWindows: async samples => {
                    const answer = await alignLyricLines(alignLanguage, samples, [{ text: joined, start: 0, end: durationSec }]);
                    if ('declined' in answer) return null;
                    const words = (answer.aligned?.[0]?.words ?? []).filter(word => word.text?.trim());
                    if (words.length === 0) return null;
                    // The aligner was given this very text, so the two character streams agree except
                    // where a character could not be pronounced. Walk both and take each line's first
                    // matched character as its rough start.
                    const spoken = [];
                    for (const word of words) {
                        for (const char of charsOf(word.text)) spoken.push({ char, start: word.start });
                    }
                    const starts = new Array(reference.length).fill(null);
                    let cursor = 0;
                    let matched = 0;
                    for (const item of sheetChars) {
                        const limit = Math.min(spoken.length, cursor + 8);
                        let found = -1;
                        for (let probe = cursor; probe < limit; probe += 1) {
                            if (spoken[probe].char === item.char) {
                                found = probe;
                                break;
                            }
                        }
                        if (found === -1) continue;
                        cursor = found + 1;
                        matched += 1;
                        if (starts[item.lineIndex] === null) starts[item.lineIndex] = spoken[found].start;
                    }
                    // Lines with no matched character at all are spread between their known
                    // neighbours, so the refine pass still gets a window in the right place.
                    let previous = 0;
                    for (let index = 0; index < starts.length; index += 1) {
                        if (starts[index] === null) starts[index] = previous;
                        previous = starts[index];
                    }
                    lastMapping = { matched, total: sheetChars.length };
                    return reference.map((line, index) => {
                        const next = starts[index + 1];
                        const start = Math.max(0, starts[index] - 0.35);
                        const end = Math.max(start + 0.4, Math.min(durationSec, next !== undefined ? next - 0.1 : Math.min(durationSec, line.endTime)));
                        return { text: line.fullText, start, end };
                    });
                },
            });
            const elapsedMs = Math.round(performance.now() - startedAt);
            if (!refined.ok) {
                arms.global = { failure: refined.failure, elapsedMs };
            } else {
                const arm = armOf(reference, refined.answers.map(answer => (answer?.words?.[0] ? answer.words[0].start : null)), 0, dump);
                arms.global = {
                    ...arm,
                    coverage: round(arm.placed / reference.length),
                    windowsFrom: refined.windowsFrom,
                    mapping: lastMapping ? round(lastMapping.matched / Math.max(1, lastMapping.total)) : null,
                    elapsedMs,
                };
            }
        }

        measured.push({
            songId: candidate.songId,
            title: candidate.title,
            durationSec: candidate.durationSec,
            referenceLines: reference.length,
            arms,
        });
    }

    return { mode: 'measure', totalSongs: songs.length, sources, candidates, windowsMode, measured };
}, { listOnly, includeFlagged, songLimit, language, dump, titleFilter, windowsMode, alignLanguage });

console.log(JSON.stringify(result, null, 2));
await browser.close().catch(() => {});

if (result.mode === 'measure' && result.measured.some(entry => entry.arms?.asr?.failure || entry.arms?.reference?.failure)) process.exit(1);
