import type { LocalSong } from '../../types';
import { normalizeSearchText } from '../../library/search/searchLocalLibrary';
import type { ParsedM3uEntry } from '../localPlaylistFileService';
import { fingerprintOfSong, isSameFingerprint, type SongFingerprint } from '../localMusicIdentity';
import { normalizeM3uPath, stripImportedRoot } from './playlistPath';

// src/services/playlists/playlistMatching.ts
// The layered "find this file again" engine behind playlist import: path -> metadata -> fingerprint ->
// fuzzy candidates. Pure: no Dexie, no React, no network. The index is built once for a batch of
// entries; nothing here scans the whole library per entry.

export type PlaylistMatchKind = 'path' | 'metadata' | 'fingerprint' | 'fuzzy-single' | 'fuzzy-both';

export interface PlaylistCandidate {
    songId: string;
    kind: PlaylistMatchKind;
    /** 0–1; only used to order candidates, never to pick one automatically. */
    score: number;
}

export type PlaylistMatchResult =
    | { status: 'matched'; songId: string; kind: PlaylistMatchKind }
    /** Same-layer ties, and every fuzzy hit (a fuzzy hit is never written automatically). */
    | { status: 'ambiguous'; candidates: PlaylistCandidate[] }
    | { status: 'unmatched' };

/** An M3U entry plus an optional size, which only backup-style sources can supply. */
export type PlaylistMatchEntry = ParsedM3uEntry & { fileSize?: number | null };

interface IndexedPlaylistSong {
    song: LocalSong;
    /** Lower-case comparison form of `normalizeM3uPath(song.filePath)`. */
    fullPathKey: string | null;
    /** The same form with the imported library root removed. */
    relativePathKey: string | null;
    /** Lower-case file name, the last resort of the path layer. */
    fileNameKey: string;
    /** Sorted, normalized artist list joined with `|`. */
    artistKey: string;
    /** The same list with a leading `the` dropped, used only by the fuzzy layers. */
    artistCoreKey: string;
    /** Normalized artist text joined with ` `, compared with edit distance. */
    artistText: string;
    /** `the`-stripped artist text for the fuzzy layers. */
    artistCoreText: string;
    titleKey: string;
    fingerprint: SongFingerprint;
}

/**
 * Everything the matcher needs, built once. The documented maps are `byPath` (full / relative / file
 * name keys in one map, exactly the layers the parser used before), `byArtistKey`, `byTitleKey` and
 * `byFileSize`; the remaining maps are cheap extras that keep the fuzzy layers from scanning the library.
 */
export interface PlaylistMatchIndex {
    readonly songs: readonly LocalSong[];
    readonly indexed: readonly IndexedPlaylistSong[];
    readonly byPath: ReadonlyMap<string, readonly IndexedPlaylistSong[]>;
    readonly byArtistKey: ReadonlyMap<string, readonly IndexedPlaylistSong[]>;
    readonly byArtistCoreKey: ReadonlyMap<string, readonly IndexedPlaylistSong[]>;
    readonly byTitleKey: ReadonlyMap<string, readonly IndexedPlaylistSong[]>;
    readonly byBothPrefix: ReadonlyMap<string, readonly IndexedPlaylistSong[]>;
    readonly byFileSize: ReadonlyMap<number, readonly IndexedPlaylistSong[]>;
    readonly byId: ReadonlyMap<string, IndexedPlaylistSong>;
}

const PATH_SCORE = 1;
const METADATA_SCORE = 0.9;
const FINGERPRINT_SCORE = 0.8;
const FUZZY_SINGLE_BASE = 0.65;
const FUZZY_SINGLE_SPAN = 0.25;
const FUZZY_BOTH_BASE = 0.2;
const FUZZY_BOTH_SPAN = 0.3;
const FUZZY_THRESHOLD = 0.85;
const MAX_CANDIDATES = 3;
const MAX_PREFIX_BUCKET = 400;

const normalizeKey = (value: string | null | undefined): string => (
    normalizeSearchText(value ?? '').replace(/\s+/g, ' ').trim()
);

const ARTIST_SPLIT_PATTERN = /\s*(?:,|;|\/|&|、|\bfeat\.?\b|\bft\.?\b)\s*/i;

const splitArtists = (value: string | null | undefined): string[] => (
    value
        ? value.split(ARTIST_SPLIT_PATTERN).map(part => normalizeKey(part)).filter(Boolean)
        : []
);

const uniqueArtists = (names: readonly string[]): string[] => (
    Array.from(new Set(names.map(name => normalizeKey(name)).filter(Boolean)))
);

const artistKeyOfNames = (names: readonly string[]): string => (
    uniqueArtists(names).sort().join('|')
);

const stripLeadingArticle = (key: string): string => key.replace(/^the\s+/, '');

/** The title an import would have written: the tag title for imported rows, the display title otherwise. */
const titleOf = (song: LocalSong): string => (
    song.titleOrigin === 'import' && song.importedMetadata.title
        ? song.importedMetadata.title
        : song.title
);

const pushIndexed = (
    map: Map<string, IndexedPlaylistSong[]>,
    key: string | null,
    song: IndexedPlaylistSong,
): void => {
    if (!key) return;
    const bucket = map.get(key);
    if (bucket) bucket.push(song);
    else map.set(key, [song]);
};

export const buildPlaylistMatchIndex = (songs: LocalSong[]): PlaylistMatchIndex => {
    const byPath = new Map<string, IndexedPlaylistSong[]>();
    const byArtistKey = new Map<string, IndexedPlaylistSong[]>();
    const byArtistCoreKey = new Map<string, IndexedPlaylistSong[]>();
    const byTitleKey = new Map<string, IndexedPlaylistSong[]>();
    const byBothPrefix = new Map<string, IndexedPlaylistSong[]>();
    const byFileSize = new Map<number, IndexedPlaylistSong[]>();
    const byId = new Map<string, IndexedPlaylistSong>();

    const indexed = songs.map<IndexedPlaylistSong>(song => {
        const fullPath = normalizeM3uPath(song.filePath);
        const fullPathKey = fullPath ? fullPath.toLocaleLowerCase() : null;
        const relativePath = fullPath ? stripImportedRoot(fullPath) : null;
        const relativePathKey = relativePath && relativePath !== fullPath
            ? relativePath.toLocaleLowerCase()
            : null;
        const artistNames = uniqueArtists(song.importedMetadata.artistNames);
        const artistKey = artistKeyOfNames(artistNames);
        const artistText = artistNames.slice().sort().join(' ');
        const titleKey = normalizeKey(titleOf(song));
        const entry: IndexedPlaylistSong = {
            song,
            fullPathKey,
            relativePathKey,
            fileNameKey: normalizeKey(song.fileName),
            artistKey,
            artistCoreKey: stripLeadingArticle(artistKey),
            artistText,
            artistCoreText: stripLeadingArticle(artistText),
            titleKey,
            fingerprint: fingerprintOfSong(song),
        };
        return entry;
    });

    indexed.forEach(entry => {
        pushIndexed(byPath, entry.fullPathKey, entry);
        pushIndexed(byPath, entry.relativePathKey, entry);
        pushIndexed(byPath, entry.fileNameKey || null, entry);
        pushIndexed(byArtistKey, entry.artistKey || null, entry);
        pushIndexed(byArtistCoreKey, entry.artistCoreKey || null, entry);
        pushIndexed(byTitleKey, entry.titleKey || null, entry);
        if (entry.titleKey.length >= 2) {
            pushIndexed(byBothPrefix, `${entry.titleKey.slice(0, 2)}|${entry.artistCoreKey.slice(0, 2)}`, entry);
        }
        if (typeof entry.fingerprint.size === 'number' && entry.fingerprint.size > 0) {
            const bucket = byFileSize.get(entry.fingerprint.size);
            if (bucket) bucket.push(entry);
            else byFileSize.set(entry.fingerprint.size, [entry]);
        }
        byId.set(entry.song.id, entry);
    });

    return { songs, indexed, byPath, byArtistKey, byArtistCoreKey, byTitleKey, byBothPrefix, byFileSize, byId };
};

/** Levenshtein distance, the only string metric the fuzzy layers use. */
const editDistance = (left: string, right: string): number => {
    if (left === right) return 0;
    if (!left.length) return right.length;
    if (!right.length) return left.length;
    let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
    let current = new Array<number>(right.length + 1);
    for (let i = 1; i <= left.length; i += 1) {
        current[0] = i;
        for (let j = 1; j <= right.length; j += 1) {
            const substitution = previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1);
            current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, substitution);
        }
        [previous, current] = [current, previous];
    }
    return previous[right.length];
};

const similarity = (left: string, right: string): number => {
    if (!left || !right) return 0;
    if (left === right) return 1;
    const longest = Math.max(left.length, right.length);
    return Math.max(0, 1 - editDistance(left, right) / longest);
};

const artistSimilarity = (entry: IndexedEntryKeys, song: IndexedPlaylistSong): number => Math.max(
    similarity(entry.artistText, song.artistText),
    similarity(entry.artistCoreText, song.artistCoreText),
);

const titleSimilarity = (entryTitle: string, song: IndexedPlaylistSong): number => (
    similarity(entryTitle, song.titleKey)
);

interface IndexedEntryKeys {
    artistKey: string;
    artistCoreKey: string;
    artistText: string;
    artistCoreText: string;
    titleKey: string;
}

const entryKeysOf = (entry: PlaylistMatchEntry): IndexedEntryKeys => {
    const artistNames = splitArtists(entry.artist);
    const artistKey = artistKeyOfNames(artistNames);
    const artistText = artistNames.slice().sort().join(' ');
    return {
        artistKey,
        artistCoreKey: stripLeadingArticle(artistKey),
        artistText,
        artistCoreText: stripLeadingArticle(artistText),
        titleKey: normalizeKey(entry.title),
    };
};

const toCandidates = (
    matches: readonly { entry: IndexedPlaylistSong; score: number }[],
    kind: PlaylistMatchKind,
): PlaylistCandidate[] => {
    const bestById = new Map<string, PlaylistCandidate>();
    matches.forEach(({ entry, score }) => {
        const songId = entry.song.id;
        const current = bestById.get(songId);
        if (!current || score > current.score) {
            bestById.set(songId, { songId, kind, score: Math.max(0, Math.min(1, score)) });
        }
    });
    return Array.from(bestById.values())
        .sort((left, right) => right.score - left.score || (left.songId < right.songId ? -1 : 1))
        .slice(0, MAX_CANDIDATES);
};

const uniqueEntries = (entries: readonly IndexedPlaylistSong[]): IndexedPlaylistSong[] => (
    Array.from(new Map(entries.map(entry => [entry.song.id, entry])).values())
);

/** The path layer: exact full path, imported-root-relative path, file name, then leading-segment suffixes. */
const resolveByPath = (
    rawPath: string,
    index: PlaylistMatchIndex,
): readonly IndexedPlaylistSong[] | null => {
    const normalized = normalizeM3uPath(rawPath);
    if (!normalized) return null;
    const exact = index.byPath.get(normalized.toLocaleLowerCase());
    if (exact && exact.length > 0) return uniqueEntries(exact);
    const segments = normalized.split('/');
    // An absolute export carries folders above the imported root ("Music/Library/..."). Dropping the
    // leading segments one by one finds the library row without ever scanning the library.
    for (let start = 1; start < segments.length; start += 1) {
        const suffix = segments.slice(start).join('/').toLocaleLowerCase();
        const found = index.byPath.get(suffix);
        if (found && found.length > 0) return uniqueEntries(found);
    }
    return [];
};

const matchEntry = (entry: PlaylistMatchEntry, index: PlaylistMatchIndex): PlaylistMatchResult => {
    if (index.indexed.length === 0) return { status: 'unmatched' };

    const pathHits = resolveByPath(entry.path, index);
    if (pathHits === null) return { status: 'unmatched' };
    if (pathHits.length === 1) {
        return { status: 'matched', songId: pathHits[0].song.id, kind: 'path' };
    }
    if (pathHits.length > 1) {
        return { status: 'ambiguous', candidates: toCandidates(pathHits.map(hit => ({ entry: hit, score: PATH_SCORE })), 'path') };
    }

    const keys = entryKeysOf(entry);

    // Metadata: exact (normalized, order-insensitive) artist list and exact title.
    if (keys.artistKey && keys.titleKey) {
        const titleHits = (index.byTitleKey.get(keys.titleKey) ?? [])
            .filter(hit => hit.artistKey === keys.artistKey);
        const metadataHits = uniqueEntries(titleHits);
        if (metadataHits.length === 1) {
            return { status: 'matched', songId: metadataHits[0].song.id, kind: 'metadata' };
        }
        if (metadataHits.length > 1) {
            return {
                status: 'ambiguous',
                candidates: toCandidates(metadataHits.map(hit => ({ entry: hit, score: METADATA_SCORE })), 'metadata'),
            };
        }
    }

    // Fingerprint: equal byte size and duration within 200 ms. Only sources that carry a size reach this.
    const fileSize = entry.fileSize;
    const durationSec = entry.durationSec;
    if (typeof fileSize === 'number' && Number.isFinite(fileSize) && fileSize > 0
        && typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec >= 0) {
        const probe: SongFingerprint = { size: fileSize, durationMs: durationSec * 1000 };
        const fingerprintHits = uniqueEntries((index.byFileSize.get(fileSize) ?? [])
            .filter(hit => isSameFingerprint(probe, hit.fingerprint)));
        if (fingerprintHits.length === 1) {
            return { status: 'matched', songId: fingerprintHits[0].song.id, kind: 'fingerprint' };
        }
        if (fingerprintHits.length > 1) {
            return {
                status: 'ambiguous',
                candidates: toCandidates(fingerprintHits.map(hit => ({ entry: hit, score: FINGERPRINT_SCORE })), 'fingerprint'),
            };
        }
    }

    if (!keys.titleKey) return { status: 'unmatched' };

    // Fuzzy single side: exact title with a near artist, or exact artist with a near title.
    const singleHits: { entry: IndexedPlaylistSong; score: number }[] = [];
    (index.byTitleKey.get(keys.titleKey) ?? []).forEach(hit => {
        const artistScore = artistSimilarity(keys, hit);
        if (hit.artistKey !== keys.artistKey && artistScore >= FUZZY_THRESHOLD) {
            singleHits.push({ entry: hit, score: FUZZY_SINGLE_BASE + FUZZY_SINGLE_SPAN * artistScore });
        }
    });
    (index.byArtistKey.get(keys.artistKey) ?? []).forEach(hit => {
        const titleScore = titleSimilarity(keys.titleKey, hit);
        if (hit.titleKey !== keys.titleKey && titleScore >= FUZZY_THRESHOLD) {
            singleHits.push({ entry: hit, score: FUZZY_SINGLE_BASE + FUZZY_SINGLE_SPAN * titleScore });
        }
    });
    const singleCandidates = toCandidates(singleHits, 'fuzzy-single');
    if (singleCandidates.length > 0) {
        return { status: 'ambiguous', candidates: singleCandidates };
    }

    // Fuzzy both sides: both near, neither exact. Bucketed by the first two characters of both the
    // title and the artist so the scan stays small even for a 10k library.
    const prefixBucket = index.byBothPrefix.get(`${keys.titleKey.slice(0, 2)}|${keys.artistCoreKey.slice(0, 2)}`) ?? [];
    if (prefixBucket.length === 0 || prefixBucket.length > MAX_PREFIX_BUCKET) {
        return { status: 'unmatched' };
    }
    const bothHits: { entry: IndexedPlaylistSong; score: number }[] = [];
    prefixBucket.forEach(hit => {
        if (hit.titleKey === keys.titleKey && hit.artistKey === keys.artistKey) return;
        const artistScore = artistSimilarity(keys, hit);
        const titleScore = titleSimilarity(keys.titleKey, hit);
        if (artistScore >= FUZZY_THRESHOLD && titleScore >= FUZZY_THRESHOLD) {
            bothHits.push({
                entry: hit,
                score: FUZZY_BOTH_BASE + FUZZY_BOTH_SPAN * Math.min(artistScore, titleScore),
            });
        }
    });
    const bothCandidates = toCandidates(bothHits, 'fuzzy-both');
    return bothCandidates.length > 0
        ? { status: 'ambiguous', candidates: bothCandidates }
        : { status: 'unmatched' };
};

export const matchPlaylistEntries = (
    entries: readonly PlaylistMatchEntry[],
    index: PlaylistMatchIndex,
): PlaylistMatchResult[] => entries.map(entry => matchEntry(entry, index));
