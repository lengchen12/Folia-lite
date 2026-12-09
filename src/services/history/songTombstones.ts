import { appDatabase } from '../appDatabase';
import type { LocalSong } from '../../types';
import type { SongTombstone } from '../../types/localHistory';
import { fingerprintOfSong, isSameFingerprint, isUsableFingerprint, type SongFingerprint } from '../localMusicIdentity';

export type { SongTombstone } from '../../types/localHistory';

// src/services/history/songTombstones.ts
// A row that leaves the library leaves a marker behind, and a file that comes back later under the
// same identity takes its row again. `claimMovedSongs` (localMusicIdentity) already handles a move
// the scan can see in one pass — a rename, a new folder, `01.flac` becoming `01.flac24`. What it
// cannot see is a gap: the file is gone for one scan, or it comes back attached to another library
// root. By then the old row has been deleted, so something has to remember the id.
//
// Every row that has an identity is remembered, listened to or not: the marker keeps the id, and
// the id is what playlist entries and the play log point at. An unplayed row that comes back as a
// new id silently drops out of the playlists that held it, and restarts the "new to the library"
// clock because `addedAt` is stamped at insertion. The marker therefore carries `addedAt` and the
// path as well as the six counters.
//
// A marker is never dropped on a timer or a row ceiling. The id is the song's permanent identity,
// so a file may come back a year later and still take its history: markers go only when a
// returning file claims one, or when the user deletes one explicitly (songDockets.ts).

/** How much of the lyrics travels with the marker: enough to recognise the song, not a copy of it. */
const LYRICS_SAMPLE_CHARS = 300;

/**
 * The words of a lyric sheet, with timestamps, markup and punctuation taken out.
 *
 * Timestamps differ between two sheets of the same song (and a live take shifts them all), so they
 * would only add noise; what is left is the lyric text a person would recognise.
 */
export const lyricsSampleOf = (text: string | null | undefined): string | undefined => {
    if (!text) return undefined;
    const plain = text
        .replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, ' ')
        .replace(/<[^>]+>/g, ' ')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '')
        .trim();
    if (!plain) return undefined;
    return plain.length > LYRICS_SAMPLE_CHARS ? plain.slice(0, LYRICS_SAMPLE_CHARS) : plain;
};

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
 * The only refusal is a row with no identity key: without one every absence would resolve to the
 * same anonymous song. A row that was never played is remembered too — the id is what playlists and
 * the play log point at, and `addedAt` has to survive or the song becomes "new" all over again.
 */
export const rememberDeletedSong = async (song: LocalSong, now = Date.now()): Promise<boolean> => {
    const identityKey = song.identityKey;
    if (!identityKey) return false;
    const print = fingerprintOfSong(song);
    const lyricsSample = lyricsSampleOf(song.localLyricsContent);
    const marker: SongTombstone = {
        id: song.id,
        identityKey,
        ...(typeof print.size === 'number' && print.size > 0 ? { fileSize: print.size } : {}),
        ...(typeof print.durationMs === 'number' && print.durationMs > 0 ? { durationMs: print.durationMs } : {}),
        ...(song.filePath ? { filePath: song.filePath } : {}),
        ...(typeof song.addedAt === 'number' && song.addedAt > 0 ? { addedAt: song.addedAt } : {}),
        ...(lyricsSample ? { lyricsSample } : {}),
        deletedAt: now,
        ...statsOf(song),
    };
    await appDatabase.local_music_tombstones.put(marker);
    return true;
};

/** Copies the six counters and the arrival date off a marker onto the row that came back. */
export const carryTombstoneStats = (song: LocalSong, marker: SongTombstone): void => {
    if (marker.playCount !== undefined) song.playCount = marker.playCount;
    if (marker.completedCount !== undefined) song.completedCount = marker.completedCount;
    if (marker.skipCount !== undefined) song.skipCount = marker.skipCount;
    if (marker.totalHeardMs !== undefined) song.totalHeardMs = marker.totalHeardMs;
    if (marker.firstPlayedAt !== undefined) song.firstPlayedAt = marker.firstPlayedAt;
    if (marker.lastPlayedAt !== undefined) song.lastPlayedAt = marker.lastPlayedAt;
    // A returning file keeps the date it first arrived: "new to the library" must not restart.
    if ((marker.addedAt ?? 0) > 0) song.addedAt = marker.addedAt as number;
};

/** Remembers a row by id. Silently does nothing when the row is already gone. */
export const rememberDeletedSongById = async (id: string, now = Date.now()): Promise<boolean> => {
    const song = await appDatabase.local_music.get(id);
    if (!song) return false;
    return rememberDeletedSong(song, now);
};

/**
 * The marker under `identityKey`, or null. Read-only: the caller decides when it is spent, so a
 * claim that fails halfway (an import that throws before the row is written) does not lose the
 * evidence — a returning file would otherwise come back as a brand new song with a new arrival date.
 */
export const findTombstoneByKey = async (identityKey: string | null | undefined, now = Date.now()): Promise<SongTombstone | null> => {
    if (!identityKey) return null;
    const matches = await appDatabase.local_music_tombstones.where('identityKey').equals(identityKey).toArray();
    return matches.length === 1 && matches[0].deletedAt <= now ? matches[0] : null;
};

/**
 * Takes the marker a returning file belongs to.
 *
 * One marker under the key, or nothing: two rows that resolved to the same song are exactly the
 * ambiguity this module refuses to guess at. The marker is deleted when it is claimed — it describes
 * a row that exists again, and a second copy of the file must not inherit the same listening history.
 */
export const claimTombstone = async (identityKey: string | null | undefined, now = Date.now()): Promise<SongTombstone | null> => {
    const marker = await findTombstoneByKey(identityKey, now);
    if (!marker) return null;
    await appDatabase.local_music_tombstones.delete(marker.id);
    return marker;
};

/** Read-only twin of `claimTombstoneByFingerprint`; the caller spends the marker after a successful write. */
export const findTombstoneByFingerprint = async (
    fingerprint: SongFingerprint | null | undefined,
    now = Date.now(),
): Promise<SongTombstone | null> => {
    // An unusable fingerprint would match nothing, so do not pay for the scan.
    if (!isUsableFingerprint(fingerprint)) return null;
    const markers = await appDatabase.local_music_tombstones.toArray();
    const matches = markers.filter(marker => marker.deletedAt <= now
        && isSameFingerprint({ size: marker.fileSize, durationMs: marker.durationMs }, fingerprint));
    return matches.length === 1 ? matches[0] : null;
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
    const marker = await findTombstoneByFingerprint(fingerprint, now);
    if (!marker) return null;
    await appDatabase.local_music_tombstones.delete(marker.id);
    return marker;
};

/** Read-only twin of `claimTombstoneByPath`. */
export const findTombstoneByPath = async (
    filePath: string | null | undefined,
    now = Date.now(),
): Promise<SongTombstone | null> => {
    if (!filePath) return null;
    // No index on filePath: only a return that changed both its key and its bytes lands here, so a
    // scan is rarer than the extra index it would take to avoid it.
    const markers = await appDatabase.local_music_tombstones.toArray();
    const matches = markers.filter(marker => marker.deletedAt <= now && marker.filePath === filePath);
    return matches.length === 1 ? matches[0] : null;
};

/** Spends a marker that `findTombstone*` offered, once the row it was carried onto is persisted. */
export const deleteTombstone = async (id: string): Promise<void> => {
    await appDatabase.local_music_tombstones.delete(id);
};

/**
 * Takes the marker a returning file belongs to when neither the key nor the bytes survived.
 *
 * Retagging rewrites the identity key and the byte size in the same step, so the marker is also
 * filed under the path it left from: a file back at exactly that path is the same slot in the
 * library. This is the weakest signal, so it only answers when one marker holds that path — two
 * files under the same name keep the ambiguity unresolved.
 */
export const claimTombstoneByPath = async (
    filePath: string | null | undefined,
    now = Date.now(),
): Promise<SongTombstone | null> => {
    const marker = await findTombstoneByPath(filePath, now);
    if (!marker) return null;
    await appDatabase.local_music_tombstones.delete(marker.id);
    return marker;
};
