// Dump the vocal-stem onsets of each reference song to data/artifacts/wordref/onsets/<key>.json.
//
// Uses the product's own vocal separation path (separateVocalSamples) through the running renderer, then
// the pure onset detector from src/utils/lyrics/wordOnsets.ts. Nothing under src/ is modified and the
// music library is never written; the files are a scratch artifact for the reference experiment.
//
// Usage: node dev/align/wordref-onsets.mjs [--songs all|key,key] [--out dir] [--cdp url] [--force] [--help]
// Requires: vite on http://localhost:3000 and the app started with --remote-debugging-port=9222.
import { mkdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { REFERENCE_SONGS, parseArgs } from './wordref-common.mjs';

const options = parseArgs(process.argv.slice(2));
if (options.help) {
    console.log([
        'Usage: node dev/align/wordref-onsets.mjs [options]',
        '',
        '  --songs <list>  all (default) or comma-separated reference keys',
        `                  (${REFERENCE_SONGS.map(song => song.key).join(', ')})`,
        '  --out <dir>     artifact directory (default data/artifacts/wordref)',
        '  --cdp <url>     CDP endpoint (default http://127.0.0.1:9222)',
        '  --force         re-dump a song whose onsets file already exists',
        '  --help          show this message',
        '',
        'Detector: src/utils/lyrics/wordOnsets.ts (1024-point FFT, Hann, spectral flux, ±0.25 s local',
        'median normalisation, −30 dB-ish RMS gate). One JSON per song: { sampleRate, durationSec, frameMs, hopMs, onsets }.',
    ].join('\n'));
    process.exit(0);
}

const outDir = resolve(options.out ?? 'data/artifacts/wordref');
const onsetsDir = join(outDir, 'onsets');
const cdp = options.cdp ?? 'http://127.0.0.1:9222';
const wantedKeys = options.songs && options.songs !== 'all'
    ? String(options.songs).split(',').map(value => value.trim().toLowerCase()).filter(Boolean)
    : null;
const songs = wantedKeys ? REFERENCE_SONGS.filter(song => wantedKeys.includes(song.key)) : REFERENCE_SONGS;
mkdirSync(onsetsDir, { recursive: true });

const browser = await chromium.connectOverCDP(cdp);
const page = browser.contexts()[0].pages().find(candidate => candidate.url().includes('localhost:3000'));
if (!page) {
    console.error('[onsets] no localhost:3000 page on the CDP endpoint');
    process.exit(1);
}
await page.waitForLoadState('domcontentloaded').catch(() => {});
await page.waitForTimeout(1500);

const dumpOne = (title) => page.evaluate(async ({ title }) => {
    const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase();
    const { getLocalSongs } = await import('/src/services/db.ts');
    const { buildUnifiedLocalSong } = await import('/src/services/playbackAdapters.ts');
    const { getPlaybackAnalysisTarget } = await import('/src/services/playbackRecovery/representationRegistry.ts');
    const { claimStemTrack, releaseTrackStems } = await import('/src/services/analysis/trackStemRun.ts');
    const { VOCAL_TRACK_STEM_TASK } = await import('/src/services/analysis/vocalTrackStem.ts');
    const { separateVocalSamples, STEM_RATE } = await import('/src/services/lyrics/vocalSamples.ts');
    const { detectOnsets } = await import('/src/utils/lyrics/wordOnsets.ts');

    const library = await getLocalSongs();
    const wanted = normalize(title);
    const song = library.find(candidate => {
        const have = normalize(candidate.title);
        return have === wanted || have.includes(wanted) || wanted.includes(have);
    });
    if (!song) return { ok: false, failure: 'song-not-found', detail: title };
    const playbackSong = buildUnifiedLocalSong({ localSong: song, matchedSong: null, coverUrl: null, preferOnlineMetadata: false });

    const { key, representation } = getPlaybackAnalysisTarget(playbackSong);
    claimStemTrack('lyricsAlign', key);
    try {
        const samples = await separateVocalSamples(playbackSong, key, representation, 'lyricsAlign', () => {});
        if (!samples) return { ok: false, failure: 'vocals-failed' };
        const startedAt = performance.now();
        const onsets = detectOnsets(samples, STEM_RATE);
        return {
            ok: true,
            songId: song.id,
            matchedTitle: song.title,
            durationSec: song.duration / 1000,
            sampleRate: STEM_RATE,
            sampleCount: samples.length,
            frameMs: 20,
            hopMs: 5,
            fftSize: 1024,
            detectMs: Math.round(performance.now() - startedAt),
            onsets: onsets.map(point => ({ time: Math.round(point.time * 1000) / 1000, strength: Math.round(point.strength * 1000) / 1000 })),
        };
    } finally {
        claimStemTrack('lyricsAlign', null);
        releaseTrackStems(key, VOCAL_TRACK_STEM_TASK);
    }
}, { title });

for (const song of songs) {
    const target = join(onsetsDir, `${song.key}.json`);
    if (!options.force && existsSync(target)) {
        const cached = JSON.parse(readFileSync(target, 'utf8'));
        console.log(`[onsets] ${song.title}: cached (${cached.onsets?.length ?? 0} onsets)`);
        continue;
    }
    console.log(`[onsets] ${song.title}: separating + detecting ...`);
    const startedAt = Date.now();
    const result = await dumpOne(song.title);
    if (!result.ok) {
        console.error(`[onsets] ${song.title}: FAILED ${result.failure} ${result.detail ?? ''}`);
        process.exitCode = 1;
        continue;
    }
    const payload = {
        key: song.key,
        title: song.title,
        songId: result.songId,
        sampleRate: result.sampleRate,
        sampleCount: result.sampleCount,
        durationSec: Math.round(result.durationSec * 1000) / 1000,
        frameMs: result.frameMs,
        hopMs: result.hopMs,
        fftSize: result.fftSize,
        detector: 'spectral flux (positive diffs only), Hann window, 1024-point FFT; strength = flux / (local ±0.25 s median × 1.5 + eps); local maxima with strength ≥ 1 and rms above 20% of the global frame-RMS median',
        note: 'Vocal-stem onsets from src/utils/lyrics/wordOnsets.ts; independent of any lyric reference. Scratch artifact for the word-onset experiment.',
        dumpedAt: new Date().toISOString(),
        detectMs: result.detectMs,
        onsets: result.onsets,
    };
    writeFileSync(target, `${JSON.stringify(payload, null, 1)}\n`, 'utf8');
    console.log(`[onsets] ${song.title}: ${result.onsets.length} onsets in ${((Date.now() - startedAt) / 1000).toFixed(1)}s (detect ${result.detectMs} ms) -> ${target}`);
}
await browser.close();
console.log(`[onsets] wrote ${onsetsDir}`);
