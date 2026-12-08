#!/usr/bin/env node
/**
 * Dumps what the running app currently has for the eight experiment songs: for each song the
 * library (`local`) and tag (`embedded`) lyric documents, line counts, provenance, whether the
 * document already claims word-by-word timings, and the exact line texts.
 *
 * The reference cleaner needs those texts to decide which of two same-start lines (original vs
 * translation) matches the library lyric; the report needs the provenance so a "product" arm can be
 * described honestly.
 *
 * Usage: node dev/align/wordref-libdump.mjs [--out data/artifacts/wordref/library.json] [--cdp http://127.0.0.1:9222]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium } from 'playwright';
import { REFERENCE_SONGS, parseArgs } from './wordref-common.mjs';

const options = parseArgs(process.argv.slice(2));
if (options.help) {
    console.log([
        'Usage: node dev/align/wordref-libdump.mjs [options]',
        '',
        '  --out <path>   where to write the JSON dump (default data/artifacts/wordref/library.json)',
        '  --cdp <url>    CDP endpoint of the running app (default http://127.0.0.1:9222)',
        '  --help         show this message',
        '',
        'The app must already be running with --remote-debugging-port and serving http://localhost:3000.',
    ].join('\n'));
    process.exit(0);
}

const cdp = options.cdp ?? 'http://127.0.0.1:9222';
const outPath = resolve(options.out ?? 'data/artifacts/wordref/library.json');

const browser = await chromium.connectOverCDP(cdp);
const page = browser.contexts()[0].pages().find(candidate => candidate.url().includes('localhost:3000'));
if (!page) {
    console.error('[wordref] no localhost:3000 page on the CDP endpoint');
    process.exit(1);
}
await page.waitForLoadState('domcontentloaded').catch(() => {});
await page.waitForTimeout(1500);

const dump = await page.evaluate(async songs => {
    const { getLocalSongs } = await import('/src/services/db.ts');
    const { resolveLocalSongLyrics } = await import('/src/utils/lyrics/localSongLyrics.ts');
    const library = await getLocalSongs();
    const pick = resolved => {
        const lyrics = resolved?.lyrics;
        if (!lyrics) return null;
        const lines = (lyrics.lines || []).filter(line => (line.fullText ?? '').trim());
        return {
            source: resolved.source,
            isWordByWord: lyrics.isWordByWord === true,
            lineCount: lines.length,
            timedCount: lines.filter(line => Number.isFinite(line.startTime) && Number.isFinite(line.endTime) && line.endTime > line.startTime).length,
            wordCount: lines.reduce((sum, line) => sum + (line.words?.length ?? 0), 0),
            lines: lines.map(line => ({
                text: line.fullText,
                start: Number.isFinite(line.startTime) ? line.startTime : null,
                end: Number.isFinite(line.endTime) ? line.endTime : null,
                translation: typeof line.translation === 'string' ? line.translation : null,
                words: line.words?.length ?? 0,
            })),
        };
    };
    const out = [];
    for (const entry of songs) {
        const song = library.find(candidate => (candidate.title ?? '').toLowerCase().includes(entry.title.toLowerCase()));
        if (!song) { out.push({ key: entry.key, title: entry.title, missing: true }); continue; }
        const local = pick(await resolveLocalSongLyrics(song, 'local').catch(() => null));
        const embedded = pick(await resolveLocalSongLyrics(song, 'embedded').catch(() => null));
        const full = await import('/src/services/db.ts').then(db => db.getLocalSong(song.id)).catch(() => null);
        out.push({
            key: entry.key,
            title: entry.title,
            songId: song.id,
            durationSec: song.duration ? Number((song.duration / 1000).toFixed(3)) : null,
            provenance: {
                localLyricsOrigin: song.localLyricsOrigin ?? null,
                localLyricsFormat: song.localLyricsFormat ?? null,
                hasLocalSidecarLyrics: song.hasLocalSidecarLyrics === true,
                hasEmbeddedLyrics: song.hasEmbeddedLyrics === true,
                localContentLength: typeof full?.localLyricsContent === 'string' ? full.localLyricsContent.length : null,
                localContentKind: typeof full?.localLyricsContent === 'string'
                    ? (full.localLyricsContent.trimStart().startsWith('{') ? 'folia-lyricdata-json' : 'lrc-text')
                    : null,
                localContentHead: typeof full?.localLyricsContent === 'string' ? full.localLyricsContent.slice(0, 160) : null,
            },
            local,
            embedded,
        });
    }
    return { generatedAt: new Date().toISOString(), songs: out };
}, REFERENCE_SONGS);

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(dump, null, 1)}\n`, 'utf8');
console.log(`[wordref] wrote ${outPath}`);
for (const song of dump.songs) {
    if (song.missing) { console.log(`  ${song.title}: MISSING`); continue; }
    console.log(`  ${song.title}: local=${song.local?.lineCount ?? '-'} lines (timed ${song.local?.timedCount ?? '-'}, words ${song.local?.wordCount ?? '-'}, wordByWord=${song.local?.isWordByWord})`
        + ` embedded=${song.embedded?.lineCount ?? '-'} lines (timed ${song.embedded?.timedCount ?? '-'}), provenance=${song.provenance.localLyricsOrigin}`);
}
// Never call browser.close() here: with connectOverCDP it closes the Electron app itself.
process.exit(0);
