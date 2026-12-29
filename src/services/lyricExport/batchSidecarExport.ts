import type { ExportableLyric, LyricExportFormat } from './types';
import { LYRIC_EXPORT_EXTENSIONS, buildLyricFileContent } from './lyricExportFiles';
import { deriveLyricSidecarTarget, isLyricSidecarExtension, probeLocalLyricSidecar, writeLocalLyricSidecar } from '../lyrics/lyricsLibraryWrite';
import type { LyricFileContentOptions } from './lyricExportFiles';
import type { AmllWriteFailureCode, LyricSidecarDeps, LyricSidecarExtension } from '../lyrics/lyricsLibraryWrite';
import type { LocalSong } from '../../types';

// src/services/lyricExport/batchSidecarExport.ts
// Writes selected export entries as sidecars next to their audio (same directory, same base name).

export interface SidecarExportTarget {
    songId: string;
    songKey: string;
    songTitle: string;
    format: LyricExportFormat;
    ext: LyricSidecarExtension;
    fileName: string;
    relativePath: string;
    targetPath: string;
    rootFolderName: string;
    content: string;
}

export interface SidecarExportPlanFailure {
    songId: string;
    songKey: string;
    title: string;
    format: LyricExportFormat;
    reason: string;
}

export interface SidecarExportDuplicate {
    songId: string;
    songKey: string;
    songTitle: string;
    format: LyricExportFormat;
    targetPath: string;
    keptSongId: string;
}

export interface SidecarExportPlan {
    targets: SidecarExportTarget[];
    duplicates: SidecarExportDuplicate[];
    failures: SidecarExportPlanFailure[];
}

export const sidecarTargetKey = (songId: string, ext: LyricSidecarExtension): string => `${songId}\u0000${ext}`;

export const buildSidecarExportPlan = (
    entries: readonly ExportableLyric[],
    songsById: ReadonlyMap<string, LocalSong>,
    formats: readonly LyricExportFormat[],
    options: LyricFileContentOptions,
): SidecarExportPlan => {
    const targets: SidecarExportTarget[] = [];
    const duplicates: SidecarExportDuplicate[] = [];
    const failures: SidecarExportPlanFailure[] = [];
    const seenPaths = new Map<string, string>();
    const seenSongFormats = new Set<string>();

    for (const entry of entries) {
        const songId = entry.localSongId;
        const title = entry.song.title || songId || entry.songKey;
        const song = songId ? songsById.get(songId) : undefined;
        for (const format of formats) {
            if (!songId || !song) {
                failures.push({ songId: songId ?? '', songKey: entry.songKey, title, format, reason: 'missing-song' });
                continue;
            }
            const ext = LYRIC_EXPORT_EXTENSIONS[format];
            if (!isLyricSidecarExtension(ext)) {
                failures.push({ songId, songKey: entry.songKey, title, format, reason: 'unsupported-format' });
                continue;
            }
            const target = deriveLyricSidecarTarget(song, ext);
            if (!target) {
                failures.push({ songId, songKey: entry.songKey, title, format, reason: 'missing-target' });
                continue;
            }
            const pathKey = target.targetPath.toLowerCase();
            const keptSongId = seenPaths.get(pathKey);
            if (keptSongId !== undefined) {
                duplicates.push({
                    songId,
                    songKey: entry.songKey,
                    songTitle: title,
                    format,
                    targetPath: target.targetPath,
                    keptSongId,
                });
                continue;
            }
            const songFormatKey = `${songId}\u0000${format}`;
            if (seenSongFormats.has(songFormatKey)) continue;
            seenSongFormats.add(songFormatKey);
            let content: string;
            try {
                content = buildLyricFileContent(entry, format, options);
            } catch (error) {
                failures.push({
                    songId,
                    songKey: entry.songKey,
                    title,
                    format,
                    reason: error instanceof Error && error.message ? error.message : 'serialize-failed',
                });
                continue;
            }
            if (!content.trim()) {
                failures.push({ songId, songKey: entry.songKey, title, format, reason: 'empty-content' });
                continue;
            }
            seenPaths.set(pathKey, songId);
            targets.push({
                songId,
                songKey: entry.songKey,
                songTitle: title,
                format,
                ext,
                fileName: target.fileName,
                relativePath: target.relativePath,
                targetPath: target.targetPath,
                rootFolderName: target.rootFolderName,
                content,
            });
        }
    }
    return { targets, duplicates, failures };
};

export interface SidecarProbeFailure {
    target: SidecarExportTarget;
    code: AmllWriteFailureCode;
    message?: string;
}

export interface SidecarProbeResult {
    /** Keys (`sidecarTargetKey`) whose target file already exists. */
    existingKeys: Set<string>;
    failures: SidecarProbeFailure[];
    cancelled: boolean;
    done: number;
    total: number;
}

export const probeSidecarExport = async (
    plan: SidecarExportPlan,
    deps?: LyricSidecarDeps,
    signal?: AbortSignal,
    onProgress?: (done: number, total: number) => void,
): Promise<SidecarProbeResult> => {
    const existingKeys = new Set<string>();
    const failures: SidecarProbeFailure[] = [];
    let done = 0;
    let cancelled = false;
    for (const target of plan.targets) {
        if (signal?.aborted) {
            cancelled = true;
            break;
        }
        const probe = await probeLocalLyricSidecar({ songId: target.songId, ext: target.ext }, deps);
        if (probe.ok) {
            if (probe.exists) existingKeys.add(sidecarTargetKey(target.songId, target.ext));
        } else {
            failures.push({
                target,
                code: probe.code,
                ...(probe.message ? { message: probe.message } : {}),
            });
        }
        done += 1;
        onProgress?.(done, plan.targets.length);
    }
    return { existingKeys, failures, cancelled, done, total: plan.targets.length };
};

export interface SidecarExportFailure {
    songId: string;
    targetPath?: string;
    code: AmllWriteFailureCode | 'probe';
    message?: string;
}

export interface SidecarExportProgress {
    phase: 'write' | 'resync' | 'done';
    done: number;
    total: number;
}

export interface SidecarExportSummary {
    created: number;
    overwritten: number;
    skippedExisting: number;
    skippedDuplicates: number;
    failed: number;
    failures: SidecarExportFailure[];
    resyncedFolders: string[];
    resyncFailures: Array<{ folderName: string; message?: string }>;
    cancelled: boolean;
    processed: number;
    total: number;
}

export interface RunSidecarExportOptions {
    overwriteExisting: boolean;
    probe?: SidecarProbeResult;
    deps?: LyricSidecarDeps;
    signal?: AbortSignal;
    onProgress?: (progress: SidecarExportProgress) => void;
}

/**
 * Execute a sidecar plan. Existing files are only overwritten when `overwriteExisting` is true.
 * Handles are cached by `probe` when supplied; resync runs once per affected root folder.
 */
export const runSidecarExport = async (
    plan: SidecarExportPlan,
    options: RunSidecarExportOptions,
): Promise<SidecarExportSummary> => {
    const summary: SidecarExportSummary = {
        created: 0,
        overwritten: 0,
        skippedExisting: 0,
        skippedDuplicates: plan.duplicates.length,
        failed: plan.failures.length,
        failures: plan.failures.map(failure => ({
            songId: failure.songId,
            code: 'write-failed' as const,
            message: failure.reason,
        })),
        resyncedFolders: [],
        resyncFailures: [],
        cancelled: false,
        processed: 0,
        total: plan.targets.length,
    };

    const probeFailureByKey = new Map<string, SidecarProbeFailure>();
    for (const failure of options.probe?.failures ?? []) {
        probeFailureByKey.set(sidecarTargetKey(failure.target.songId, failure.target.ext), failure);
    }
    const existingKeys = options.probe?.existingKeys;
    const writeDeps: LyricSidecarDeps = {
        ...options.deps,
        permissionCache: options.deps?.permissionCache ?? new WeakSet<FileSystemDirectoryHandle>(),
        // Resync once per root after the loop, not after every file in the same folder.
        resyncFolder: () => Promise.resolve(),
    };
    const usedRoots = new Set<string>();
    let nextTarget = 0;

    const processTarget = async (target: SidecarExportTarget): Promise<void> => {
        const key = sidecarTargetKey(target.songId, target.ext);
        const probeFailure = probeFailureByKey.get(key);
        if (probeFailure) {
            summary.failed += 1;
            summary.failures.push({
                songId: target.songId,
                targetPath: target.targetPath,
                code: probeFailure.code,
                ...(probeFailure.message ? { message: probeFailure.message } : {}),
            });
            summary.processed += 1;
            options.onProgress?.({ phase: 'write', done: summary.processed, total: summary.total });
            return;
        }
        if (!options.overwriteExisting && existingKeys?.has(key)) {
            summary.skippedExisting += 1;
            summary.processed += 1;
            options.onProgress?.({ phase: 'write', done: summary.processed, total: summary.total });
            return;
        }
        const written = await writeLocalLyricSidecar({
            songId: target.songId,
            ext: target.ext,
            content: target.content,
            overwrite: options.overwriteExisting,
        }, writeDeps);
        if (written.ok) {
            if (written.created) summary.created += 1;
            else summary.overwritten += 1;
            usedRoots.add(target.rootFolderName);
        } else if (written.code === 'overwrite-needed') {
            summary.skippedExisting += 1;
        } else {
            summary.failed += 1;
            summary.failures.push({
                songId: target.songId,
                code: written.code,
                ...(written.targetPath ? { targetPath: written.targetPath } : {}),
                ...(written.message ? { message: written.message } : {}),
            });
        }
        summary.processed += 1;
        options.onProgress?.({ phase: 'write', done: summary.processed, total: summary.total });
    };

    const worker = async () => {
        while (nextTarget < plan.targets.length) {
            if (options.signal?.aborted) {
                summary.cancelled = true;
                return;
            }
            const target = plan.targets[nextTarget];
            nextTarget += 1;
            await processTarget(target);
        }
    };
    await Promise.all(Array.from(
        { length: Math.min(2, plan.targets.length) },
        () => worker(),
    ));

    const resolveResync = options.deps?.resyncFolder
        ?? (await import('../localMusicService')).resyncFolder;
    const roots = [...usedRoots];
    let resyncDone = 0;
    for (const rootFolderName of roots) {
        try {
            await resolveResync(rootFolderName, { announceUnavailable: false });
            summary.resyncedFolders.push(rootFolderName);
        } catch (error) {
            summary.resyncFailures.push({
                folderName: rootFolderName,
                ...(error instanceof Error && error.message ? { message: error.message } : {}),
            });
        }
        resyncDone += 1;
        options.onProgress?.({ phase: 'resync', done: resyncDone, total: roots.length });
    }
    options.onProgress?.({ phase: 'done', done: summary.processed, total: summary.total });
    return summary;
};
