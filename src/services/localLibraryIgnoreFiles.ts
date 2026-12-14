// src/services/localLibraryIgnoreFiles.ts
// The .foliaignore file of a library root, as the settings page reads, previews and writes it.
//
// The library scan already reads these files (localMusicService, loadFoliaIgnoreMatcher) and this
// module does not touch that path: it reads and writes the text of one root's file, and works out
// what that text would do to the songs already in the library, so the page can say how many songs
// a save would take out of the library before it saves.
//
// Writing goes through the File System Access handles the library keeps (db.ts, local_dir_handles),
// the same route the rest of the renderer uses, so no IPC is added for it.

import { folderRootFor } from './localFolderRoots';
import { getDirHandles, getLocalSongs } from './db';
import {
    createFoliaIgnoreMatcher,
    describeFoliaIgnoreRules,
    type FoliaIgnoreMatcher,
    type FoliaIgnoreRuleDescription,
} from '../utils/foliaIgnore';

export const IGNORE_FILE_NAME = '.foliaignore';

/** Why a read or a write of an ignore file did not happen; the page turns this into a message. */
export type IgnoreFileFailure = 'permission' | 'busy' | 'readonly' | 'missing' | 'unknown';

export class IgnoreFileError extends Error {
    readonly code: IgnoreFileFailure;

    constructor(code: IgnoreFileFailure) {
        super(`ignore file: ${code}`);
        this.name = 'IgnoreFileError';
        this.code = code;
    }
}

/** The renderer gets a DOMException from File System Access, not an errno; this is its name. */
export const ignoreFailureOf = (error: unknown): IgnoreFileFailure => {
    const name = (error as { name?: unknown } | null)?.name;
    switch (name) {
        case 'NotAllowedError':
        case 'SecurityError':
            return 'permission';
        case 'NoModificationAllowedError':
        case 'InvalidStateError':
            return 'busy';
        case 'NotReadableError':
        case 'TypeMismatchError':
            return 'readonly';
        case 'NotFoundError':
            return 'missing';
        default:
            return 'unknown';
    }
};

/** One root that has (or could have) an ignore file, for the list on the page. */
export type IgnoreRootEntry = {
    rootFolderName: string;
    /** The disk path this app remembered for the root, when it remembers one. */
    rootPath: string | null;
    /** Whether a .foliaignore file is already there. */
    exists: boolean;
    ruleCount: number;
    /** Set when the file could not be read; the page still lists the root so it can be fixed. */
    failure?: IgnoreFileFailure;
};

/** What is on disk right now: the text and the rules it parses to. */
export type IgnoreFileContent = {
    rootFolderName: string;
    /** false when the root has no .foliaignore yet (text is then empty). */
    exists: boolean;
    text: string;
    rules: FoliaIgnoreRuleDescription[];
};

/** What a text would do: the rules it parses to and how many songs it would take out. */
export type IgnorePreview = {
    rules: FoliaIgnoreRuleDescription[];
    ruleCount: number;
    /** Songs now in the library that this text ignores; 0 means a save changes nothing here. */
    removed: number;
};

/** The part of a song the budget needs: its path relative to the library. */
export type IgnoreSongSnapshot = { filePath: string };

export type IgnoreFilesDeps = {
    getDirHandles: () => Promise<Record<string, FileSystemDirectoryHandle>>;
    getLocalSongs: () => Promise<readonly IgnoreSongSnapshot[]>;
    folderRootFor: (rootFolderName: string) => string | null;
};

const defaultDeps: IgnoreFilesDeps = {
    getDirHandles,
    getLocalSongs: async () => getLocalSongs(),
    folderRootFor,
};

const normalize = (value: string) => value.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

/**
 * A song's path inside a root, or null when the song is not under that root.
 *
 * A library path keeps the root's folder name in front (`歌曲/柏松/a.flac`) and the scan strips it
 * before matching ignore rules, so the budget does the same.
 */
export const relativePathUnderRoot = (filePath: string, rootFolderName: string): string | null => {
    const path = normalize(filePath);
    const root = normalize(rootFolderName);
    if (!path || !root) return null;
    if (path === root) return null;
    return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : null;
};

/**
 * Whether the library scan would skip this path, judged the way the walk judges it.
 *
 * A directory rule only matches when the entry being visited is a directory (foliaIgnore), and the
 * scan prunes an ignored directory without ever visiting what is under it. So a file under an
 * ignored directory is out because its directory was, and a rule that takes a file back cannot dig
 * it out of an ignored directory.
 */
export const isIgnoredByScan = (relativePath: string, matcher: FoliaIgnoreMatcher): boolean => {
    const segments = relativePath.split('/').filter(Boolean);
    for (let depth = 1; depth < segments.length; depth += 1) {
        if (matcher.isIgnored(segments.slice(0, depth).join('/'), true)) return true;
    }
    return matcher.isIgnored(relativePath, false);
};

/** Songs of the library that the matcher would ignore, i.e. the ones a save would take out. */
export const countIgnoredSongs = (
    songs: readonly IgnoreSongSnapshot[],
    rootFolderName: string,
    matcher: FoliaIgnoreMatcher,
): number => {
    let removed = 0;
    for (const song of songs) {
        const relativePath = relativePathUnderRoot(song.filePath, rootFolderName);
        if (relativePath && isIgnoredByScan(relativePath, matcher)) removed += 1;
    }
    return removed;
};

/** The budget of a text against the songs already in the library. Pure: no disk, no scan. */
export const planIgnorePreview = (
    text: string,
    songs: readonly IgnoreSongSnapshot[],
    rootFolderName: string,
): IgnorePreview => {
    const rules = describeFoliaIgnoreRules(text);
    const matcher = createFoliaIgnoreMatcher(text);
    return { rules, ruleCount: rules.length, removed: countIgnoredSongs(songs, rootFolderName, matcher) };
};

/** Whether a root sits inside a directory another root's ignore file takes out. */
export const rootIsIgnoredBy = (
    rootFolderName: string,
    ancestorRootName: string,
    ancestorText: string,
): boolean => {
    const relativePath = relativePathUnderRoot(rootFolderName, ancestorRootName);
    if (!relativePath) return false;
    return createFoliaIgnoreMatcher(ancestorText).isIgnored(relativePath, true);
};

/**
 * The same text with one rule line taken out; comments and blank lines stay where they were.
 * A rule is named by the line number describeFoliaIgnoreRules reported.
 */
export const removeIgnoreRuleFromText = (text: string, line: number): string => {
    const crlf = text.includes('\r\n');
    const lines = text.split(/\r?\n/);
    if (line < 1 || line > lines.length) return text;
    lines.splice(line - 1, 1);
    return lines.join(crlf ? '\r\n' : '\n');
};

const isNotFound = (error: unknown): boolean => (error as { name?: unknown } | null)?.name === 'NotFoundError';

const rootHandleOf = async (deps: IgnoreFilesDeps, rootFolderName: string): Promise<FileSystemDirectoryHandle> => {
    const handles = await deps.getDirHandles();
    const handle = (handles as Record<string, FileSystemDirectoryHandle | undefined>)[rootFolderName];
    if (!handle) throw new IgnoreFileError('missing');
    return handle;
};

const readTextOf = async (rootFolderName: string, deps: IgnoreFilesDeps): Promise<{ exists: boolean; text: string }> => {
    const handle = await rootHandleOf(deps, rootFolderName);
    let fileHandle: FileSystemFileHandle;
    try {
        fileHandle = await handle.getFileHandle(IGNORE_FILE_NAME);
    } catch (error) {
        if (isNotFound(error)) return { exists: false, text: '' };
        throw new IgnoreFileError(ignoreFailureOf(error));
    }
    try {
        const file = await fileHandle.getFile();
        return { exists: true, text: await file.text() };
    } catch (error) {
        throw new IgnoreFileError(ignoreFailureOf(error));
    }
};

/** Read the root's .foliaignore from disk; a root without one reads as an empty file. */
export const readIgnoreFile = async (
    rootFolderName: string,
    deps: IgnoreFilesDeps = defaultDeps,
): Promise<IgnoreFileContent> => {
    const { exists, text } = await readTextOf(rootFolderName, deps);
    return { rootFolderName, exists, text, rules: describeFoliaIgnoreRules(text) };
};

/** Write the whole text of the root's .foliaignore, creating the file when it is not there. */
export const writeIgnoreFile = async (
    rootFolderName: string,
    text: string,
    deps: IgnoreFilesDeps = defaultDeps,
): Promise<void> => {
    const handle = await rootHandleOf(deps, rootFolderName);
    let writable: FileSystemWritableFileStream;
    try {
        const fileHandle = await handle.getFileHandle(IGNORE_FILE_NAME, { create: true });
        writable = await fileHandle.createWritable();
    } catch (error) {
        throw new IgnoreFileError(ignoreFailureOf(error));
    }
    try {
        await writable.write(text);
        await writable.close();
    } catch (error) {
        try {
            await writable.abort();
        } catch {
            // The write already failed; aborting again only repeats the failure.
        }
        throw new IgnoreFileError(ignoreFailureOf(error));
    }
};

/**
 * The roots that have (or could have) an ignore file.
 *
 * A root inside a directory an outer root's ignore file takes out is left out of this list: its own
 * .foliaignore would never be read by the scan, so editing it here would be editing a dead file.
 */
export const listIgnoreRoots = async (deps: IgnoreFilesDeps = defaultDeps): Promise<IgnoreRootEntry[]> => {
    const handles = await deps.getDirHandles();
    const names = Object.keys(handles).sort((left, right) => left.localeCompare(right));
    const texts = new Map<string, string>();
    const entries: IgnoreRootEntry[] = [];

    for (const rootFolderName of names) {
        try {
            const { exists, text } = await readTextOf(rootFolderName, deps);
            texts.set(rootFolderName, text);
            entries.push({
                rootFolderName,
                rootPath: deps.folderRootFor(rootFolderName),
                exists,
                ruleCount: describeFoliaIgnoreRules(text).length,
            });
        } catch (error) {
            entries.push({
                rootFolderName,
                rootPath: deps.folderRootFor(rootFolderName),
                exists: false,
                ruleCount: 0,
                failure: error instanceof IgnoreFileError ? error.code : 'unknown',
            });
        }
    }

    const visible = entries.filter(entry => !entries.some(other => (
        other.rootFolderName !== entry.rootFolderName
        && texts.has(other.rootFolderName)
        && rootIsIgnoredBy(entry.rootFolderName, other.rootFolderName, texts.get(other.rootFolderName) ?? '')
    )));
    return visible;
};

/** The songs a budget is computed against: the library as it is now, never a scan. */
export const loadIgnoreSongSnapshot = async (
    deps: IgnoreFilesDeps = defaultDeps,
): Promise<readonly IgnoreSongSnapshot[]> => deps.getLocalSongs();

/** What the text would do to the library as it is now; reads the songs, never the scan. */
export const previewIgnoreBudget = async (
    rootFolderName: string,
    text: string,
    deps: IgnoreFilesDeps = defaultDeps,
): Promise<IgnorePreview> => {
    const songs = await loadIgnoreSongSnapshot(deps);
    return planIgnorePreview(text, songs, rootFolderName);
};
