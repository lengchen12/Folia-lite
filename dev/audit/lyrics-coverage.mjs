#!/usr/bin/env node
// 歌词覆盖抽样对比：一边扫音频文件（内嵌标签 / 同名 .lrc），一边读 Folia 的数据库行
// （从「备份导出」的 zip 里取 library.json，那里面是完整的 local_music 行），
// 然后把两边对不上的地方分类列出来。只读，不写库、不改文件。
//
// 用法（Node 用仓库自带的 `.runtime\node\node.exe`）：
//   .\.runtime\node\node.exe dev\audit\lyrics-coverage.mjs --root "D:\音乐\歌曲" --backup auto
//   ... --sample 200          只随机抽 200 首
//   ... --limit 5             只处理前 5 首（自测用）
//   ... --backup "C:\Users\你\Downloads\folia-backup-20261121-2200.zip"
//
// 输出：控制台汇总 + data/artifacts/lyrics-audit.json + data/artifacts/lyrics-audit.csv

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { parseFile } from 'music-metadata';
import { unzipSync, strFromU8 } from 'fflate';

const AUDIO_EXTENSIONS = new Set([
    '.flac', '.mp3', '.m4a', '.mp4', '.aac', '.ogg', '.opus', '.wav', '.aiff', '.aif',
    '.ape', '.wv', '.tta', '.wma', '.dsf', '.dff', '.alac',
]);

const IMAGE_ONLY = /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i;

const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
    const arg = process.argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = process.argv[i + 1];
    if (next && !next.startsWith('--')) {
        args.set(key, next);
        i += 1;
    } else {
        args.set(key, true);
    }
}

const ROOT = path.resolve(String(args.get('root') ?? 'D:\\音乐\\歌曲'));
const LIMIT = Number(args.get('limit') ?? 0) || 0;
const SAMPLE = Number(args.get('sample') ?? 0) || 0;
const SAMPLE_SIZE = Number(args.get('show') ?? 12) || 12;
const JSON_OUT = path.resolve(String(args.get('json') ?? 'data/artifacts/lyrics-audit.json'));
const CSV_OUT = JSON_OUT.replace(/\.json$/i, '.csv');
const BACKUP_ARG = args.get('backup');

const log = (message) => process.stdout.write(`${message}\n`);

/** 递归收集音频文件，顺带把每个目录里的 .lrc 收进索引。 */
async function walk(root) {
    const files = [];
    const lrcByDir = new Map();

    async function visit(dir) {
        let entries;
        try {
            entries = await fsp.readdir(dir, { withFileTypes: true });
        } catch (error) {
            log(`! 无法读取目录 ${dir}: ${error.message}`);
            return;
        }
        const names = new Set(entries.map((entry) => entry.name.toLowerCase()));
        lrcByDir.set(dir.toLowerCase(), names);
        for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                await visit(full);
                continue;
            }
            if (IMAGE_ONLY.test(entry.name)) continue;
            if (!AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
            files.push(full);
        }
    }

    await visit(root);
    files.sort();
    return { files, lrcByDir };
}

function lrcFor(file, lrcByDir) {
    const dir = path.dirname(file);
    const names = lrcByDir.get(dir.toLowerCase());
    if (!names) return null;
    const base = path.basename(file, path.extname(file)).toLowerCase();
    for (const candidate of [`${base}.lrc`, `${base}.zh.lrc`, `${base}.cn.lrc`, `${base}.chs.lrc`]) {
        if (names.has(candidate)) return path.join(dir, candidate);
    }
    return null;
}

function embeddedLyricText(metadata) {
    const common = metadata?.common;
    const lyrics = common?.lyrics;
    if (Array.isArray(lyrics)) {
        const joined = lyrics
            .map((entry) => (typeof entry === 'string' ? entry : entry?.text ?? ''))
            .filter(Boolean)
            .join('\n')
            .trim();
        if (joined) return joined;
    }
    const native = metadata?.native ?? {};
    for (const tags of Object.values(native)) {
        if (!Array.isArray(tags)) continue;
        for (const tag of tags) {
            const id = String(tag?.id ?? '').toLowerCase();
            if (id !== 'lyrics' && id !== 'unsyncedlyrics' && id !== 'lyrics-eng') continue;
            const value = typeof tag?.value === 'string' ? tag.value.trim() : '';
            if (value) return value;
        }
    }
    return '';
}

function normalizePathKey(value) {
    return String(value ?? '')
        .replace(/\\/g, '/')
        .replace(/^[A-Za-z]:\//, '')
        .replace(/^\/+/, '')
        .toLowerCase();
}

function findLatestBackup() {
    const candidates = [];
    const downloads = path.join(os.homedir(), 'Downloads');
    for (const dir of [downloads, path.join(downloads, 'Folia'), os.homedir()]) {
        try {
            for (const name of fs.readdirSync(dir)) {
                if (!/^folia-backup-.*\.zip$/i.test(name)) continue;
                const full = path.join(dir, name);
                candidates.push({ full, mtime: fs.statSync(full).mtimeMs });
            }
        } catch {
            // 目录不存在就算了
        }
    }
    candidates.sort((a, b) => b.mtime - a.mtime);
    return candidates[0]?.full ?? null;
}

/** 从备份 zip 里读 library.json 的 songs。 */
function loadDatabaseRows() {
    let zipPath = null;
    if (BACKUP_ARG === 'auto') {
        zipPath = findLatestBackup();
        if (!zipPath) {
            log('! 没在下载目录找到 folia-backup-*.zip，只做文件侧检查');
            log('  先到 设置 → 存储 → 备份导出 生成一份，再用 --backup auto 或 --backup <zip 路径>');
        }
    } else if (typeof BACKUP_ARG === 'string') {
        zipPath = path.resolve(BACKUP_ARG);
    }
    if (!zipPath) return { songs: [], zipPath: null };

    // 既接受备份 zip（里面有 library.json），也接受已经解出来的 library.json。
    let library;
    if (/\.json$/i.test(zipPath)) {
        library = JSON.parse(fs.readFileSync(zipPath, 'utf8'));
        zipPath = `${zipPath} (json)`;
    } else {
        const raw = fs.readFileSync(zipPath);
        const entries = unzipSync(new Uint8Array(raw));
        const libraryBytes = entries['library.json'];
        if (!libraryBytes) {
            throw new Error(`备份里没有 library.json：${zipPath}`);
        }
        library = JSON.parse(strFromU8(libraryBytes));
    }
    const songs = Array.isArray(library?.songs) ? library.songs : [];
    return { songs, zipPath };
}

function indexRows(songs) {
    const byPath = new Map();
    const byName = new Map();
    for (const song of songs) {
        const filePath = song?.filePath ?? '';
        const key = normalizePathKey(filePath);
        if (key) byPath.set(key, song);
        const name = path.basename(filePath).toLowerCase();
        if (name) {
            const bucket = byName.get(name) ?? [];
            bucket.push(song);
            byName.set(name, bucket);
        }
    }
    return { byPath, byName };
}

function matchRow(file, indexes) {
    const key = normalizePathKey(path.relative(ROOT, file));
    const direct = indexes.byPath.get(key);
    if (direct) return direct;

    const name = path.basename(file).toLowerCase();
    const bucket = indexes.byName.get(name) ?? [];
    if (bucket.length === 1) return bucket[0];
    if (bucket.length > 1) {
        const suffix = normalizePathKey(file).replace(/^.*?\//, '');
        return bucket.find((song) => normalizePathKey(song.filePath).endsWith(suffix)) ?? bucket[0];
    }
    return null;
}

function rowLyrics(row) {
    if (!row) return { local: false, embedded: false, any: false };
    const localBody = Boolean(String(row.localLyricsContent ?? '').trim());
    const embeddedBody = Boolean(String(row.embeddedLyricsContent ?? '').trim());
    return {
        local: Boolean(row.hasLocalLyrics) || localBody,
        embedded: Boolean(row.hasEmbeddedLyrics) || embeddedBody,
        any: Boolean(row.hasLocalLyrics || row.hasEmbeddedLyrics || localBody || embeddedBody),
        localBody,
        embeddedBody,
        pinned: row.lyricsSource ?? null,
    };
}

function classify({ fileHasLyrics, row, rowLyricsInfo }) {
    if (!row) {
        return fileHasLyrics ? 'db-missing-row' : 'db-missing-row-no-lyrics';
    }
    const db = rowLyricsInfo;
    if (fileHasLyrics && !db.any) return 'file-has-db-empty';
    if (fileHasLyrics && db.any && !db.localBody && !db.embeddedBody) return 'db-flags-without-body';
    if (fileHasLyrics && db.any) return 'ok';
    if (!fileHasLyrics && db.any) return 'db-has-file-empty';
    return 'ok-empty-both';
}

const CATEGORY_LABEL = {
    ok: '两边都有歌词',
    'ok-empty-both': '两边都没有',
    'file-has-db-empty': '文件有歌词、数据库一片空白（没被扫到 / 标志位是 false）',
    'db-flags-without-body': '数据库说「有」但正文被擦（修复前的老损伤）',
    'db-has-file-empty': '数据库有、文件里读不到（可能是外部改了文件）',
    'db-missing-row': '文件有歌词、但曲库里根本没有这首歌',
    'db-missing-row-no-lyrics': '文件没有歌词、曲库里也没有这首歌',
    'parse-failed': '标签解析失败',
};

async function main() {
    log(`曲库根目录: ${ROOT}`);
    const { files: allFiles, lrcByDir } = await walk(ROOT);
    log(`音频文件: ${allFiles.length}`);

    let files = allFiles;
    if (SAMPLE > 0 && SAMPLE < files.length) {
        files = [...files];
        for (let i = files.length - 1; i > 0; i -= 1) {
            const j = Math.floor(Math.random() * (i + 1));
            [files[i], files[j]] = [files[j], files[i]];
        }
        files = files.slice(0, SAMPLE).sort();
        log(`抽样: ${files.length} 首`);
    }
    if (LIMIT > 0) {
        files = files.slice(0, LIMIT);
        log(`只处理前 ${files.length} 首（--limit）`);
    }

    const { songs, zipPath } = loadDatabaseRows();
    if (zipPath) log(`数据库一侧: ${zipPath}（${songs.length} 行）`);
    const indexes = indexRows(songs);

    const rows = [];
    const counts = new Map();
    const samples = new Map();
    const startedAt = Date.now();

    for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        let embedded = '';
        let parseError = null;
        try {
            const metadata = await parseFile(file, { duration: false, skipCovers: true });
            embedded = embeddedLyricText(metadata);
        } catch (error) {
            parseError = error?.message ?? String(error);
        }

        const sidecar = lrcFor(file, lrcByDir);
        const fileHasLyrics = Boolean(embedded) || Boolean(sidecar);
        const row = matchRow(file, indexes);
        const category = parseError ? 'parse-failed' : classify({ fileHasLyrics, row, rowLyricsInfo: rowLyrics(row) });

        const record = {
            file,
            relativePath: path.relative(ROOT, file),
            category,
            embeddedChars: embedded.length,
            sidecar: sidecar ? path.basename(sidecar) : null,
            db: row
                ? {
                    title: row.title ?? null,
                    hasLocalLyrics: Boolean(row.hasLocalLyrics),
                    hasEmbeddedLyrics: Boolean(row.hasEmbeddedLyrics),
                    localBodyChars: String(row.localLyricsContent ?? '').length,
                    embeddedBodyChars: String(row.embeddedLyricsContent ?? '').length,
                    lyricsSource: row.lyricsSource ?? null,
                    markedPureMusic: Boolean(row.markedPureMusic),
                }
                : null,
            parseError,
        };
        rows.push(record);
        counts.set(category, (counts.get(category) ?? 0) + 1);
        const bucket = samples.get(category) ?? [];
        if (bucket.length < SAMPLE_SIZE) bucket.push(record);
        samples.set(category, bucket);

        if ((index + 1) % 100 === 0 || index + 1 === files.length) {
            const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
            log(`  ${index + 1}/${files.length} 首（${elapsed}s）`);
        }
    }

    log('');
    log('=== 分类汇总 ===');
    for (const [category, count] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
        log(`${String(count).padStart(5)}  ${CATEGORY_LABEL[category] ?? category}`);
    }

    const problems = ['file-has-db-empty', 'db-flags-without-body', 'db-has-file-empty', 'parse-failed', 'db-missing-row'];
    for (const category of problems) {
        const bucket = samples.get(category);
        if (!bucket?.length) continue;
        log('');
        log(`--- ${CATEGORY_LABEL[category]}（前 ${bucket.length} 个）---`);
        for (const record of bucket) {
            const db = record.db
                ? `db[local=${record.db.hasLocalLyrics}/${record.db.localBodyChars} embedded=${record.db.hasEmbeddedLyrics}/${record.db.embeddedBodyChars} src=${record.db.lyricsSource ?? '-'}]`
                : 'db[无此行]';
            log(`  ${record.relativePath}`);
            log(`    ${db} file[embedded=${record.embeddedChars} lrc=${record.sidecar ?? '-'}]${record.parseError ? ` error=${record.parseError}` : ''}`);
        }
    }

    fs.mkdirSync(path.dirname(JSON_OUT), { recursive: true });
    fs.writeFileSync(JSON_OUT, JSON.stringify({
        generatedAt: new Date().toISOString(),
        root: ROOT,
        backup: zipPath,
        dbRows: songs.length,
        scanned: rows.length,
        counts: Object.fromEntries(counts),
        rows,
    }, null, 2));

    const header = ['relativePath', 'category', 'embeddedChars', 'sidecar', 'dbTitle', 'dbLocal', 'dbLocalChars', 'dbEmbedded', 'dbEmbeddedChars', 'dbSource', 'parseError'];
    const csv = [header.join(',')];
    for (const record of rows) {
        csv.push([
            record.relativePath,
            record.category,
            record.embeddedChars,
            record.sidecar ?? '',
            record.db?.title ?? '',
            record.db?.hasLocalLyrics ?? '',
            record.db?.localBodyChars ?? '',
            record.db?.hasEmbeddedLyrics ?? '',
            record.db?.embeddedBodyChars ?? '',
            record.db?.lyricsSource ?? '',
            record.parseError ?? '',
        ].map((value) => `"${String(value).replace(/"/g, '""')}"`).join(','));
    }
    fs.writeFileSync(CSV_OUT, csv.join('\n'));

    log('');
    log(`明细已写入 ${JSON_OUT}`);
    log(`          ${CSV_OUT}`);
}

main().catch((error) => {
    log(`脚本失败: ${error?.stack ?? error}`);
    process.exitCode = 1;
});
