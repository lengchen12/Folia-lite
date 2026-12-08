#!/usr/bin/env node
/**
 * Phase 1a of the word-by-word lyrics experiment: turn the eight downloaded LDDC files into cleaned
 * reference documents under `data/artifacts/wordref/reference/`.
 *
 * The reference is an independent, algorithm-generated enhanced LRC, so the numbers built on it are
 * "agreement with an independent reference", not ground-truth error. This script only parses and
 * reports; it does not touch the app or the network.
 *
 * Usage: node dev/align/wordref-reference.mjs [--dir <LDDC dir>] [--lib data/artifacts/wordref/library.json] [--out data/artifacts/wordref] [--md]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { listReferenceFiles, parseArgs, readReference, referenceStats } from './wordref-common.mjs';

const DEFAULT_DIR = 'C:\\Users\\Hou Zhongling\\Documents\\Lyrics';

const options = parseArgs(process.argv.slice(2));
if (options.help) {
    console.log([
        'Usage: node dev/align/wordref-reference.mjs [options]',
        '',
        '  --dir <path>   directory holding the eight LDDC .lrc files',
        '                 (default: C:\\Users\\Hou Zhongling\\Documents\\Lyrics)',
        '  --lib <path>   app dump from wordref-libdump.mjs, used to tell originals from translations',
        '                 and to read track durations (default: data/artifacts/wordref/library.json)',
        '  --out <dir>    artifact directory (default: data/artifacts/wordref)',
        '  --md           also write reference/reference.md',
        '  --help         show this message',
        '',
        'Reads the reference files only; never writes into the music library.',
    ].join('\n'));
    process.exit(0);
}

const directory = resolve(options.dir ?? DEFAULT_DIR);
const outDir = resolve(options.out ?? 'data/artifacts/wordref');
const libraryPath = resolve(options.lib ?? 'data/artifacts/wordref/library.json');

if (!existsSync(directory)) {
    console.error(`[wordref] reference directory not found: ${directory}`);
    process.exit(1);
}
const library = existsSync(libraryPath) ? JSON.parse(readFileSync(libraryPath, 'utf8')) : { songs: [] };
const libraryByKey = new Map(library.songs.map(song => [song.key, song]));

const files = listReferenceFiles(directory);
const missing = files.filter(file => !file.exists);
if (missing.length) {
    console.error(`[wordref] missing reference file(s): ${missing.map(file => file.file).join(' | ')}`);
    process.exit(1);
}

mkdirSync(join(outDir, 'reference'), { recursive: true });
const index = { generatedAt: new Date().toISOString(), directory, libraryDump: existsSync(libraryPath) ? libraryPath : null, songs: [] };
for (const file of files) {
    const lib = libraryByKey.get(file.key);
    const libraryTexts = [
        ...(lib?.local?.lines ?? []).map(line => line.text),
        ...(lib?.embedded?.lines ?? []).map(line => line.text),
    ].filter(text => text && text.trim());
    const reference = readReference(file.path, { libraryTexts, title: file.title });
    const stats = referenceStats(reference, { durationSec: lib?.durationSec ?? null });
    const record = {
        key: file.key,
        title: file.title,
        artist: file.artist,
        file: file.file,
        source: 'LDDC enhanced LRC (algorithm-generated; independent reference, not ground truth)',
        removed: reference.removed,
        issueCount: reference.issueCount,
        stats,
        lines: reference.lines,
        tokens: reference.tokens,
    };
    writeFileSync(join(outDir, 'reference', `${file.key}.json`), `${JSON.stringify(record, null, 1)}\n`, 'utf8');
    index.songs.push({ key: file.key, title: file.title, stats });
    console.log(`[wordref] ${file.title}: ${stats.lines} lines / ${stats.tokens} tokens`
        + ` | removed ${JSON.stringify(reference.removed)}`
        + ` | lastTag ${stats.lastEndSec}s vs duration ${stats.durationSec ?? 'unknown'}`
        + ` | reliability ${stats.reliability.label}${stats.reliability.flags.length ? ` (${stats.reliability.flags.join(',')})` : ''}`);
}
writeFileSync(join(outDir, 'reference', 'index.json'), `${JSON.stringify(index, null, 1)}\n`, 'utf8');

if (options.md) {
    const rows = index.songs.map(song => {
        const stats = song.stats;
        return `| ${song.title} | ${stats.lines} | ${stats.tokens} | ${stats.firstStartSec?.toFixed(2) ?? '-'} | ${stats.lastEndSec?.toFixed(2) ?? '-'} | ${stats.durationSec?.toFixed(2) ?? 'unknown'} | ${stats.lastTagVsDurationSec ?? '-'} | ${stats.tokenInterval.medianSec} | ${stats.tokenInterval.p90Sec} | ${stats.removed.translation} | ${stats.removed.credit} | ${stats.reliability.label} |`;
    });
    const markdown = [
        '# 逐字歌词参照清洗统计（LDDC 增强 LRC）',
        '',
        `生成时间：${index.generatedAt}`,
        `参照目录：\`${directory}\``,
        '',
        '> 参照本身由在线曲库算法生成，不是人工金标准；下表用于判断每首歌的参照可靠度，不表示「真值」。',
        '',
        '| 歌 | 行 | token | 首行(s) | 末标签(s) | 曲目时长(s) | 末标签距曲尾(s) | token 间隔中位(s) | P90(s) | 删译文行 | 删名单行 | 可靠度 |',
        '|---|---|---|---|---|---|---|---|---|---|---|---|',
        ...rows,
        '',
    ].join('\n');
    writeFileSync(join(outDir, 'reference', 'reference.md'), markdown, 'utf8');
}

console.log(`[wordref] wrote ${join(outDir, 'reference')}`);
