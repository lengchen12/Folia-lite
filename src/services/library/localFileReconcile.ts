// src/services/library/localFileReconcile.ts
// Read-only reconciliation between the audio files on disk (under every imported root) and the
// `local_music` rows. It never writes user files, never deletes rows and never edits the database:
// the result is a report for the 「文件对账」 view (see docs/plans/song-match-optimization.md §5.4).
//
// The comparison half (`compareReconciledFiles`) is pure and unit-tested; the scan half reuses the
// same rules as the library scanner (`isKnownAudioFile`, `.foliaignore` matchers, snapshot
// ignored folders) and only enumerates directory/file handles.

import { isKnownAudioFile } from '../formatSupport';
import {
    createFoliaIgnoreMatcher,
    findFoliaIgnoreRuleDecision,
    isIgnoredByFoliaMatchers,
    type FoliaIgnoreMatcher,
} from '../../utils/foliaIgnore';

/** One audio file seen on disk, keyed by the same `root/relative/path` shape as `LocalSong.filePath`. */
export interface RootFileReconcileInfo {
    rootFolderName: string;
    /** Full path including the root folder name, e.g. `Music/Album/Song.flac`. */
    filePath: string;
    fileName: string;
    fileSize: number;
    lastModified: number;
}

/** Why a known audio file on disk is invisible to the library scan. */
export type IgnoredFileReason =
    | {
        kind: 'foliaignore';
        /** Directory containing the deciding `.foliaignore`, relative to the root ('' for the root). */
        sourceDirectory: string;
        /** 1-based line number in that `.foliaignore`. */
        ruleLine: number;
        /** Rule text as written in the file. */
        ruleText: string;
        /** True when this file sits under a directory that the rule ignored, not matched itself. */
        viaDirectory: boolean;
    }
    | {
        kind: 'excluded-folder';
        /** Full folder path (including root) that was ignored by the library folder-ignore rule. */
        folderPath: string;
    };

export interface IgnoredRootFileInfo extends RootFileReconcileInfo {
    reason: IgnoredFileReason;
}

/** The fields of a `local_music` row the comparison needs. */
export interface ReconcileSongRow {
    id: string;
    filePath: string;
    fileName?: string;
    title?: string;
    availability?: string;
    hiddenByUser?: boolean;
    /** Present when a present→present merge left this row as a hidden placeholder. */
    mergedIntoId?: string;
}

export interface OrphanAudioFile extends RootFileReconcileInfo {
    /** How the disk file came to have no row. */
    explanation: 'not-in-database';
}

export interface MissingRowOnDisk {
    rowId: string;
    filePath: string;
    fileName: string;
    title?: string;
    hiddenByUser: boolean;
}

export interface StaleMissingRow {
    rowId: string;
    filePath: string;
    fileName: string;
    title?: string;
    hiddenByUser: boolean;
    file: RootFileReconcileInfo;
}

export interface MissingRowInIgnoredFile {
    rowId: string;
    filePath: string;
    fileName: string;
    title?: string;
    hiddenByUser: boolean;
    ignoredFile: IgnoredRootFileInfo;
}

export interface IgnoredFileReconcileEntry extends IgnoredRootFileInfo {
    /** A row (merged or not) that points at this path, if any. */
    rowId?: string;
    rowAvailability?: string;
    rowMerged?: boolean;
}

export interface MergedRowReconcileInfo {
    rowId: string;
    mergedIntoId: string;
    filePath: string;
    fileName: string;
    title?: string;
    availability?: string;
    hiddenByUser: boolean;
    /** Whether the file backing the merged placeholder is still on disk. */
    onDisk: boolean;
    /** Whether the backing file exists only under an ignore rule. */
    ignoredOnDisk: boolean;
}

export interface LocalFileReconcileResult {
    /** Known audio files on disk with no non-merged row and not backing a merged row. */
    orphanFiles: OrphanAudioFile[];
    /** Known audio files excluded by `.foliaignore` / excluded folders, with the deciding reason. */
    ignoredFiles: IgnoredFileReconcileEntry[];
    /** Missing rows whose file is neither visible nor ignored on disk. */
    missingRowsOnDisk: MissingRowOnDisk[];
    /** Rows still marked missing although their file is visible on disk (hidden rows included). */
    staleMissingRows: StaleMissingRow[];
    /** Missing rows whose file is on disk but excluded by an ignore rule. */
    missingRowsInIgnoredFiles: MissingRowInIgnoredFile[];
    /** `mergedIntoId` placeholder rows, listed separately instead of as orphans/missing/stale. */
    mergedRows: MergedRowReconcileInfo[];
    /** Roots that rows still reference but were not scanned (e.g. no persisted handle / permission). */
    unscannedRoots: string[];
    /** Scan-side unreadable paths handed back for explanation (not counted as missing). */
    unreadablePaths: string[];
    counts: {
        rootAudioFiles: number;
        orphanFiles: number;
        ignoredFiles: number;
        missingRowsOnDisk: number;
        staleMissingRows: number;
        mergedRows: number;
    };
}

export interface CompareReconciledFilesInput {
    rows: readonly ReconcileSongRow[];
    rootFiles: readonly RootFileReconcileInfo[];
    ignoredFiles: readonly IgnoredRootFileInfo[];
    /**
     * Roots that were actually scanned. When omitted every root is treated as scanned. When given,
     * missing rows under any other root are reported in `unscannedRoots` instead of as missing.
     */
    scannedRoots?: readonly string[];
    /** Unreadable directory/file paths from the scan; rows under them are not called missing. */
    unreadablePaths?: readonly string[];
}

const normalizePath = (value: string): string => value
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/');

const rootOfPath = (filePath: string): string => {
    const slashIndex = filePath.indexOf('/');
    return slashIndex === -1 ? '' : filePath.slice(0, slashIndex);
};

const compareText = (left: string, right: string): number => (
    left < right ? -1 : left > right ? 1 : 0
);

const isUnderAnyPath = (filePath: string, parents: readonly string[]): boolean => {
    for (const parent of parents) {
        if (filePath === parent || filePath.startsWith(`${parent}/`)) return true;
    }
    return false;
};

const fileNameOfPath = (filePath: string): string => {
    const slashIndex = filePath.lastIndexOf('/');
    return slashIndex === -1 ? filePath : filePath.slice(slashIndex + 1);
};

/**
 * Pure comparison of scanned disk files against rows. Multiple roots are merged into one path
 * space because `filePath` already carries the root name. Rows with `mergedIntoId` are taken out
 * of the orphan/missing/stale groups and returned in `mergedRows`; a merged row's backing file is
 * never reported as an orphan.
 */
export const compareReconciledFiles = ({
    rows,
    rootFiles,
    ignoredFiles,
    scannedRoots,
    unreadablePaths,
}: CompareReconciledFilesInput): LocalFileReconcileResult => {
    const normalizedUnreadablePaths = (unreadablePaths ?? []).map(normalizePath).filter(Boolean);
    const explicitScannedRoots = scannedRoots === undefined ? null : new Set(scannedRoots);

    const sortedRows = rows.slice().sort((left, right) => (
        compareText(normalizePath(left.filePath), normalizePath(right.filePath))
        || compareText(left.id, right.id)
    ));

    const nonMergedRowsByPath = new Map<string, ReconcileSongRow[]>();
    const mergedRowsByPath = new Map<string, ReconcileSongRow[]>();
    const allRowsByPath = new Map<string, ReconcileSongRow[]>();
    for (const row of sortedRows) {
        const path = normalizePath(row.filePath);
        const target = row.mergedIntoId
            ? mergedRowsByPath
            : nonMergedRowsByPath;
        const group = target.get(path);
        if (group) group.push(row);
        else target.set(path, [row]);
        const allGroup = allRowsByPath.get(path);
        if (allGroup) allGroup.push(row);
        else allRowsByPath.set(path, [row]);
    }

    const rootFileByPath = new Map<string, RootFileReconcileInfo>();
    for (const file of rootFiles) {
        const path = normalizePath(file.filePath);
        if (!rootFileByPath.has(path)) rootFileByPath.set(path, { ...file, filePath: path });
    }
    const ignoredByPath = new Map<string, IgnoredRootFileInfo>();
    for (const file of ignoredFiles) {
        const path = normalizePath(file.filePath);
        if (!ignoredByPath.has(path)) ignoredByPath.set(path, { ...file, filePath: path });
    }

    const orphanFiles: OrphanAudioFile[] = [];
    for (const file of rootFileByPath.values()) {
        if (nonMergedRowsByPath.has(file.filePath)) continue;
        if (mergedRowsByPath.has(file.filePath)) continue;
        orphanFiles.push({ ...file, explanation: 'not-in-database' });
    }
    orphanFiles.sort((left, right) => compareText(left.filePath, right.filePath));

    const ignoredFileEntries: IgnoredFileReconcileEntry[] = [];
    for (const file of ignoredByPath.values()) {
        const rowsAtPath = allRowsByPath.get(file.filePath) ?? [];
        const row = rowsAtPath.at(0);
        ignoredFileEntries.push({
            ...file,
            ...(row ? {
                rowId: row.id,
                rowAvailability: row.availability,
                rowMerged: Boolean(row.mergedIntoId),
            } : {}),
        });
    }
    ignoredFileEntries.sort((left, right) => compareText(left.filePath, right.filePath));

    const missingRowsOnDisk: MissingRowOnDisk[] = [];
    const staleMissingRows: StaleMissingRow[] = [];
    const missingRowsInIgnoredFiles: MissingRowInIgnoredFile[] = [];
    const mergedRows: MergedRowReconcileInfo[] = [];
    const unscannedRoots = new Set<string>();

    for (const row of sortedRows) {
        const path = normalizePath(row.filePath);
        const onDiskFile = rootFileByPath.get(path);
        const ignoredFile = ignoredByPath.get(path);

        if (row.mergedIntoId) {
            mergedRows.push({
                rowId: row.id,
                mergedIntoId: row.mergedIntoId,
                filePath: path,
                fileName: row.fileName ?? fileNameOfPath(path),
                ...(row.title !== undefined ? { title: row.title } : {}),
                ...(row.availability !== undefined ? { availability: row.availability } : {}),
                hiddenByUser: Boolean(row.hiddenByUser),
                onDisk: Boolean(onDiskFile),
                ignoredOnDisk: !onDiskFile && Boolean(ignoredFile),
            });
            continue;
        }

        if (row.availability !== 'missing') continue;

        const root = rootOfPath(path);
        if (explicitScannedRoots && root && !explicitScannedRoots.has(root)) {
            unscannedRoots.add(root);
            continue;
        }
        if (isUnderAnyPath(path, normalizedUnreadablePaths)) continue;

        const base = {
            rowId: row.id,
            filePath: path,
            fileName: row.fileName ?? fileNameOfPath(path),
            ...(row.title !== undefined ? { title: row.title } : {}),
            hiddenByUser: Boolean(row.hiddenByUser),
        };

        if (onDiskFile) {
            staleMissingRows.push({ ...base, file: onDiskFile });
        } else if (ignoredFile) {
            missingRowsInIgnoredFiles.push({ ...base, ignoredFile });
        } else {
            missingRowsOnDisk.push(base);
        }
    }

    return {
        orphanFiles,
        ignoredFiles: ignoredFileEntries,
        missingRowsOnDisk,
        staleMissingRows,
        missingRowsInIgnoredFiles,
        mergedRows,
        unscannedRoots: [...unscannedRoots].sort(compareText),
        unreadablePaths: normalizedUnreadablePaths,
        counts: {
            rootAudioFiles: rootFileByPath.size,
            orphanFiles: orphanFiles.length,
            ignoredFiles: ignoredFileEntries.length,
            missingRowsOnDisk: missingRowsOnDisk.length,
            staleMissingRows: staleMissingRows.length,
            mergedRows: mergedRows.length,
        },
    };
};

/** Result of scanning one imported root read-only. */
export interface RootAudioScanResult {
    rootFolderName: string;
    files: RootFileReconcileInfo[];
    ignoredFiles: IgnoredRootFileInfo[];
    unreadablePaths: string[];
    ignoreRuleCount: number;
}

export interface ScanRootAudioFilesOptions {
    /** Persisted `ignoredFolderPaths` of the root's snapshot (library folder-ignore rules). */
    ignoredFolderPaths?: readonly string[];
}

interface IgnoreSource {
    matcher: FoliaIgnoreMatcher;
    contents: string;
    baseDirectory: string;
    sourceDirectory: string;
}

const sortEntriesByName = (entries: FileSystemHandle[]): FileSystemHandle[] => (
    entries.sort((left, right) => left.name.localeCompare(right.name))
);

/**
 * Read-only walk of one root: lists audio files visible to the scanner and the audio files it
 * excludes, with the deciding `.foliaignore` rule / excluded folder. Follows the same traversal
 * rules as `localMusicService`'s snapshot builder (nested `.foliaignore`, skipped ignored folders),
 * but descends ignored folders only to report what they hide.
 */
export async function scanRootAudioFiles(
    rootFolderName: string,
    dirHandle: FileSystemDirectoryHandle,
    options: ScanRootAudioFilesOptions = {},
): Promise<RootAudioScanResult> {
    const files: RootFileReconcileInfo[] = [];
    const ignoredFiles: IgnoredRootFileInfo[] = [];
    const unreadablePaths: string[] = [];
    const ignoredFolderPaths = new Set((options.ignoredFolderPaths ?? []).map(normalizePath));
    let ignoreRuleCount = 0;

    const listEntries = async (handle: FileSystemDirectoryHandle, directoryPath: string): Promise<FileSystemHandle[] | null> => {
        const entries: FileSystemHandle[] = [];
        try {
            for await (const entry of handle.values()) {
                entries.push(entry);
            }
        } catch (error) {
            console.warn(`[LocalFileReconcile] Skip unreadable directory "${directoryPath}":`, error);
            unreadablePaths.push(directoryPath);
            return null;
        }
        return sortEntriesByName(entries);
    };

    const recordIgnoredFile = async (
        entry: FileSystemFileHandle,
        filePath: string,
        reason: IgnoredFileReason,
    ) => {
        try {
            const file = await entry.getFile();
            ignoredFiles.push({
                rootFolderName,
                filePath,
                fileName: entry.name,
                fileSize: file.size,
                lastModified: file.lastModified,
                reason,
            });
        } catch (error) {
            console.warn(`[LocalFileReconcile] Skip unreadable file "${filePath}":`, error);
            unreadablePaths.push(filePath);
        }
    };

    const collectIgnoredDirectory = async (
        handle: FileSystemDirectoryHandle,
        directoryPath: string,
        reason: IgnoredFileReason,
    ): Promise<void> => {
        const entries = await listEntries(handle, directoryPath);
        if (!entries) return;
        for (const entry of entries) {
            const entryPath = `${directoryPath}/${entry.name}`;
            if (entry.kind === 'directory') {
                await collectIgnoredDirectory(entry as FileSystemDirectoryHandle, entryPath, reason);
                continue;
            }
            if (!isKnownAudioFile(entry.name)) continue;
            await recordIgnoredFile(entry as FileSystemFileHandle, entryPath, reason);
        }
    };

    // Mirrors `isIgnoredByFoliaMatchers`: the last matcher with a decision (in source order) wins.
    const findIgnoreReason = (
        sources: readonly IgnoreSource[],
        importRelativePath: string,
        isDirectory: boolean,
    ): IgnoredFileReason | null => {
        for (let index = sources.length - 1; index >= 0; index -= 1) {
            const source = sources[index];
            const decision = findFoliaIgnoreRuleDecision(
                source.contents,
                source.baseDirectory,
                importRelativePath,
                isDirectory,
            );
            if (!decision) continue;
            if (!decision.ignored) return null;
            return {
                kind: 'foliaignore',
                sourceDirectory: source.sourceDirectory,
                ruleLine: decision.rule.line,
                ruleText: decision.rule.text,
                viaDirectory: false,
            };
        }
        return null;
    };

    const walk = async (
        handle: FileSystemDirectoryHandle,
        currentPath: string,
        inheritedSources: readonly IgnoreSource[],
    ): Promise<void> => {
        const directoryRelativePath = currentPath === rootFolderName
            ? ''
            : currentPath.slice(rootFolderName.length + 1);
        const entries = await listEntries(handle, currentPath);
        if (!entries) return;

        const sources = inheritedSources.slice();
        const ignoreEntry = entries.find(entry => entry.kind === 'file' && entry.name === '.foliaignore');
        if (ignoreEntry) {
            try {
                const file = await (ignoreEntry as FileSystemFileHandle).getFile();
                const contents = await file.text();
                const matcher = createFoliaIgnoreMatcher(contents, directoryRelativePath);
                ignoreRuleCount += matcher.ruleCount;
                if (matcher.ruleCount > 0) {
                    sources.push({
                        matcher,
                        contents,
                        baseDirectory: directoryRelativePath,
                        sourceDirectory: directoryRelativePath,
                    });
                }
            } catch (error) {
                console.warn(`[LocalFileReconcile] Failed to read .foliaignore in "${currentPath}":`, error);
            }
        }
        const matchers = sources.map(source => source.matcher);

        for (const entry of entries) {
            if (entry.kind === 'file' && entry.name === '.foliaignore') continue;
            const entryPath = `${currentPath}/${entry.name}`;
            const importRelativePath = entryPath.startsWith(`${rootFolderName}/`)
                ? entryPath.slice(rootFolderName.length + 1)
                : entryPath;
            const isDirectory = entry.kind === 'directory';

            if (isDirectory && ignoredFolderPaths.has(entryPath)) {
                await collectIgnoredDirectory(entry as FileSystemDirectoryHandle, entryPath, {
                    kind: 'excluded-folder',
                    folderPath: entryPath,
                });
                continue;
            }

            if (isIgnoredByFoliaMatchers(matchers, importRelativePath, isDirectory)) {
                const reason = findIgnoreReason(sources, importRelativePath, isDirectory);
                if (isDirectory) {
                    if (reason) {
                        const directoryReason: IgnoredFileReason = reason.kind === 'foliaignore'
                            ? { ...reason, viaDirectory: true }
                            : reason;
                        await collectIgnoredDirectory(entry as FileSystemDirectoryHandle, entryPath, directoryReason);
                    }
                    continue;
                }
                if (!isKnownAudioFile(entry.name)) continue;
                if (reason) {
                    await recordIgnoredFile(entry as FileSystemFileHandle, entryPath, reason);
                } else {
                    // Defensive: the matcher said ignored but no deciding rule was found.
                    await recordIgnoredFile(entry as FileSystemFileHandle, entryPath, {
                        kind: 'foliaignore',
                        sourceDirectory: '',
                        ruleLine: 0,
                        ruleText: '',
                        viaDirectory: false,
                    });
                }
                continue;
            }

            if (isDirectory) {
                await walk(entry as FileSystemDirectoryHandle, entryPath, sources);
                continue;
            }
            if (!isKnownAudioFile(entry.name)) continue;
            try {
                const file = await (entry as FileSystemFileHandle).getFile();
                files.push({
                    rootFolderName,
                    filePath: entryPath,
                    fileName: entry.name,
                    fileSize: file.size,
                    lastModified: file.lastModified,
                });
            } catch (error) {
                console.warn(`[LocalFileReconcile] Skip unreadable file "${entryPath}":`, error);
                unreadablePaths.push(entryPath);
            }
        }
    };

    await walk(dirHandle, rootFolderName, []);
    files.sort((left, right) => compareText(left.filePath, right.filePath));
    ignoredFiles.sort((left, right) => compareText(left.filePath, right.filePath));

    return { rootFolderName, files, ignoredFiles, unreadablePaths, ignoreRuleCount };
}

/**
 * Read-only list of the visible audio files under one imported root. `rootFolderName` must be keyed
 * in `getDirHandles()` unless a handle is passed explicitly.
 */
export async function listRootAudioFiles(
    rootFolderName: string,
    dirHandle?: FileSystemDirectoryHandle,
): Promise<RootFileReconcileInfo[]> {
    let handle = dirHandle;
    if (!handle) {
        const { getDirHandles } = await import('../db');
        const handles = await getDirHandles();
        handle = (handles as Record<string, FileSystemDirectoryHandle | undefined>)[rootFolderName];
        if (!handle) {
            throw new Error(`[LocalFileReconcile] No directory handle for root "${rootFolderName}".`);
        }
    }
    const scan = await scanRootAudioFiles(rootFolderName, handle);
    return scan.files;
}

/** Scan every imported root read-only, including its ignored files. */
export async function scanAllRootAudioFiles(): Promise<RootAudioScanResult[]> {
    const { getDirHandles, getLocalLibrarySnapshot } = await import('../db');
    const handles = await getDirHandles();
    const results: RootAudioScanResult[] = [];
    for (const [rootFolderName, dirHandle] of Object.entries(handles)) {
        let ignoredFolderPaths: string[] = [];
        try {
            ignoredFolderPaths = (await getLocalLibrarySnapshot(rootFolderName))?.ignoredFolderPaths ?? [];
        } catch (error) {
            console.warn(`[LocalFileReconcile] Failed to read snapshot ignored folders for "${rootFolderName}":`, error);
        }
        results.push(await scanRootAudioFiles(rootFolderName, dirHandle, { ignoredFolderPaths }));
    }
    return results.sort((left, right) => compareText(left.rootFolderName, right.rootFolderName));
}

/**
 * Read-only full reconciliation over all imported roots and all rows (including missing/merged).
 * Never writes to the database or the file system.
 */
export async function reconcileLocalFiles(options: {
    rows?: readonly ReconcileSongRow[];
} = {}): Promise<LocalFileReconcileResult> {
    const { getLocalSongs } = await import('../db');
    const rows = options.rows ?? await getLocalSongs({ includeMissing: true });
    const scans = await scanAllRootAudioFiles();
    return compareReconciledFiles({
        rows,
        rootFiles: scans.flatMap(scan => scan.files),
        ignoredFiles: scans.flatMap(scan => scan.ignoredFiles),
        scannedRoots: scans.map(scan => scan.rootFolderName),
        unreadablePaths: scans.flatMap(scan => scan.unreadablePaths),
    });
}
