import { appDatabase } from '../appDatabase';
import type { LocalPlaylist, LocalSong } from '../../types';
import type { PlayDaily, SongTombstone } from '../../types/localHistory';
import type { SongAffinity } from '../../types/taste';
import {
    findOneWayUniqueFingerprintMatches,
    fingerprintOfSong,
    identityKeyOfSong,
    normalizeIdentityText,
} from '../localMusicIdentity';
import { lyricsSampleOf } from '../history/songTombstones';
import { isLocalSongMissing } from '../localSongAvailability';
import { ratingOfPlaylist } from '../songRating';
import { ratingShelfName, type SongRating } from '../ratingNames';
import { removeCachedCover } from '../coverCache';
import { removeCacheEntries } from '../repositories/cacheRepository';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import { setCurrentSong, setPlayQueue, usePlaybackStore } from '../../stores/usePlaybackStore';
import {
    deleteLocalSongFileHandle,
    deleteSongsByIds,
    moveLocalSongFileHandle,
    notifyLocalMusicUpdated,
} from '../localMusicService';
import type { SongResult } from '../../types';

// src/services/library/songDockets.ts
// The manual side of row identity: a deleted row's id is permanent (songTombstones.ts keeps the
// marker forever), and this module is what lets the user hand that id back to a row the scan could
// not recognise. Matching two rows is not deleting one of them — it moves the *current* row onto
// the old id, merges the counters, and points every table at the id the song has always had.
//
// The tombstone row is the "docket": a permanent record that a song existed, even while no file is
// behind it. Nothing here guesses. `scoreSongDocket` only ranks candidates for the panel to show;
// a merge happens when the user confirms one, and only one (the merged row leaves this table).
//
// The tables that spell a song id out are repointed in one transaction: `play_events.songId`,
// `play_daily.songId` (with its `${day}:${songId}` primary key recomputed, and same-day rows summed
// rather than overwritten), `local_playlists.songIds`, `song_affinity` (keyed by `songId`) and
// `local_library_assignments.songId`.

/** A permanent record of a row the library no longer holds. Reuses the marker table. */
export type SongDocket = SongTombstone;

export interface SongMatchPreview {
    playCount: number;
    completedCount: number;
    skipCount: number;
    totalHeardMs: number;
    lastPlayedAt?: number;
    addedAt: number;
    /** Detail listens that end up under the merged id (both sides). */
    historyEvents: number;
    /** Playlist entries that end up under the merged id (both sides, duplicates collapsed). */
    playlistEntries: number;
}

export type SongMatchResult =
    | { ok: true; mergedId: string }
    | { ok: false; reason: 'missing-song' | 'missing-docket' | 'id-conflict' };

/**
 * How much each signal counts towards the suggestion score, out of 1. Album names are deliberately
 * not here: the same recording keeps getting reissued under "XX 首经典" compilations, so a title is
 * not the same song just because the album matches. Bitrate, file size and format are not here
 * either — "upgrading the quality" is a normal thing to do, not evidence of a different song.
 */
const TITLE_WEIGHT = 0.5;
const ARTIST_WEIGHT = 0.2;
const DURATION_WEIGHT = 0.3;

/**
 * On top of the metadata, never traded against it: the same words with a close length and the right
 * artist is the same song in a different file. Absent lyrics must not punish a candidate, so the
 * bonus is only ever added, and the total is clamped.
 */
const LYRICS_BONUS = 0.1;

/** Two lengths this far apart score zero; closer is better, the same length is 1. */
const DURATION_TOLERANCE_MS = 10_000;

/** Below this, the artist fields disagree enough that it is a different recording of the title. */
const ARTIST_GATE = 0.5;

/** Without a title match, the lengths have to be this close to keep a candidate (a tagless file). */
const DURATION_GATE = 0.9;

/** Below this, the title is too different for the row to be the same song. */
const TITLE_GATE = 0.5;

/** The four parts `identityKeyOf` joins with `|`; the last one is the 2-second bucket. */
const IDENTITY_PART_COUNT = 4;
const IDENTITY_DURATION_BUCKET_MS = 2_000;

/** Dockets newest first: the panel lists the most recently lost song on top. */
export const listSongDockets = async (): Promise<SongDocket[]> => (
    appDatabase.local_music_tombstones.orderBy('deletedAt').reverse().toArray()
);

/** Deletes one docket. The only way a docket goes without being claimed. */
export const deleteSongDocket = async (id: string): Promise<boolean> => {
    const removed = await appDatabase.local_music_tombstones.where('id').equals(id).delete();
    return removed > 0;
};

type DocketIdentity = {
    title: string;
    artists: string;
    /** First chunk of the lyric sheet, timestamps stripped; absent when the row had none. */
    lyricsSample?: string;
    /** Millisecond length: the marker's own number, or the midpoint of its bucket when absent. */
    durationMs?: number;
};

/**
 * Reads a docket's metadata back out of its identity key. `normalizeIdentityText` strips the
 * separator from every part, so splitting on `|` cannot cut a title in half.
 */
const readDocketIdentity = (docket: SongDocket): DocketIdentity => {
    const parts = docket.identityKey.split('|');
    const bucket = Number(parts[3]);
    const bucketDuration = Number.isFinite(bucket) && parts.length >= IDENTITY_PART_COUNT
        ? bucket * IDENTITY_DURATION_BUCKET_MS + IDENTITY_DURATION_BUCKET_MS / 2
        : undefined;
    return {
        title: parts[0] ?? '',
        artists: parts[1] ?? '',
        ...(docket.lyricsSample ? { lyricsSample: docket.lyricsSample } : {}),
        ...(docket.durationMs !== undefined && docket.durationMs > 0
            ? { durationMs: docket.durationMs }
            : bucketDuration !== undefined
                ? { durationMs: bucketDuration }
                : {}),
    };
};

/** Token overlap of two normalized strings; equal strings are a full match. */
const textSimilarity = (left: string, right: string): number => {
    if (left === right) return 1;
    if (!left || !right) return 0;
    const leftTokens = new Set(left.split(' '));
    const rightTokens = new Set(right.split(' '));
    let shared = 0;
    for (const token of leftTokens) {
        if (rightTokens.has(token)) shared += 1;
    }
    const union = leftTokens.size + rightTokens.size - shared;
    return union === 0 ? 1 : shared / union;
};

/**
 * How much two lyric samples read the same, 0..1, on character bigrams.
 *
 * Chinese lyrics have no spaces, and a token-level comparison would only answer "identical or not".
 * Overlapping bigrams still separate a live take (the words match, one chorus is longer) from a
 * different song (the words do not). Dice coefficient: shared bigrams out of all of them.
 */
const lyricsSimilarity = (left: string | undefined, right: string | undefined): number => {
    if (!left || !right) return 0;
    if (left === right) return 1;
    const pairsOf = (text: string): Set<string> => {
        const pairs = new Set<string>();
        for (let index = 0; index + 1 < text.length; index += 1) pairs.add(text.slice(index, index + 2));
        return pairs;
    };
    const a = pairsOf(left);
    const b = pairsOf(right);
    let shared = 0;
    for (const pair of a) {
        if (b.has(pair)) shared += 1;
    }
    return (2 * shared) / (a.size + b.size);
};

const artistTextOf = (names: readonly string[]): string => (
    names
        .map(name => normalizeIdentityText(name))
        .filter(Boolean)
        // Sorted exactly as `identityKeyOf` sorts them: "A feat. B" and "B feat. A" agree.
        .sort()
        .join(' ')
);

/**
 * Splits artists credited inside a title ("孤儿 (feat. 苦荣)") from the title itself. Old rows often
 * carried a featured artist only in the title while the upgraded file lists them in `artistNames`;
 * after normalization the title ends with the token `feat` and the names that follow it.
 */
const splitFeaturedTitle = (title: string): { title: string; featured: string } => {
    const tokens = title.split(' ').filter(Boolean);
    const marker = tokens.findIndex(token => token === 'feat' || token === 'ft' || token === 'featuring');
    if (marker <= 0) return { title, featured: '' };
    return {
        title: tokens.slice(0, marker).join(' '),
        featured: tokens.slice(marker + 1).join(' '),
    };
};

const withFeaturedArtists = (artists: string, featured: string): string => {
    if (!featured) return artists;
    return Array.from(new Set([...artists.split(' '), ...featured.split(' ')].filter(Boolean))).sort().join(' ');
};

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/**
 * CJK titles rarely have spaces, so token overlap calls "孤儿" and "孤儿仔" completely different.
 * Character bigrams keep a near-rename ("孤儿" -> "孤儿仔") visible without matching unrelated titles.
 */
const cjkBigramSimilarity = (left: string, right: string): number => {
    if (!left || !right) return 0;
    const hasCjk = (text: string): boolean => /[\u3400-\u9fff]/.test(text);
    if (!hasCjk(left) || !hasCjk(right)) return 0;
    const pairsOf = (text: string): Set<string> => {
        const compact = text.replace(/\s+/g, '');
        if (compact.length < 2) return new Set(compact ? [compact] : []);
        const pairs = new Set<string>();
        for (let index = 0; index + 1 < compact.length; index += 1) pairs.add(compact.slice(index, index + 2));
        return pairs;
    };
    const a = pairsOf(left);
    const b = pairsOf(right);
    let shared = 0;
    for (const pair of a) {
        if (b.has(pair)) shared += 1;
    }
    return a.size + b.size === 0 ? 0 : (2 * shared) / (a.size + b.size);
};

const titleSimilarity = (left: string, right: string): number => {
    if (left === right) return 1;
    const a = Array.from(left);
    const b = Array.from(right);
    if (a.length === 0 || b.length === 0) return 0;
    const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i += 1) {
        let diagonal = previous[0];
        previous[0] = i;
        for (let j = 1; j <= b.length; j += 1) {
            const old = previous[j];
            previous[j] = Math.min(
                previous[j] + 1,
                previous[j - 1] + 1,
                diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
            );
            diagonal = old;
        }
    }
    const charSimilarity = 1 - previous[b.length] / Math.max(a.length, b.length);
    return Math.max(textSimilarity(left, right), cjkBigramSimilarity(left, right), charSimilarity);
};

/**
 * How much a docket looks like a library row, 0..1, for ranking suggestions in the panel.
 *
 * The title and the artists decide whether it is the same song at all; the length, with a ten-second
 * tolerance, decides whether it is the same recording; matching lyrics add a small bonus on top.
 * Album, bitrate, file size and format are deliberately ignored — compilations and re-encodes are
 * normal, and none of them says "different song". The score never writes anything and never decides
 * a match on its own.
 */
const scoreSongAgainstIdentity = (song: LocalSong, identity: DocketIdentity): number => {
    const songTitle = splitFeaturedTitle(normalizeIdentityText(song.title));
    const identityTitle = splitFeaturedTitle(identity.title);
    const title = songTitle.title;
    const artists = withFeaturedArtists(artistTextOf(song.importedMetadata.artistNames), songTitle.featured);
    const identityArtists = withFeaturedArtists(identity.artists, identityTitle.featured);

    const titleScore = titleSimilarity(title, identityTitle.title);
    const artistScore = textSimilarity(artists, identityArtists);
    const duration = song.duration;
    const durationScore = identity.durationMs !== undefined && duration > 0
        ? clamp01(1 - Math.abs(duration - identity.durationMs) / DURATION_TOLERANCE_MS)
        : 0;

    // A title is not a song. "如愿" by 刘惜君/张韶涵 and "如愿" by 王菲 are two recordings; the artist
    // field is what tells them apart, so a disagreement there stops the candidate (only when both
    // sides name an artist at all — an untagged file has to stay findable by length).
    if (artists && identityArtists && artistScore < ARTIST_GATE) return 0;
    // Same artist is not enough either: a folder of 陈奕迅 songs all share that field, and would
    // otherwise sit at the 0.3 suggestion floor with no title in common. Length-only matching stays
    // for rows without a usable title on either side (a tagless file).
    if (title && identityTitle.title) {
        if (titleScore < TITLE_GATE) return 0;
    } else if (titleScore < TITLE_GATE && durationScore < DURATION_GATE) {
        return 0;
    }

    const metadata = clamp01(
        TITLE_WEIGHT * titleScore
        + ARTIST_WEIGHT * artistScore
        + DURATION_WEIGHT * durationScore,
    );
    const lyricsScore = lyricsSimilarity(lyricsSampleOf(song.localLyricsContent), identity.lyricsSample);
    return clamp01(metadata + LYRICS_BONUS * lyricsScore);
};

export const scoreSongDocket = (song: LocalSong, docket: SongDocket): number => (
    scoreSongAgainstIdentity(song, readDocketIdentity(docket))
);

/**
 * The same ranking, for a missing row that is still in `local_music`: its readable metadata is
 * better than its (possibly absent) identity key, so read the row itself.
 */
export const scoreSongToMissingSong = (song: LocalSong, missing: LocalSong): number => (
    scoreSongAgainstIdentity(song, {
        title: normalizeIdentityText(missing.title || missing.importedMetadata.title || missing.fileName.replace(/\.[^.\\/]+$/, '').trim()),
        artists: artistTextOf(missing.importedMetadata.artistNames),
        ...(missing.localLyricsContent ? { lyricsSample: lyricsSampleOf(missing.localLyricsContent) } : {}),
        ...(missing.duration > 0 ? { durationMs: missing.duration } : {}),
    })
);

const sumOptional = (left?: number, right?: number): number | undefined => {
    if (left === undefined && right === undefined) return undefined;
    return (left ?? 0) + (right ?? 0);
};

const minDefined = (left?: number, right?: number): number | undefined => {
    if (left === undefined) return right;
    if (right === undefined) return left;
    return Math.min(left, right);
};

const maxDefined = (left?: number, right?: number): number | undefined => {
    if (left === undefined) return right;
    if (right === undefined) return left;
    return Math.max(left, right);
};

const earliestAddedAt = (...values: Array<number | undefined>): number => {
    const usable = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0);
    return usable.length > 0 ? Math.min(...usable) : Date.now();
};

/** A row participating in a merge: either a `local_music` row or a legacy docket. */
type SongIdentityRow = LocalSong | SongDocket;

const isLocalRow = (row: SongIdentityRow): row is LocalSong => 'filePath' in row;

/**
 * The row that exists after a merge. File and metadata come from `fileSource`; the four counters
 * and the three timestamps come from both sides (counters sum, first = earlier, last = later,
 * addedAt = earlier non-zero). `hiddenByUser` / `mergedIntoId` belong to the outcome, not to either
 * side, so they are cleared unless the caller explicitly asks to keep the row hidden.
 */
const mergeSongRows = (
    fileSource: LocalSong,
    rows: readonly SongIdentityRow[],
    keepId: string,
    options: { forceHidden?: boolean; now: number },
): LocalSong => {
    const merged: LocalSong = { ...fileSource, id: keepId };
    const carries = rows;
    let playCount: number | undefined;
    let completedCount: number | undefined;
    let skipCount: number | undefined;
    let totalHeardMs: number | undefined;
    let firstPlayedAt: number | undefined;
    let lastPlayedAt: number | undefined;
    for (const row of carries) {
        playCount = sumOptional(playCount, row.playCount);
        completedCount = sumOptional(completedCount, row.completedCount);
        skipCount = sumOptional(skipCount, row.skipCount);
        totalHeardMs = sumOptional(totalHeardMs, row.totalHeardMs);
        firstPlayedAt = minDefined(firstPlayedAt, row.firstPlayedAt);
        lastPlayedAt = maxDefined(lastPlayedAt, row.lastPlayedAt);
    }
    if (playCount !== undefined) merged.playCount = playCount; else delete merged.playCount;
    if (completedCount !== undefined) merged.completedCount = completedCount; else delete merged.completedCount;
    if (skipCount !== undefined) merged.skipCount = skipCount; else delete merged.skipCount;
    if (totalHeardMs !== undefined) merged.totalHeardMs = totalHeardMs; else delete merged.totalHeardMs;
    if (firstPlayedAt !== undefined) merged.firstPlayedAt = firstPlayedAt; else delete merged.firstPlayedAt;
    if (lastPlayedAt !== undefined) merged.lastPlayedAt = lastPlayedAt; else delete merged.lastPlayedAt;
    merged.addedAt = earliestAddedAt(...rows.map(row => row.addedAt));
    merged.identityKey = identityKeyOfSong(merged) ?? merged.identityKey;
    if (options.forceHidden) {
        merged.availability = 'missing';
        merged.missingDetectedAt = merged.missingDetectedAt ?? options.now;
        merged.hiddenByUser = true;
        delete merged.mergedIntoId;
    } else {
        delete merged.availability;
        delete merged.missingDetectedAt;
        delete merged.hiddenByUser;
        delete merged.mergedIntoId;
    }
    return merged;
};

/** Replaces `from` with `to` in one playlist's entries, collapsing the duplicate a merge creates. */
const repointSongIds = (songIds: readonly string[], from: string, to: string): string[] => {
    const seen = new Set<string>();
    const repointed: string[] = [];
    for (const songId of songIds) {
        const nextId = songId === from ? to : songId;
        if (seen.has(nextId)) continue;
        seen.add(nextId);
        repointed.push(nextId);
    }
    return repointed;
};

const repointPlayEvents = async (from: string, to: string): Promise<void> => {
    await appDatabase.play_events.where('songId').equals(from).modify(event => {
        event.songId = to;
    });
};

/**
 * Repoints the day roll-up. Its primary key is `${day}:${songId}`, so the key is recomputed too; a
 * day both ids already hold becomes one row with the counts added, never one row overwriting the
 * other (that would lose listens from whichever side was written second).
 */
const repointPlayDaily = async (from: string, to: string): Promise<void> => {
    const rows = await appDatabase.play_daily.where('songId').equals(from).toArray();
    for (const row of rows) {
        const targetId = `${row.day}:${to}`;
        const existing = await appDatabase.play_daily.get(targetId);
        await appDatabase.play_daily.delete(row.id);
        if (!existing) {
            await appDatabase.play_daily.put({ ...row, id: targetId, songId: to });
            continue;
        }
        const merged: PlayDaily = {
            ...existing,
            plays: existing.plays + row.plays,
            completed: existing.completed + row.completed,
            skipped: existing.skipped + row.skipped,
            heardMs: existing.heardMs + row.heardMs,
            legacy: existing.legacy === 1 && row.legacy === 1 ? 1 : 0,
        };
        await appDatabase.play_daily.put(merged);
    }
};

/** Rewrites playlist entries, leaving `updatedAt` alone: the user did not edit the playlist. */
const repointPlaylists = async (from: string, to: string): Promise<void> => {
    const playlists = await appDatabase.local_playlists.toArray();
    const changed: LocalPlaylist[] = [];
    for (const playlist of playlists) {
        if (!playlist.songIds.includes(from)) continue;
        changed.push({ ...playlist, songIds: repointSongIds(playlist.songIds, from, to) });
    }
    if (changed.length > 0) await appDatabase.local_playlists.bulkPut(changed);
};

/**
 * Keeps one rating shelf for the merged id. The kept row's rating wins; if it had none, the merged
 * row's shelf is inherited (the repoint above already moved membership there). Membership in the
 * other rating shelves is removed, otherwise the row would sit in two star levels.
 */
const chooseRatingAfterMerge = async (
    keepId: string,
    mergeId: string,
): Promise<{ chosenShelfId: string | null; before: string[]; after: string[] }> => {
    const playlists = await appDatabase.local_playlists.toArray();
    const ratingShelves = playlists.filter(playlist => ratingOfPlaylist(playlist) !== null);
    const beforeRatings = new Set<number>();
    for (const playlist of ratingShelves) {
        if (!playlist.songIds.includes(keepId) && !playlist.songIds.includes(mergeId)) continue;
        const rating = ratingOfPlaylist(playlist);
        if (rating !== null) beforeRatings.add(rating);
    }
    const pick = (id: string): { shelfId: string | null; rating: SongRating | null } => {
        let bestRating: SongRating | null = null;
        let bestShelf: string | null = null;
        for (const playlist of ratingShelves) {
            if (!playlist.songIds.includes(id)) continue;
            const rating = ratingOfPlaylist(playlist);
            if (rating !== null && (bestRating === null || rating > bestRating)) {
                bestRating = rating;
                bestShelf = playlist.id;
            }
        }
        return { shelfId: bestShelf, rating: bestRating };
    };
    const kept = pick(keepId);
    const merged = pick(mergeId);
    const chosenRating = kept.rating ?? merged.rating;
    const chosenShelfId = kept.rating !== null ? kept.shelfId : merged.shelfId;
    const before = Array.from(beforeRatings)
        .sort((a, b) => a - b)
        .map(rating => ratingShelfName(rating as SongRating));
    const after = chosenRating === null ? [] : [ratingShelfName(chosenRating)];
    return { chosenShelfId, before, after };
};

const removeKeepFromOtherRatingShelves = async (keepId: string, chosenShelfId: string | null): Promise<void> => {
    const playlists = await appDatabase.local_playlists.toArray();
    const changed: LocalPlaylist[] = [];
    for (const playlist of playlists) {
        if (ratingOfPlaylist(playlist) === null) continue;
        if (chosenShelfId !== null && playlist.id === chosenShelfId) continue;
        if (!playlist.songIds.includes(keepId)) continue;
        changed.push({ ...playlist, songIds: playlist.songIds.filter(id => id !== keepId) });
    }
    if (changed.length > 0) await appDatabase.local_playlists.bulkPut(changed);
};

const mergeAffinityRows = (id: string, current: SongAffinity, target: SongAffinity): SongAffinity => {
    const newer = current.lastEvidenceAt >= target.lastEvidenceAt ? current : target;
    return {
        ...newer,
        songId: id,
        history: Math.max(current.history, target.history),
    };
};

const repointSongAffinity = async (from: string, to: string): Promise<void> => {
    const current = await appDatabase.song_affinity.get(from);
    if (!current) return;
    const target = await appDatabase.song_affinity.get(to);
    const merged = target
        ? mergeAffinityRows(to, current, target)
        : { ...current, songId: to };
    await appDatabase.song_affinity.put(merged);
    await appDatabase.song_affinity.delete(from);
};

const repointLibraryAssignment = async (from: string, to: string): Promise<void> => {
    const assignment = await appDatabase.local_library_assignments.get(from);
    if (!assignment) return;
    await appDatabase.local_library_assignments.put({ ...assignment, songId: to });
    await appDatabase.local_library_assignments.delete(from);
};

export type SongMergeFileSource = 'keep' | 'merge';

export interface MergeSongsOptions {
    keepId: string;
    mergeId: string;
    /** Which side keeps the file + metadata on the surviving id. Defaults to `keep`. */
    keepFileFrom?: SongMergeFileSource;
    now?: number;
}

export type SongMergeResult =
    | { ok: true; mergedId: string; absorbedRowAfter: 'deleted' | 'hidden-merged' }
    | { ok: false; reason: 'missing-song' | 'missing-docket' | 'id-conflict' | 'same-song' | 'merged-song' };

export interface MergeSongsPreview extends SongMatchPreview {
    ratingBefore: string[];
    ratingAfter: string[];
    keptFilePath: string;
    keptFileName: string;
    keptFileSize: number;
    keptDurationMs: number;
    absorbedFilePath: string;
    absorbedFileName: string;
    absorbedDurationMs: number;
    absorbedRowAfter: 'deleted' | 'hidden-merged';
}

const buildSongMatchPreview = async (
    fileSource: LocalSong,
    rows: readonly SongIdentityRow[],
    keepId: string,
    mergeId: string,
    absorbedRowAfter: 'deleted' | 'hidden-merged',
): Promise<MergeSongsPreview> => {
    const mergedIds = [...new Set([keepId, mergeId])];
    const [historyEvents, playlists, ratings] = await Promise.all([
        appDatabase.play_events.where('songId').anyOf(mergedIds).count(),
        appDatabase.local_playlists.toArray(),
        chooseRatingAfterMerge(keepId, mergeId),
    ]);
    const playlistEntries = playlists.reduce((total, playlist) => (
        total + repointSongIds(playlist.songIds, mergeId, keepId).filter(id => id === keepId).length
    ), 0);
    let playCount: number | undefined;
    let completedCount: number | undefined;
    let skipCount: number | undefined;
    let totalHeardMs: number | undefined;
    let lastPlayedAt: number | undefined;
    for (const row of rows) {
        playCount = sumOptional(playCount, row.playCount);
        completedCount = sumOptional(completedCount, row.completedCount);
        skipCount = sumOptional(skipCount, row.skipCount);
        totalHeardMs = sumOptional(totalHeardMs, row.totalHeardMs);
        lastPlayedAt = maxDefined(lastPlayedAt, row.lastPlayedAt);
    }
    const otherId = fileSource.id === keepId ? mergeId : keepId;
    const absorbed = rows.find((row): row is LocalSong => isLocalRow(row) && row.id === otherId);
    return {
        playCount: playCount ?? 0,
        completedCount: completedCount ?? 0,
        skipCount: skipCount ?? 0,
        totalHeardMs: totalHeardMs ?? 0,
        ...(lastPlayedAt === undefined ? {} : { lastPlayedAt }),
        addedAt: earliestAddedAt(...rows.map(row => row.addedAt)),
        historyEvents,
        playlistEntries,
        ratingBefore: ratings.before,
        ratingAfter: ratings.after,
        keptFilePath: fileSource.filePath,
        keptFileName: fileSource.fileName,
        keptFileSize: fileSource.fileSize,
        keptDurationMs: fileSource.duration,
        absorbedFilePath: absorbed ? absorbed.filePath : '',
        absorbedFileName: absorbed ? absorbed.fileName : '',
        absorbedDurationMs: absorbed ? absorbed.duration : 0,
        absorbedRowAfter,
    };
};

const toLegacyPreview = (preview: MergeSongsPreview): SongMatchPreview => ({
    playCount: preview.playCount,
    completedCount: preview.completedCount,
    skipCount: preview.skipCount,
    totalHeardMs: preview.totalHeardMs,
    ...(preview.lastPlayedAt === undefined ? {} : { lastPlayedAt: preview.lastPlayedAt }),
    addedAt: preview.addedAt,
    historyEvents: preview.historyEvents,
    playlistEntries: preview.playlistEntries,
});

type MergeOutcome = {
    keepId: string;
    mergeId: string;
    fileSourceId: string;
    now: number;
    merged: LocalSong;
};

const mergeTransactionTables = () => [
    appDatabase.local_music,
    appDatabase.local_music_tombstones,
    appDatabase.play_events,
    appDatabase.play_daily,
    appDatabase.local_playlists,
    appDatabase.song_affinity,
    appDatabase.local_library_assignments,
];

class MergeGroupAbort extends Error {
    readonly result: SongMergeResult;

    constructor(result: SongMergeResult) {
        super('merge group rolled back');
        this.result = result;
    }
}

const logMergeOutcome = (outcome: MergeOutcome): void => {
    console.info('[LocalMusic][Match]', {
        at: new Date(outcome.now).toISOString(),
        from: outcome.mergeId,
        to: outcome.keepId,
        title: outcome.merged.title,
        playCount: outcome.merged.playCount ?? 0,
        addedAt: outcome.merged.addedAt,
    });
};

/**
 * Applies one merge inside the caller's active Dexie transaction. It deliberately does not open a
 * transaction, finalize caches, or log: pair merges, whole-group merges and automatic adoption all
 * share this body so a multi-row operation can roll the entire set back if any row is stale.
 */
const applyInternalMerge = async (
    options: MergeSongsOptions & { legacyTarget?: 'docket' | 'missing'; deferFinalize?: boolean },
): Promise<{ result: SongMergeResult; outcome: MergeOutcome | null }> => {
    const keepId = options.keepId;
    const mergeId = options.mergeId;
    const now = options.now ?? Date.now();
    if (keepId === mergeId) return { result: { ok: false, reason: 'same-song' }, outcome: null };
    const fileSourceSide = options.keepFileFrom ?? 'keep';
    let effect: MergeOutcome | null = null;

    const result = await (async (): Promise<SongMergeResult> => {
            const [keepLocal, mergeLocal, keepDock, mergeDock] = await Promise.all([
                appDatabase.local_music.get(keepId),
                appDatabase.local_music.get(mergeId),
                appDatabase.local_music_tombstones.get(keepId),
                appDatabase.local_music_tombstones.get(mergeId),
            ]);
            const keepRow: SongIdentityRow | undefined = keepLocal ?? keepDock;
            const mergeRow: SongIdentityRow | undefined = mergeLocal ?? mergeDock;
            if (!keepRow) return { ok: false, reason: 'missing-docket' };
            if (!mergeRow) return { ok: false, reason: 'missing-song' };
            if ((keepLocal && keepLocal.mergedIntoId) || (mergeLocal && mergeLocal.mergedIntoId)) {
                return { ok: false, reason: 'merged-song' };
            }
            if (options.legacyTarget === 'docket') {
                if (!keepDock) return { ok: false, reason: 'missing-docket' };
                if (keepLocal) return { ok: false, reason: 'id-conflict' };
            } else if (options.legacyTarget === 'missing') {
                if (!keepLocal) return { ok: false, reason: 'missing-docket' };
                if (!isLocalSongMissing(keepLocal)) return { ok: false, reason: 'id-conflict' };
            }

            const presentKeepLocal = keepLocal !== undefined && !isLocalSongMissing(keepLocal) ? keepLocal : undefined;
            const presentMergeLocal = mergeLocal !== undefined && !isLocalSongMissing(mergeLocal) ? mergeLocal : undefined;
            let fileSource: LocalSong;
            if (fileSourceSide === 'merge') {
                if (!presentMergeLocal) return { ok: false, reason: 'missing-song' };
                fileSource = presentMergeLocal;
            } else {
                if (!presentKeepLocal) return { ok: false, reason: 'missing-docket' };
                fileSource = presentKeepLocal;
            }
            const keepHidden = Boolean(keepLocal?.hiddenByUser) && fileSourceSide === 'merge';
            const merged = mergeSongRows(
                fileSource,
                [keepRow, mergeRow].filter((row, index, all) => all.indexOf(row) === index),
                keepId,
                { forceHidden: keepHidden, now },
            );

            const chosenRating = await chooseRatingAfterMerge(keepId, mergeId);
            await repointPlayEvents(mergeId, keepId);
            await repointPlayDaily(mergeId, keepId);
            await repointPlaylists(mergeId, keepId);
            await removeKeepFromOtherRatingShelves(keepId, chosenRating.chosenShelfId);
            await repointSongAffinity(mergeId, keepId);
            await repointLibraryAssignment(mergeId, keepId);

            if (presentKeepLocal && presentMergeLocal) {
                const loser: LocalSong = {
                    ...presentMergeLocal,
                    availability: 'missing',
                    missingDetectedAt: now,
                    hiddenByUser: true,
                    mergedIntoId: keepId,
                };
                await appDatabase.local_music.put(merged);
                await appDatabase.local_music.put(loser);
            } else {
                await appDatabase.local_music.delete(mergeId);
                await appDatabase.local_music.put(merged);
            }
            if (keepDock) await appDatabase.local_music_tombstones.delete(keepId);
            if (mergeDock) await appDatabase.local_music_tombstones.delete(mergeId);
            effect = {
                keepId,
                mergeId,
                fileSourceId: fileSourceSide === 'merge' ? mergeId : keepId,
                now,
                merged,
            };
            return {
                ok: true,
                mergedId: keepId,
                absorbedRowAfter: presentKeepLocal && presentMergeLocal ? 'hidden-merged' : 'deleted',
            };
        })();
    const outcome = effect as MergeOutcome | null;
    return { result, outcome: result.ok ? outcome : null };
};

const executeInternalMerge = async (
    options: MergeSongsOptions & { legacyTarget?: 'docket' | 'missing'; deferFinalize?: boolean },
): Promise<{ result: SongMergeResult; outcome: MergeOutcome | null }> => {
    const applied = await appDatabase.transaction('rw', mergeTransactionTables(), () => applyInternalMerge(options));
    if (!applied.result.ok || !applied.outcome) return applied;
    const { outcome } = applied;
    if (!options.deferFinalize) {
        await finalizeSongMerge(outcome.keepId, outcome.mergeId, outcome.fileSourceId);
    }
    logMergeOutcome(outcome);
    return applied;
};

const _internalMerge = async (
    options: MergeSongsOptions & { legacyTarget?: 'docket' | 'missing' },
): Promise<SongMergeResult> => (await executeInternalMerge(options)).result;

/**
 * Merges two library rows (or a row and a legacy docket). The keep id survives, counters are summed,
 * references follow the surviving id, and a present→present merge leaves the absorbed row hidden
 * with `mergedIntoId` instead of deleting it or touching the file on disk.
 */
export const mergeSongs = async (options: MergeSongsOptions): Promise<SongMergeResult> => (
    _internalMerge(options)
);

export const previewMergeSongs = async (options: MergeSongsOptions): Promise<MergeSongsPreview | null> => {
    const keepId = options.keepId;
    const mergeId = options.mergeId;
    if (keepId === mergeId) return null;
    const fileSourceSide = options.keepFileFrom ?? 'keep';
    const [keepLocal, mergeLocal, keepDock, mergeDock] = await Promise.all([
        appDatabase.local_music.get(keepId),
        appDatabase.local_music.get(mergeId),
        appDatabase.local_music_tombstones.get(keepId),
        appDatabase.local_music_tombstones.get(mergeId),
    ]);
    if ((keepLocal && keepLocal.mergedIntoId) || (mergeLocal && mergeLocal.mergedIntoId)) return null;
    const keepRow: SongIdentityRow | undefined = keepLocal ?? keepDock;
    const mergeRow: SongIdentityRow | undefined = mergeLocal ?? mergeDock;
    if (!keepRow || !mergeRow) return null;
    const presentKeepLocal = keepLocal !== undefined && !isLocalSongMissing(keepLocal) ? keepLocal : undefined;
    const presentMergeLocal = mergeLocal !== undefined && !isLocalSongMissing(mergeLocal) ? mergeLocal : undefined;
    let fileSource: LocalSong;
    if (fileSourceSide === 'merge') {
        if (!presentMergeLocal) return null;
        fileSource = presentMergeLocal;
    } else {
        if (!presentKeepLocal) return null;
        fileSource = presentKeepLocal;
    }
    const bothLocalPresent = presentKeepLocal !== undefined && presentMergeLocal !== undefined;
    return buildSongMatchPreview(
        fileSource,
        [keepRow, mergeRow].filter((row, index, all) => all.indexOf(row) === index),
        keepId,
        mergeId,
        bothLocalPresent ? 'hidden-merged' : 'deleted',
    );
};

export interface MergeSongGroupOptions {
    keepId: string;
    /** Every other row in the group; all of them are absorbed into `keepId`. */
    mergeIds: readonly string[];
    now?: number;
}

export interface MergeSongsGroupAbsorbedFile {
    id: string;
    filePath: string;
    fileName: string;
    durationMs: number;
}

export interface MergeSongsGroupPreview extends Omit<
    MergeSongsPreview,
    'absorbedFilePath' | 'absorbedFileName' | 'absorbedDurationMs' | 'absorbedRowAfter'
> {
    absorbedFiles: MergeSongsGroupAbsorbedFile[];
    absorbedCount: number;
    absorbedIds: string[];
}

const chooseRatingAfterGroupMerge = async (
    keepId: string,
    mergeIds: readonly string[],
): Promise<{ chosenShelfId: string | null; before: string[]; after: string[] }> => {
    const playlists = await appDatabase.local_playlists.toArray();
    const ratingShelves = playlists.filter(playlist => ratingOfPlaylist(playlist) !== null);
    const allIds = [keepId, ...mergeIds];
    const beforeRatings = new Set<number>();
    for (const playlist of ratingShelves) {
        if (!allIds.some(id => playlist.songIds.includes(id))) continue;
        const rating = ratingOfPlaylist(playlist);
        if (rating !== null) beforeRatings.add(rating);
    }
    const pick = (id: string): { shelfId: string | null; rating: SongRating | null } => {
        let bestRating: SongRating | null = null;
        let bestShelf: string | null = null;
        for (const playlist of ratingShelves) {
            if (!playlist.songIds.includes(id)) continue;
            const rating = ratingOfPlaylist(playlist);
            if (rating !== null && (bestRating === null || rating > bestRating)) {
                bestRating = rating;
                bestShelf = playlist.id;
            }
        }
        return { shelfId: bestShelf, rating: bestRating };
    };
    let chosen = pick(keepId);
    if (chosen.rating === null) {
        for (const mergeId of mergeIds) {
            const candidate = pick(mergeId);
            if (candidate.rating !== null) {
                chosen = candidate;
                break;
            }
        }
    }
    const before = Array.from(beforeRatings)
        .sort((a, b) => a - b)
        .map(rating => ratingShelfName(rating as SongRating));
    const after = chosen.rating === null ? [] : [ratingShelfName(chosen.rating)];
    return { chosenShelfId: chosen.shelfId, before, after };
};

const playlistKeepCountAfterMerges = (
    songIds: readonly string[],
    mergeIds: readonly string[],
    keepId: string,
): number => {
    let ids = [...songIds];
    for (const mergeId of mergeIds) ids = repointSongIds(ids, mergeId, keepId);
    return ids.filter(id => id === keepId).length;
};

/**
 * Preview for merging a whole duplicate group: the kept row supplies file, title, album, cover
 * and lyrics, while every other member's counters, history, playlists and ratings are combined.
 */
export const previewMergeSongGroup = async (
    options: MergeSongGroupOptions,
): Promise<MergeSongsGroupPreview | null> => {
    const keepId = options.keepId;
    const mergeIds = Array.from(new Set(options.mergeIds)).filter(id => id !== keepId);
    if (mergeIds.length === 0) return null;
    const rows = await appDatabase.local_music.bulkGet([keepId, ...mergeIds]);
    if (rows.some(row => row === undefined)) return null;
    const presentRows = rows as LocalSong[];
    const keepRow = presentRows[0];
    const others = presentRows.slice(1);
    if (isLocalSongMissing(keepRow) || keepRow.hiddenByUser || keepRow.mergedIntoId) return null;
    if (others.some(row => isLocalSongMissing(row) || row.hiddenByUser || row.mergedIntoId)) return null;

    const allRows = [keepRow, ...others];
    const allIds = allRows.map(row => row.id);
    const [historyEvents, playlists, ratings] = await Promise.all([
        appDatabase.play_events.where('songId').anyOf(allIds).count(),
        appDatabase.local_playlists.toArray(),
        chooseRatingAfterGroupMerge(keepId, mergeIds),
    ]);
    const playlistEntries = playlists.reduce((total, playlist) => (
        total + playlistKeepCountAfterMerges(playlist.songIds, mergeIds, keepId)
    ), 0);
    let playCount: number | undefined;
    let completedCount: number | undefined;
    let skipCount: number | undefined;
    let totalHeardMs: number | undefined;
    let lastPlayedAt: number | undefined;
    for (const row of allRows) {
        playCount = sumOptional(playCount, row.playCount);
        completedCount = sumOptional(completedCount, row.completedCount);
        skipCount = sumOptional(skipCount, row.skipCount);
        totalHeardMs = sumOptional(totalHeardMs, row.totalHeardMs);
        lastPlayedAt = maxDefined(lastPlayedAt, row.lastPlayedAt);
    }
    return {
        playCount: playCount ?? 0,
        completedCount: completedCount ?? 0,
        skipCount: skipCount ?? 0,
        totalHeardMs: totalHeardMs ?? 0,
        ...(lastPlayedAt === undefined ? {} : { lastPlayedAt }),
        addedAt: earliestAddedAt(...allRows.map(row => row.addedAt)),
        historyEvents,
        playlistEntries,
        ratingBefore: ratings.before,
        ratingAfter: ratings.after,
        keptFilePath: keepRow.filePath,
        keptFileName: keepRow.fileName,
        keptFileSize: keepRow.fileSize,
        keptDurationMs: keepRow.duration,
        absorbedFiles: others.map(row => ({
            id: row.id,
            filePath: row.filePath,
            fileName: row.fileName,
            durationMs: row.duration,
        })),
        absorbedCount: mergeIds.length,
        absorbedIds: mergeIds,
    };
};

/**
 * Merges every row in a duplicate group into `keepId`. All rows must still be present and
 * unmerged; the whole group is validated before the first write and the writes run in one
 * transaction, so a stale row rolls the earlier pairs back instead of leaving a half-merged group.
 * The kept row's file and metadata survive and each absorbed present row is kept hidden with
 * `mergedIntoId`, exactly like a pair merge. Finalization (cache rekey, queue remap, refresh)
 * runs once after the transaction commits.
 */
export const mergeSongGroup = async (options: MergeSongGroupOptions): Promise<SongMergeResult> => {
    const keepId = options.keepId;
    const mergeIds = Array.from(new Set(options.mergeIds));
    if (mergeIds.includes(keepId)) return { ok: false, reason: 'same-song' };
    if (mergeIds.length === 0) return { ok: false, reason: 'missing-song' };
    const now = options.now ?? Date.now();
    const rows = await appDatabase.local_music.bulkGet([keepId, ...mergeIds]);
    const keepRow = rows[0];
    if (!keepRow) return { ok: false, reason: 'missing-docket' };
    if (keepRow.mergedIntoId) return { ok: false, reason: 'merged-song' };
    if (isLocalSongMissing(keepRow) || keepRow.hiddenByUser) return { ok: false, reason: 'missing-docket' };
    for (const row of rows.slice(1)) {
        if (!row) return { ok: false, reason: 'missing-song' };
        if (row.mergedIntoId) return { ok: false, reason: 'merged-song' };
        if (isLocalSongMissing(row) || row.hiddenByUser) return { ok: false, reason: 'missing-song' };
    }
    let outcomes: MergeOutcome[] = [];
    try {
        outcomes = await appDatabase.transaction('rw', mergeTransactionTables(), async () => {
            const collected: MergeOutcome[] = [];
            for (const mergeId of mergeIds) {
                const { result, outcome } = await applyInternalMerge({
                    keepId,
                    mergeId,
                    keepFileFrom: 'keep',
                    now,
                    deferFinalize: true,
                });
                if (!result.ok) throw new MergeGroupAbort(result);
                if (outcome) collected.push(outcome);
            }
            return collected;
        });
    } catch (error) {
        if (error instanceof MergeGroupAbort) return error.result;
        throw error;
    }
    for (const outcome of outcomes) logMergeOutcome(outcome);
    await finalizeSongMergeOutcomes(outcomes);
    return { ok: true, mergedId: keepId, absorbedRowAfter: 'hidden-merged' };
};

const songScopedTokens = (songId: string): string[] => [
    `local:${songId}`,
    `lyrics_draft_v1_${songId}`,
];

const isSongScopedCacheKey = (key: string, songIds: readonly string[]): boolean => {
    for (const id of songIds) {
        if (songScopedTokens(id).some(token => key.includes(token))) return true;
    }
    return false;
};

/** Clears one or more ids' song-scoped cache keys; covers are invalidated separately. */
const clearSongScopedCaches = async (songIds: readonly string[]): Promise<void> => {
    if (songIds.length === 0) return;
    const keys: string[] = [];
    for (const table of [appDatabase.api_cache, appDatabase.user_cache, appDatabase.media_cache, appDatabase.metadata_cache]) {
        const entries = await table.toArray();
        for (const entry of entries) {
            if (isSongScopedCacheKey(entry.key, songIds)) keys.push(entry.key);
        }
    }
    if (keys.length > 0) await removeCacheEntries(keys);
};

/**
 * Moves the merged row's analysis/lyrics-draft cache entries onto the surviving id so an expensive
 * profile, beat grid or lyric draft is not thrown away. When the merged row's file is the one that
 * survives, the kept id's old entries describe a different file and are dropped instead.
 */
const migrateSongScopedCaches = async (
    moves: readonly { keepId: string; mergeId: string; resetKeep: boolean }[],
): Promise<void> => {
    if (moves.length === 0) return;
    for (const table of [appDatabase.api_cache, appDatabase.user_cache, appDatabase.media_cache, appDatabase.metadata_cache]) {
        const original = await table.toArray();
        const entries = new Map(original.map(entry => [entry.key, entry]));
        for (const { keepId, mergeId, resetKeep } of moves) {
            const mergeTokens = songScopedTokens(mergeId);
            const keepTokens = songScopedTokens(keepId);
            if (resetKeep) {
                for (const key of Array.from(entries.keys())) {
                    if (isSongScopedCacheKey(key, [keepId])) entries.delete(key);
                }
            }
            for (const [key, entry] of Array.from(entries)) {
                const tokenIndex = mergeTokens.findIndex(token => key.includes(token));
                if (tokenIndex < 0) continue;
                const targetKey = key.replace(mergeTokens[tokenIndex], keepTokens[tokenIndex]);
                if (!entries.has(targetKey)) entries.set(targetKey, { ...entry, key: targetKey });
                entries.delete(key);
            }
        }
        const originalByKey = new Map(original.map(entry => [entry.key, entry]));
        for (const key of originalByKey.keys()) {
            if (!entries.has(key)) await table.delete(key);
        }
        for (const [key, entry] of entries) {
            if (originalByKey.get(key) !== entry) await table.put(entry);
        }
    }
};

const remapPlaybackQueueAfterMerge = (keepId: string, mergeId: string): void => {
    const store = usePlaybackStore.getState();
    const remapSong = (song: SongResult | null): SongResult | null => {
        if (!song) return song;
        if (getPlaybackSongKey(song) !== `local:${mergeId}` && song.id !== mergeId) return song;
        const next: SongResult = {
            ...song,
            id: keepId,
            sourceRef: { kind: 'local', mediaId: keepId },
        };
        const localRef = (next as SongResult & { localRef?: { songId?: string } }).localRef;
        if (localRef) {
            (next as SongResult & { localRef?: { songId?: string } }).localRef = { ...localRef, songId: keepId };
        }
        return next;
    };
    const mappedQueue = store.playQueue.map(song => remapSong(song) ?? song);
    const seen = new Set<string>();
    const nextQueue = mappedQueue.filter(song => {
        const key = getPlaybackSongKey(song);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    const nextCurrent = remapSong(store.currentSong);
    const queueChanged = nextQueue.length !== store.playQueue.length
        || nextQueue.some((song, index) => song !== store.playQueue[index]);
    if (queueChanged) setPlayQueue(nextQueue);
    if (nextCurrent !== store.currentSong) {
        setCurrentSong(previous => (previous === store.currentSong ? nextCurrent : previous));
    }
};

const finalizeSongMergeOutcomes = async (
    outcomes: readonly { keepId: string; mergeId: string; fileSourceId: string }[],
): Promise<void> => {
    if (outcomes.length === 0) return;
    for (const { keepId, mergeId, fileSourceId } of outcomes) {
        if (fileSourceId === mergeId) moveLocalSongFileHandle(mergeId, keepId);
        else deleteLocalSongFileHandle(mergeId);
    }
    const bestEffort = async (work: Promise<unknown>): Promise<void> => {
        try {
            await work;
        } catch {
            // The rows are already committed. A cache/OPFS cleanup failure must not turn a
            // successful merge into an error or block the library refresh.
        }
    };
    await Promise.all([
        ...outcomes.map(({ keepId, mergeId }) => bestEffort(removeCachedCover(`cover_local_${keepId}`))),
        ...outcomes.map(({ mergeId }) => bestEffort(removeCachedCover(`cover_local_${mergeId}`))),
        bestEffort(migrateSongScopedCaches(outcomes.map(({ keepId, mergeId, fileSourceId }) => ({
            keepId,
            mergeId,
            resetKeep: fileSourceId === mergeId,
        })))),
    ]);
    for (const { keepId, mergeId } of outcomes) remapPlaybackQueueAfterMerge(keepId, mergeId);
    notifyLocalMusicUpdated();
    if (typeof window !== 'undefined') {
        void import('../artifactHousekeeping')
            .then(module => module.sweepOrphanArtifacts())
            .catch(() => undefined);
    }
};

const finalizeSongMerge = async (keepId: string, mergeId: string, fileSourceId: string): Promise<void> => {
    await finalizeSongMergeOutcomes([{ keepId, mergeId, fileSourceId }]);
};

/** What the panel shows before the user confirms: the counters after the merge, and what moves. */
export const previewSongMatch = async (songId: string, docketId: string): Promise<SongMatchPreview | null> => {
    const [song, docket] = await Promise.all([
        appDatabase.local_music.get(songId),
        appDatabase.local_music_tombstones.get(docketId),
    ]);
    if (!song || isLocalSongMissing(song) || !docket) return null;
    if (await appDatabase.local_music.get(docketId)) return null;
    const preview = await previewMergeSongs({ keepId: docketId, mergeId: songId, keepFileFrom: 'merge' });
    return preview ? toLegacyPreview(preview) : null;
};

/** The preview for an old row that is still in `local_music` but marked missing. */
export const previewSongToMissingRow = async (
    songId: string,
    missingSongId: string,
): Promise<SongMatchPreview | null> => {
    const [song, missing] = await Promise.all([
        appDatabase.local_music.get(songId),
        appDatabase.local_music.get(missingSongId),
    ]);
    if (!song || isLocalSongMissing(song) || !missing || !isLocalSongMissing(missing)) return null;
    const preview = await previewMergeSongs({ keepId: missingSongId, mergeId: songId, keepFileFrom: 'merge' });
    return preview ? toLegacyPreview(preview) : null;
};

const toLegacyMergeErrorReason = (
    reason: Extract<SongMergeResult, { ok: false }>['reason'],
): Extract<SongMatchResult, { ok: false }>['reason'] => {
    if (reason === 'merged-song') return 'missing-song';
    if (reason === 'same-song') return 'id-conflict';
    return reason;
};

/**
 * Gives the docket's id back to the current row, in one transaction. Refuses when either side is
 * gone, or when the docket id is already a library row again (id-conflict).
 */
export const matchSongToDocket = async (
    songId: string,
    docketId: string,
    now: number = Date.now(),
): Promise<SongMatchResult> => {
    const result = await _internalMerge({
        keepId: docketId,
        mergeId: songId,
        keepFileFrom: 'merge',
        now,
        legacyTarget: 'docket',
    });
    if (!result.ok) return { ok: false, reason: toLegacyMergeErrorReason(result.reason) };
    return { ok: true, mergedId: result.mergedId };
};

/**
 * Gives a missing row's id back to a fresh file: the new row keeps its file and metadata but takes
 * the missing row's id; counters are merged and every reference follows.
 */
export const matchSongToMissingRow = async (
    songId: string,
    missingSongId: string,
    now: number = Date.now(),
): Promise<SongMatchResult> => {
    const result = await _internalMerge({
        keepId: missingSongId,
        mergeId: songId,
        keepFileFrom: 'merge',
        now,
        legacyTarget: 'missing',
    });
    if (!result.ok) return { ok: false, reason: toLegacyMergeErrorReason(result.reason) };
    return { ok: true, mergedId: result.mergedId };
};

export interface AutomaticFingerprintAdoption {
    /** 被自动认领/并入的 missing id 与对应 present id；同一 present 可以对应多条 missing。 */
    adopted: { missingId: string; presentId: string }[];
}

/** Same recording after a re-tag/re-encode can differ by a frame; keep the metadata fallback tight. */
const METADATA_ADOPTION_DURATION_TOLERANCE_MS = 500;

type AdoptionMetadata = {
    title: string;
    artists: string;
    album: string;
    durationMs: number;
};

const adoptionMetadataOf = (song: LocalSong): AdoptionMetadata => {
    const fileStem = song.fileName.replace(/\.[^.\\/]+$/, '').trim();
    const title = normalizeIdentityText(song.title || song.importedMetadata.title || fileStem);
    const artists = (song.importedMetadata.artistNames ?? [])
        .map(name => normalizeIdentityText(name))
        .filter(Boolean)
        .sort()
        .join(' ');
    return {
        title,
        artists,
        album: normalizeIdentityText(song.importedMetadata.albumName),
        durationMs: Number.isFinite(song.duration) && song.duration > 0 ? song.duration : 0,
    };
};

/**
 * Fallback for old rows whose bytes were re-encoded but whose title, artists and length still
 * identify one present row uniquely. Requiring title + artists + close duration (and a compatible
 * album) keeps this from guessing between different takes or same-title songs by other artists.
 */
const findUniqueMetadataMissingMatches = (
    missingRows: readonly LocalSong[],
    presentRows: readonly LocalSong[],
): Map<string, string> => {
    const present = presentRows.map(row => ({ id: row.id, meta: adoptionMetadataOf(row) }));
    const matches = new Map<string, string>();
    for (const missing of missingRows) {
        const meta = adoptionMetadataOf(missing);
        if (!meta.title || !meta.artists || meta.durationMs <= 0) continue;
        const candidates = present.filter(candidate => (
            candidate.meta.title === meta.title
            && candidate.meta.artists === meta.artists
            && candidate.meta.durationMs > 0
            && Math.abs(candidate.meta.durationMs - meta.durationMs) <= METADATA_ADOPTION_DURATION_TOLERANCE_MS
            && (meta.album === '' || candidate.meta.album === '' || meta.album === candidate.meta.album)
        ));
        if (candidates.length === 1) matches.set(missing.id, candidates[0].id);
    }
    return matches;
};

interface AdoptionStep {
    keepId: string;
    mergeId: string;
    keepFileFrom: 'merge' | 'keep';
    legacyTarget?: 'missing';
}

const planAutomaticFingerprintAdoption = (
    rows: readonly LocalSong[],
    skipMissingIds: ReadonlySet<string>,
): AutomaticFingerprintAdoption & { steps: AdoptionStep[] } => {
    const missingRows = rows.filter(row => (
        isLocalSongMissing(row)
        && !row.hiddenByUser
        && !row.mergedIntoId
        && !skipMissingIds.has(row.id)
    ));
    const presentRows = rows.filter(row => (
        !isLocalSongMissing(row)
        && !row.hiddenByUser
        && !row.mergedIntoId
    ));
    if (missingRows.length === 0 || presentRows.length === 0) return { adopted: [], steps: [] };

    const fingerprintMatches = findOneWayUniqueFingerprintMatches(
        missingRows.map(row => ({ id: row.id, fingerprint: fingerprintOfSong(row) })),
        presentRows.map(row => ({ id: row.id, fingerprint: fingerprintOfSong(row) })),
    );
    const metadataMatches = findUniqueMetadataMissingMatches(
        missingRows.filter(row => !fingerprintMatches.has(row.id)),
        presentRows,
    );
    const matches = new Map([...fingerprintMatches, ...metadataMatches]);
    const missingById = new Map(missingRows.map(row => [row.id, row]));
    const missingIdsByPresent = new Map<string, string[]>();
    for (const [missingId, presentId] of matches) {
        const list = missingIdsByPresent.get(presentId) ?? [];
        if (list.length === 0) missingIdsByPresent.set(presentId, list);
        list.push(missingId);
    }
    const adopted: { missingId: string; presentId: string }[] = [];
    const steps: AdoptionStep[] = [];
    for (const [presentId, missingIds] of missingIdsByPresent) {
        const ordered = [...missingIds].sort((leftId, rightId) => {
            const left = missingById.get(leftId);
            const right = missingById.get(rightId);
            const byAddedAt = (left?.addedAt ?? 0) - (right?.addedAt ?? 0);
            return byAddedAt !== 0 ? byAddedAt : leftId.localeCompare(rightId);
        });
        const [survivorId, ...otherMissingIds] = ordered;
        if (!survivorId) continue;
        adopted.push({ missingId: survivorId, presentId });
        steps.push({ keepId: survivorId, mergeId: presentId, keepFileFrom: 'merge', legacyTarget: 'missing' });
        for (const otherMissingId of otherMissingIds) {
            adopted.push({ missingId: otherMissingId, presentId });
            steps.push({ keepId: survivorId, mergeId: otherMissingId, keepFileFrom: 'keep' });
        }
    }
    return { adopted, steps };
};

/** Read-only count/list for the explicit "auto-adopt old entries" button. */
export const previewAutomaticFingerprintAdoption = (
    rows: readonly LocalSong[],
    skipMissingIds: ReadonlySet<string> = new Set(),
): AutomaticFingerprintAdoption => ({ adopted: planAutomaticFingerprintAdoption(rows, skipMissingIds).adopted });

/**
 * 全库范围内，把唯一指纹匹配的 missing 旧行与当前可见的 present 行自动认领。
 *
 * 与扫描期的 `claimMovedSongs` 不同，这里不要求同一次扫描同时出现 arrivals + removed：
 * 目录改名被监听器拆成「新文件出现」和「旧文件消失」两次扫描时，旧行已经标成 missing、
 * 新行已经是 present，两次扫描之间没有成对信号。每条 missing 行的指纹（字节数 + 时长 ±200ms）
 * 必须只对应一个 present 唯一候选；同一个 present 可以吸收多条 missing（按 addedAt 最早的保留 id，
 * 其余 missing 的统计与引用并入）。读不到的目录保留行、用户隐藏行、已合并行都不参与猜测。
 */
export const adoptUniqueFingerprintMissingRows = async (
    skipMissingIds: ReadonlySet<string> = new Set(),
): Promise<AutomaticFingerprintAdoption> => {
    const now = Date.now();
    const adopted: { missingId: string; presentId: string }[] = [];
    const outcomes: MergeOutcome[] = [];
    try {
        await appDatabase.transaction('rw', mergeTransactionTables(), async () => {
            const rows = await appDatabase.local_music.toArray();
            const plan = planAutomaticFingerprintAdoption(rows, skipMissingIds);
            for (const step of plan.steps) {
                const { result, outcome } = await applyInternalMerge({
                    keepId: step.keepId,
                    mergeId: step.mergeId,
                    keepFileFrom: step.keepFileFrom,
                    now,
                    ...(step.legacyTarget ? { legacyTarget: step.legacyTarget } : {}),
                    deferFinalize: true,
                });
                if (!result.ok) throw new MergeGroupAbort(result);
                if (outcome) outcomes.push(outcome);
            }
            adopted.push(...plan.adopted);
        });
    } catch (error) {
        if (error instanceof MergeGroupAbort) {
            const reason = error.result.ok ? 'unknown' : error.result.reason;
            console.warn(`[LocalMusic][Adopt] Automatic adoption rolled back: ${reason}`);
            throw new Error(`Automatic adoption rolled back: ${reason}`);
        }
        throw error;
    }
    for (const outcome of outcomes) logMergeOutcome(outcome);
    await finalizeSongMergeOutcomes(outcomes);
    return { adopted };
};

export type OldEntryKind = 'missing' | 'docket' | 'hidden';

export interface OldEntryDeletePreview {
    kind: OldEntryKind;
    id: string;
    title: string;
    isHiddenByUser: boolean;
    playEvents: number;
    playlistEntries: number;
    ratingShelves: string[];
    playCount: number;
    lastPlayedAt?: number;
    favoriteCount: number;
}

const ratingShelfNamesFor = async (songId: string): Promise<string[]> => {
    const playlists = await appDatabase.local_playlists.toArray();
    const ratings = new Set<number>();
    for (const playlist of playlists) {
        if (!playlist.songIds.includes(songId)) continue;
        const rating = ratingOfPlaylist(playlist);
        if (rating !== null) ratings.add(rating);
    }
    return Array.from(ratings).sort((a, b) => a - b).map(rating => ratingShelfName(rating as SongRating));
};

/** `favoriteCount` is the number of rating shelves / playlists a row sits in (a 5-star favorite). */
const buildOldEntryDeletePreview = async (
    kind: OldEntryKind,
    id: string,
    row: LocalSong | SongDocket,
): Promise<OldEntryDeletePreview> => {
    const [playEvents, playlists, ratingShelves] = await Promise.all([
        appDatabase.play_events.where('songId').equals(id).count(),
        appDatabase.local_playlists.toArray(),
        ratingShelfNamesFor(id),
    ]);
    const playlistEntries = playlists.filter(playlist => playlist.songIds.includes(id)).length;
    const isLocal = isLocalRow(row);
    return {
        kind,
        id,
        title: 'title' in row && typeof row.title === 'string' ? row.title : '',
        isHiddenByUser: isLocal && Boolean(row.hiddenByUser),
        playEvents,
        playlistEntries,
        ratingShelves,
        playCount: row.playCount ?? 0,
        ...(row.lastPlayedAt === undefined ? {} : { lastPlayedAt: row.lastPlayedAt }),
        favoriteCount: playlistEntries,
    };
};

/** Impact preview for deleting one old entry. Never writes. */
export const previewOldEntryDelete = async (
    kind: OldEntryKind,
    id: string,
): Promise<OldEntryDeletePreview | null> => {
    if (kind === 'docket') {
        const docket = await appDatabase.local_music_tombstones.get(id);
        if (!docket) return null;
        if (await appDatabase.local_music.get(id)) return null;
        return buildOldEntryDeletePreview(kind, id, docket);
    }
    const row = await appDatabase.local_music.get(id);
    if (!row || row.mergedIntoId) return null;
    if (kind === 'hidden' ? row.hiddenByUser !== true : (!isLocalSongMissing(row) || row.hiddenByUser === true)) return null;
    return buildOldEntryDeletePreview(kind, id, row);
};

/**
 * Deletes a missing/hidden row (through the same delete path as the library, so no file is touched
 * and the id is forgotten) or a legacy docket. Present rows are rejected — remove those from the
 * library view instead. Returns false when nothing was deleted.
 */
export const deleteOldEntry = async (kind: OldEntryKind, id: string): Promise<boolean> => {
    if (kind === 'docket') {
        const exists = await appDatabase.local_music_tombstones.get(id);
        if (!exists) return false;
        if (await appDatabase.local_music.get(id)) return false;
        const ok = await deleteSongDocket(id);
        if (!ok) return false;
        try {
            await Promise.all([
                removeCachedCover(`cover_local_${id}`),
                clearSongScopedCaches([id]),
            ]);
        } catch {
            // Best effort, same as finalizeSongMerge.
        }
        notifyLocalMusicUpdated();
        return true;
    }
    const row = await appDatabase.local_music.get(id);
    if (!row || row.mergedIntoId) return false;
    if (kind === 'hidden' ? row.hiddenByUser !== true : (!isLocalSongMissing(row) || row.hiddenByUser === true)) return false;
    await deleteSongsByIds([id]);
    try {
        await clearSongScopedCaches([id]);
    } catch {
        // Best effort, same as finalizeSongMerge.
    }
    return true;
};
