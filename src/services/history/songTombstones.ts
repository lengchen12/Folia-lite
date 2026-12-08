import { appDatabase } from '../appDatabase';
import type { LocalSong } from '../../types';
import type { SongTombstone } from '../../types/localHistory';
import { fingerprintOfSong, isSameFingerprint, isUsableFingerprint, type SongFingerprint } from '../localMusicIdentity';

// src/services/history/songTombstones.ts
// A row that leaves the library leaves a marker behind, and a file that comes back later under the
// same identity takes its row again. `claimMovedSongs` (localMusicIdentity) already handles a move
// the scan can see in one pass — a rename, a new folder, `01.flac` becoming `01.flac24`. What it
// cannot see is a gap: the file is gone for one scan, or it comes back attached to another library
// root. By then the old row has been deleted, so something has to remember the id.
//
// Only rows that were actually listened to are remembered: a marker for a song nobody ever played
// would restore nothing, and the table would grow with the library. The marker keeps the id and the
// six counters, which is everything the history needs — the event log and the daily rows are keyed
// by song id and are untouched by the deletion.

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long a marker waits for its file to come back. */
export const TOMBSTONE_RETENTION_DAYS = 180;

/** A hard ceiling, so a library that churns cannot grow this table without bound. */
export const TOMBSTONE_LIMIT = 2_000;

const hasHistory = (song: LocalSong): boolean => (
    (song.playCount ?? 0) > 0
    || (song.completedCount ?? 0) > 0
    || (song.skipCount ?? 0) > 0
    || (song.totalHeardMs ?? 0) > 0
);

const statsOf = (song: LocalSong): Partial<SongTombstone> => {
    const stats: Partial<SongTombstone> = {};
    if (song.playCount !== undefined) stats.playCount = song.playCount;
    if (song.completedCount !== undefined) stats.completedCount = song.completedCount;
    if (song.skipCount !== undefined) stats.skipCount = song.skipCount;
    if (song.totalHeardMs !== undefined) stats.totalHeardMs = song.totalHeardMs;
    if (song.firstPlayedAt !== undefined) stats.firstPlayedAt = song.firstPlayedAt;
    if (song.lastPlayedAt !== undefined) stats.lastPlayedAt = song.lastPlayedAt;
    return stats;
};

/**
 * Remembers a row that is about to be deleted, so a file that comes back can claim it.
 *
 * Nothing is written without an identity key (a row that never had one is anonymous, and every
 * absence would claim the same marker) or without a counter (there is nothing to restore).
 */
export const rememberDeletedSong = async (song: LocalSong, now = Date.now()): Promise<boolean> => {
    const identityKey = song.identityKey;
    if (!identityKey || !hasHistory(song)) return false;
    const print = fingerprintOfSong(song);
    const marker: SongTombstone = {
        id: song.id,
        identityKey,
        ...(typeof print.size === 'number' && print.size > 0 ? { fileSize: print.size } : {}),
        ...(typeof print.durationMs === 'number' && print.durationMs > 0 ? { durationMs: print.durationMs } : {}),
        deletedAt: now,
        ...statsOf(song),
    };
    await appDatabase.local_music_tombstones.put(marker);
    return true;
};

/** Copies the six counters off a marker onto the row that came back. */
export const carryTombstoneStats = (song: LocalSong, marker: SongTombstone): void => {
    if (marker.playCount !== undefined) song.playCount = marker.playCount;
    if (marker.completedCount !== undefined) song.completedCount = marker.completedCount;
    if (marker.skipCount !== undefined) song.skipCount = marker.skipCount;
    if (marker.totalHeardMs !== undefined) song.totalHeardMs = marker.totalHeardMs;
    if (marker.firstPlayedAt !== undefined) song.firstPlayedAt = marker.firstPlayedAt;
    if (marker.lastPlayedAt !== undefined) song.lastPlayedAt = marker.lastPlayedAt;
};

/** Remembers a row by id. Silently does nothing when the row is already gone. */
export const rememberDeletedSongById = async (id: string, now = Date.now()): Promise<boolean> => {
    const song = await appDatabase.local_music.get(id);
    if (!song) return false;
    return rememberDeletedSong(song, now);
};

/**
 * Takes the marker a returning file belongs to.
 *
 * One marker under the key, or nothing: two rows that resolved to the same song are exactly the
 * ambiguity this module refuses to guess at. The marker is deleted when it is claimed — it describes
 * a row that exists again, and a second copy of the file must not inherit the same listening history.
 */
export const claimTombstone = async (identityKey: string | null | undefined, now = Date.now()): Promise<SongTombstone | null> => {
    if (!identityKey) return null;
    const matches = await appDatabase.local_music_tombstones.where('identityKey').equals(identityKey).toArray();
    if (matches.length !== 1) return null;
    const [marker] = matches;
    if (marker.deletedAt > now) return null;
    await appDatabase.local_music_tombstones.delete(marker.id);
    return marker;
};

/**
 * Takes the marker a returning file belongs to when its identity key changed but its bytes did not.
 *
 * A rename that also rewrote the tags produces a new key - and the old key is exactly what the marker
 * was filed under. The byte size and the length are what the audio still says, so they are the second
 * chance. One marker on offer, or nothing: two same-size files are the ambiguity this module refuses
 * to guess at.
 */
export const claimTombstoneByFingerprint = async (
    fingerprint: SongFingerprint | null | undefined,
    now = Date.now(),
): Promise<SongTombstone | null> => {
    // An unusable fingerprint would match nothing, so do not pay for the scan.
    if (!isUsableFingerprint(fingerprint)) return null;
    const markers = await appDatabase.local_music_tombstones.toArray();
    const matches = markers.filter(marker => marker.deletedAt <= now
        && isSameFingerprint({ size: marker.fileSize, durationMs: marker.durationMs }, fingerprint));
    if (matches.length !== 1) return null;
    const [marker] = matches;
    await appDatabase.local_music_tombstones.delete(marker.id);
    return marker;
};

/**
 * Drops the markers nothing came back for. Old ones first, then the oldest beyond the ceiling.
 *
 * Run from the same place the history is pruned; a marker that has waited out its stay is not worth
 * the query it would take to keep.
 */
export const pruneTombstones = async (now = Date.now()): Promise<number> => {
    const cutoff = now - TOMBSTONE_RETENTION_DAYS * DAY_MS;
    const expired = await appDatabase.local_music_tombstones.where('deletedAt').below(cutoff).primaryKeys();
    if (expired.length > 0) {
        await appDatabase.local_music_tombstones.bulkDelete(expired);
    }
    let removed = expired.length;
    const total = await appDatabase.local_music_tombstones.count();
    if (total > TOMBSTONE_LIMIT) {
        const overflow = await appDatabase.local_music_tombstones
            .orderBy('deletedAt')
            .limit(total - TOMBSTONE_LIMIT)
            .primaryKeys();
        if (overflow.length > 0) {
            await appDatabase.local_music_tombstones.bulkDelete(overflow);
            removed += overflow.length;
        }
    }
    return removed;
};
