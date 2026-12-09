import type { LocalSong, LyricData } from '../../types';
import { getLocalSong, saveLocalSong } from '../db';
import { readSongLyricsFromDisk } from '../localMusicService';
import { deriveLyricsProvenance } from '../../utils/lyrics/lyricsStatus';
import { LOCAL_MUSIC_UPDATED_EVENT } from '../localMusicService';
import { LyricParserFactory } from '../../utils/lyrics/LyricParserFactory';
import { applySidecarToLibraryRecord } from './sidecarIngest';
import {
    describeLyricsSheet,
    lyricsQualityIssues,
    sameLyricsContent,
    NO_SHEET_FACTS,
    TIER_RANK,
    type LyricsQualityIssue,
    type LyricsSheetFacts,
} from './lyricsQuality';

// src/services/lyrics/lyricsRebuild.ts
// One pass over the whole library: for every song, read its external candidates (the embedded tag
// and the sidecar file) and the copy that actually plays (the library slot), then say what would
// happen if the external copy replaced the library one.
//
// The matrix is the product: "direct" writes only when the external copy is at least as good,
// "decide" is everything that would lose something (a tier, lines, timed lines, a translation), and
// "same" is the idempotent case that must stay quiet so a second run does not rewrite the library.
//
// Disk reads are the expensive part, so the scan caches rows per song and keeps the raw text of both
// sides for the preview. Writing is deliberately dumb: the caller passes the rows it showed, and
// each one is written without a second classification.

export type LyricsRebuildVerdict = 'direct' | 'decide' | 'same' | 'unreadable';

export type LyricsRebuildCandidateKind = 'sidecar' | 'embedded';

export interface LyricsRebuildPreview {
    current: string;
    next: string;
}

export interface LyricsRebuildRow {
    songId: string;
    title: string;
    artist: string;
    /** Which external file was chosen: the sidecar wins over the embedded tag. */
    candidate: LyricsRebuildCandidateKind | null;
    current: LyricsSheetFacts;
    next: LyricsSheetFacts;
    verdict: LyricsRebuildVerdict;
    issues: LyricsQualityIssue[];
    preview: LyricsRebuildPreview;
    error?: string;
}

export interface LyricsRebuildCounts {
    direct: number;
    decide: number;
    same: number;
    unreadable: number;
    noCandidate: number;
}

export interface LyricsRebuildScanSummary {
    rows: LyricsRebuildRow[];
    counts: LyricsRebuildCounts;
    total: number;
    cancelled: boolean;
}

export interface LyricsRebuildScanOptions {
    onProgress?: (done: number, total: number) => void;
    signal?: { aborted: boolean };
    /** Skip the per-song cache after a write. */
    force?: boolean;
}

export interface LyricsRebuildApplyResult {
    written: number;
    failed: number;
    errors: Array<{ songId: string; title: string; message: string }>;
}

const isText = (value: string | null | undefined): value is string => typeof value === 'string' && value.trim() !== '';

/** Parse one sheet for facts. A parse failure is not fatal: the raw text still yields line facts. */
const describeSheet = async (
    raw: {
        kind: LyricsRebuildCandidateKind | 'library';
        content: string;
        translation?: string;
        format?: LocalSong['localLyricsFormat'];
    },
): Promise<LyricsSheetFacts> => {
    try {
        const parsed: LyricData | null = raw.kind === 'embedded'
            ? await LyricParserFactory.parse({
                type: 'embedded',
                textContent: raw.content,
                translationContent: raw.translation,
            })
            : await LyricParserFactory.parse({
                type: 'local',
                lrcContent: raw.content,
                tLrcContent: raw.translation,
                formatHint: raw.format,
            });
        return describeLyricsSheet(parsed, raw.content);
    } catch (error) {
        console.warn('[LyricsRebuild] could not parse a lyric sheet', error);
        return describeLyricsSheet(null, raw.content);
    }
};

/**
 * The rule table. `issues` is computed for every pair so the panel can explain a decision even when
 * the verdict is "direct"; only non-empty issues push a pair into "decide".
 */
const classifyRow = (
    song: LocalSong,
    current: LyricsSheetFacts,
    next: LyricsSheetFacts,
): { verdict: LyricsRebuildVerdict; issues: LyricsQualityIssue[] } => {
    const issues = lyricsQualityIssues(current, next);
    if (next.tier === 'none') return { verdict: 'unreadable', issues };
    if (sameLyricsContent(current, next) && current.tier === next.tier) {
        return { verdict: 'same', issues };
    }
    // Nothing plays yet: any readable external copy is an upgrade, no comparison needed. A plain
    // library copy still goes through the checks below — "plain → plain" is exactly the case where
    // a sheet can lose most of its lines while keeping the same tier.
    if (current.tier === 'none') return { verdict: 'direct', issues };
    // Both sides are word-by-word: an app-made sheet is the listener's work and needs a decision;
    // an external sheet can simply be replaced by a newer external sheet.
    // 旧记录的 `localLyricsProvenance` 是空的，只看字段会漏掉老的本应用逐字稿；`deriveLyricsProvenance`
    // 会按 origin 与 folia 文档签名把它们认回来。
    if (next.tier === 'word' && current.tier === 'word' && deriveLyricsProvenance(song) === 'app') {
        return { verdict: 'decide', issues: issues.length > 0 ? issues : ['downgrade'] };
    }
    if (TIER_RANK[next.tier] > TIER_RANK[current.tier]) return { verdict: 'direct', issues };
    return { verdict: issues.length > 0 ? 'decide' : 'direct', issues };
};

const rowCache = new Map<string, { stamp: string; row: LyricsRebuildRow }>();

const cacheStamp = (song: LocalSong): string => [
    song.localLyricsContent?.length ?? 0,
    song.localTranslationLyricsContent?.length ?? 0,
    song.localLyricsGranularity ?? '',
    song.localLyricsProvenance ?? '',
    song.localSidecarLyricsContent?.length ?? 0,
    song.embeddedLyricsContent?.length ?? 0,
].join(':');

const buildRow = async (song: LocalSong): Promise<LyricsRebuildRow> => {
    // The list entry comes from `getLocalSongs()` — a summary whose lyric payloads have been
    // stripped for the first paint. Classifying it would read "the library has no lyrics" on every
    // song and turn every external copy into a default-checked "direct" overwrite, so the facts
    // must come from the full record.
    const fullSong = (await getLocalSong(song.id)) ?? song;

    const current = await describeSheet({
        kind: 'library',
        content: fullSong.localLyricsContent ?? '',
        translation: fullSong.localTranslationLyricsContent,
        format: fullSong.localLyricsFormat,
    });

    let candidate: LyricsRebuildCandidateKind | null = null;
    let next = NO_SHEET_FACTS;
    let error: string | undefined;

    // The disk is the truth for external copies; the scan mirrors are only a fallback for songs
    // whose file handle is gone (a moved folder still has its old mirror).
    let disk: Awaited<ReturnType<typeof readSongLyricsFromDisk>> = null;
    try {
        disk = await readSongLyricsFromDisk(song.id);
    } catch (readError) {
        error = readError instanceof Error ? readError.message : String(readError);
    }

    const sidecarContent = disk && isText(disk.sidecarLyrics) ? disk.sidecarLyrics : fullSong.localSidecarLyricsContent;
    const embeddedContent = disk && isText(disk.embeddedLyrics) ? disk.embeddedLyrics : fullSong.embeddedLyricsContent;

    // The sidecar wins when both exist, but a sidecar that parses to nothing must not hide a
    // readable embedded tag: a broken sidecar is a reason to fall back, not a reason to skip.
    let sidecarFacts: LyricsSheetFacts | null = null;
    if (isText(sidecarContent)) {
        sidecarFacts = await describeSheet({
            kind: 'sidecar',
            content: sidecarContent,
            translation: disk?.sidecarTranslation,
            format: fullSong.localSidecarLyricsFormat,
        });
    }

    if (sidecarFacts && sidecarFacts.tier !== 'none') {
        candidate = 'sidecar';
        next = sidecarFacts;
    } else if (isText(embeddedContent)) {
        candidate = 'embedded';
        next = await describeSheet({
            kind: 'embedded',
            content: embeddedContent,
            translation: disk?.embeddedTranslation,
        });
    }

    const { verdict, issues } = candidate === null
        ? { verdict: 'unreadable' as LyricsRebuildVerdict, issues: [] as LyricsQualityIssue[] }
        : classifyRow(fullSong, current, next);

    return {
        songId: song.id,
        title: song.title,
        artist: song.importedMetadata.artistNames.join(', '),
        candidate,
        current,
        next,
        verdict: error !== undefined && next.tier === 'none' ? 'unreadable' : verdict,
        issues,
        preview: { current: current.text, next: next.text },
        error,
    };
};

const countRows = (rows: LyricsRebuildRow[]): LyricsRebuildCounts => rows.reduce<LyricsRebuildCounts>((counts, row) => {
    if (row.candidate === null) counts.noCandidate += 1;
    else if (row.verdict === 'direct') counts.direct += 1;
    else if (row.verdict === 'decide') counts.decide += 1;
    else if (row.verdict === 'same') counts.same += 1;
    else counts.unreadable += 1;
    return counts;
}, { direct: 0, decide: 0, same: 0, unreadable: 0, noCandidate: 0 });

/** Read the whole library and classify it. Progress is per song; cancel returns what was scanned. */
export const scanLyricsRebuild = async (
    songs: LocalSong[],
    options: LyricsRebuildScanOptions = {},
): Promise<LyricsRebuildScanSummary> => {
    const rows: LyricsRebuildRow[] = [];
    const total = songs.length;
    let cancelled = false;
    let noCandidate = 0;

    for (let index = 0; index < songs.length; index += 1) {
        if (options.signal?.aborted) {
            cancelled = true;
            break;
        }
        const song = songs[index];
        const stamp = cacheStamp(song);
        const cached = options.force ? undefined : rowCache.get(song.id);
        // A song with nothing external has no decision to present; the panel must not list it as an
        // "unreadable candidate" (that is the normal case for most of a library).
        if (cached && cached.stamp === stamp) {
            if (cached.row.candidate !== null) rows.push(cached.row);
            else noCandidate += 1;
        } else {
            const row = await buildRow(song);
            rowCache.set(song.id, { stamp, row });
            if (row.candidate !== null) rows.push(row);
            else noCandidate += 1;
        }
        options.onProgress?.(index + 1, total);
    }

    return { rows, counts: { ...countRows(rows), noCandidate }, total, cancelled };
};

/** Forget one song's cached row after its library record changed. */
export const invalidateLyricsRebuildRow = (songId: string): void => {
    rowCache.delete(songId);
};

/**
 * Write the rows the listener confirmed. No second classification: the preview they saw is the
 * content written. The old translation is cleared by the shared writer (it belonged to the old text).
 */
export const applyLyricsRebuild = async (rows: LyricsRebuildRow[]): Promise<LyricsRebuildApplyResult> => {
    const result: LyricsRebuildApplyResult = { written: 0, failed: 0, errors: [] };
    for (const row of rows) {
        if (row.next.tier === 'none' || !isText(row.next.text)) {
            result.failed += 1;
            result.errors.push({ songId: row.songId, title: row.title, message: 'empty-sheet' });
            continue;
        }
        try {
            const song = await getLocalSong(row.songId);
            if (!song) throw new Error('song-not-found');
            const granularity = row.next.tier === 'word' ? 'word' : row.next.tier === 'line' ? 'line' : null;
            const nextSong = applySidecarToLibraryRecord(
                song,
                { localSidecarLyricsContent: row.next.text },
                { granularity, provenance: 'external', lines: row.next.lines },
            );
            await saveLocalSong(nextSong);
            invalidateLyricsRebuildRow(row.songId);
            result.written += 1;
        } catch (error) {
            result.failed += 1;
            result.errors.push({
                songId: row.songId,
                title: row.title,
                message: error instanceof Error ? error.message : String(error),
            });
        }
    }
    if (result.written > 0) {
        window.dispatchEvent(new CustomEvent(LOCAL_MUSIC_UPDATED_EVENT));
    }
    return result;
};

/** Songs that are likely to have an external copy; used by callers that want a cheap first pass. */
export const hasExternalLyricsHint = (song: LocalSong): boolean => (
    isText(song.localSidecarLyricsContent) || isText(song.embeddedLyricsContent)
);
