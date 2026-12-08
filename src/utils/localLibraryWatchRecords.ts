import type { LocalLibraryChangeRecordLike } from '../types/localLibraryWatch';
import { KNOWN_AUDIO_FORMATS } from '../services/formatSupport';

// src/utils/localLibraryWatchRecords.ts
// Decides which FileSystemObserver records are worth an incremental rescan.
//
// The observer reports every write under a watched root, including the temp files an editor or a
// downloader leaves next to the real one. Reacting to those would rescan the whole tree twice for
// one added song, so the names are filtered here before anything is queued.

const RELEVANT_EXTENSIONS = new Set([
    // Audio comes from the one list the scanner and playback share, so a format added there is
    // watched here without a second edit.
    ...KNOWN_AUDIO_FORMATS,
    'lrc', 'vtt', 'ttml', 'qrc', 'yrc', 'krc', 'fia',
    'png', 'jpg', 'jpeg',
]);

const IGNORED_EXTENSIONS = new Set(['tmp', 'temp', 'part', 'partial', 'crdownload', 'download', 'bak']);

/** Dot names the OS drops into folders on its own: they never mean the library changed. */
const IGNORED_DOT_NAMES = new Set([
    '.ds_store', '.localized', '.spotlight-v100', '.trashes', '.fseventsd', '.temporaryitems',
]);

/**
 * Types that name a thing rather than a write to a thing: a folder or a file appearing or leaving.
 * These carry no reliable extension, so the extension whitelist must not decide them.
 */
const DIRECTORY_LIKE_TYPES = new Set(['appeared', 'disappeared']);

/** `errored` means the observation itself broke; it is handled as a watch failure, not as a change. */
export const isObserverErrorRecord = (record: LocalLibraryChangeRecordLike): boolean => record.type === 'errored';

/**
 * Whether a record names something the local-library scan actually reads.
 *
 * A record with no path components, or one whose type is `unknown` (the observer lost track and
 * cannot say what moved), counts as relevant: dropping it would silently lose a real change.
 * Extension-less names are kept too, since those are almost always directories appearing,
 * disappearing or being renamed.
 *
 * Appearing and disappearing are judged by a different rule than writes. A folder called `Vol.1`
 * has the extension `1`, and a `.foliaignore` dropped into a root is a real change, but neither is
 * an audio file - so for those two types only the temp-file denylist applies. Writes keep the
 * whitelist, because that is where the editor leftovers show up.
 */
export const isRelevantLocalLibraryChange = (record: LocalLibraryChangeRecordLike): boolean => {
    if (isObserverErrorRecord(record)) return false;
    if (record.type === 'unknown') return true;

    const components = record.relativePathComponents;
    if (!components || components.length === 0) return true;

    const name = components[components.length - 1];
    if (!name || name.startsWith('~')) return false;

    const directoryLike = DIRECTORY_LIKE_TYPES.has(record.type);

    if (name.startsWith('.')) {
        if (!directoryLike) return false;
        return !IGNORED_DOT_NAMES.has(name.toLowerCase());
    }

    const dotIndex = name.lastIndexOf('.');
    if (dotIndex <= 0) return true;

    const extension = name.slice(dotIndex + 1).toLowerCase();
    if (IGNORED_EXTENSIONS.has(extension)) return false;
    if (directoryLike) return true;

    return RELEVANT_EXTENSIONS.has(extension);
};

export interface LocalLibraryChangeSummary {
    /** How many records ask for a rescan. */
    relevantCount: number;
    /** True when the observer reported that it stopped observing this root. */
    errored: boolean;
}

export const summarizeLocalLibraryChanges = (
    records: readonly LocalLibraryChangeRecordLike[],
): LocalLibraryChangeSummary => records.reduce<LocalLibraryChangeSummary>((summary, record) => {
    if (isObserverErrorRecord(record)) {
        summary.errored = true;
        return summary;
    }
    if (isRelevantLocalLibraryChange(record)) {
        summary.relevantCount += 1;
    }
    return summary;
}, { relevantCount: 0, errored: false });
