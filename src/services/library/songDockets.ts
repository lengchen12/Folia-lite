import { appDatabase } from '../appDatabase';
import type { LocalPlaylist, LocalSong } from '../../types';
import type { PlayDaily, SongTombstone } from '../../types/localHistory';
import type { SongAffinity } from '../../types/taste';
import { normalizeIdentityText } from '../localMusicIdentity';
import { lyricsSampleOf } from '../history/songTombstones';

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
    return Math.max(textSimilarity(left, right), cjkBigramSimilarity(left, right));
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

const maxCounter = (left?: number, right?: number): number => Math.max(left ?? 0, right ?? 0);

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

/**
 * The row that exists after a merge: the current row's file and metadata on the docket's identity.
 *
 * Counters take the larger of the two (nothing is lost by merging), `firstPlayedAt` the earlier,
 * `lastPlayedAt` the later, and `addedAt` comes from the docket so the song stops looking new.
 */
type SongMatchCarry = Pick<SongDocket,
    'id' | 'addedAt' | 'playCount' | 'completedCount' | 'skipCount' | 'totalHeardMs' | 'firstPlayedAt' | 'lastPlayedAt'
>;

const mergeSongRows = (song: LocalSong, docket: SongMatchCarry): LocalSong => {
    const merged: LocalSong = {
        ...song,
        id: docket.id,
        addedAt: docket.addedAt ?? song.addedAt,
        playCount: maxCounter(song.playCount, docket.playCount),
        completedCount: maxCounter(song.completedCount, docket.completedCount),
        skipCount: maxCounter(song.skipCount, docket.skipCount),
        totalHeardMs: maxCounter(song.totalHeardMs, docket.totalHeardMs),
    };
    const firstPlayedAt = minDefined(song.firstPlayedAt, docket.firstPlayedAt);
    const lastPlayedAt = maxDefined(song.lastPlayedAt, docket.lastPlayedAt);
    if (firstPlayedAt !== undefined) merged.firstPlayedAt = firstPlayedAt;
    if (lastPlayedAt !== undefined) merged.lastPlayedAt = lastPlayedAt;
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
            // Still "only a day count" only when neither side ever held a real listen.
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
 * Keeps the affinity row of the id that has the fresher evidence, raising only the long-term score.
 *
 * `recent` is lazily decayed on write, so a stale row's recent value is not comparable with a fresh
 * one; `history` only ever rises, which is why it can take the larger of the two.
 */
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
    // The row is rewritten under `to` *and* its `songId` field set to `to`: the store keys on that
    // field, so leaving the old id in it would write the row back under the id we just freed.
    const merged = target
        ? mergeAffinityRows(to, current, target)
        : { ...current, songId: to };
    await appDatabase.song_affinity.put(merged);
    await appDatabase.song_affinity.delete(from);
};

/**
 * Moves the library assignment onto the merged id. The current row's assignment wins when the old
 * id still has one: it was written by the latest scan, so it describes the tags as they are now.
 * The old row is deleted — the store keys on `songId`, so leaving it would keep two assignments.
 */
const repointLibraryAssignment = async (from: string, to: string): Promise<void> => {
    const assignment = await appDatabase.local_library_assignments.get(from);
    if (!assignment) return;
    await appDatabase.local_library_assignments.put({ ...assignment, songId: to });
    await appDatabase.local_library_assignments.delete(from);
};

const buildSongMatchPreview = async (song: LocalSong, target: SongMatchCarry): Promise<SongMatchPreview> => {
    const songId = song.id;
    const targetId = target.id;
    const mergedIds = [...new Set([songId, targetId])];
    const [historyEvents, playlists] = await Promise.all([
        appDatabase.play_events.where('songId').anyOf(mergedIds).count(),
        appDatabase.local_playlists.toArray(),
    ]);
    const playlistEntries = playlists.reduce((total, playlist) => (
        total + repointSongIds(playlist.songIds, songId, targetId).filter(id => id === targetId).length
    ), 0);

    const lastPlayedAt = maxDefined(song.lastPlayedAt, target.lastPlayedAt);
    return {
        playCount: maxCounter(song.playCount, target.playCount),
        completedCount: maxCounter(song.completedCount, target.completedCount),
        skipCount: maxCounter(song.skipCount, target.skipCount),
        totalHeardMs: maxCounter(song.totalHeardMs, target.totalHeardMs),
        ...(lastPlayedAt === undefined ? {} : { lastPlayedAt }),
        addedAt: target.addedAt ?? song.addedAt,
        historyEvents,
        playlistEntries,
    };
};

/** What the panel shows before the user confirms: the counters after the merge, and what moves. */
export const previewSongMatch = async (songId: string, docketId: string): Promise<SongMatchPreview | null> => {
    const [song, docket] = await Promise.all([
        appDatabase.local_music.get(songId),
        appDatabase.local_music_tombstones.get(docketId),
    ]);
    if (!song || !docket) return null;
    return buildSongMatchPreview(song, docket);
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
    if (!song || song.availability === 'missing' || !missing || missing.availability !== 'missing') return null;
    return buildSongMatchPreview(song, missing);
};

const matchSongToTarget = async (
    songId: string,
    targetId: string,
    target: { kind: 'docket' } | { kind: 'missing' },
    now: number,
): Promise<SongMatchResult> => appDatabase.transaction(
    'rw',
    [
        appDatabase.local_music,
        appDatabase.local_music_tombstones,
        appDatabase.play_events,
        appDatabase.play_daily,
        appDatabase.local_playlists,
        appDatabase.song_affinity,
        appDatabase.local_library_assignments,
    ],
    async () => {
        const [song, targetRow] = await Promise.all([
            appDatabase.local_music.get(songId),
            target.kind === 'docket'
                ? appDatabase.local_music_tombstones.get(targetId)
                : appDatabase.local_music.get(targetId),
        ]);
        if (!song || song.availability === 'missing') return { ok: false, reason: 'missing-song' } as const;
        if (target.kind === 'docket') {
            if (!targetRow) return { ok: false, reason: 'missing-docket' } as const;
            if (await appDatabase.local_music.get(targetId)) {
                return { ok: false, reason: 'id-conflict' } as const;
            }
        } else {
            if (!targetRow || !('availability' in targetRow)) return { ok: false, reason: 'missing-docket' } as const;
            if (targetRow.availability !== 'missing') return { ok: false, reason: 'id-conflict' } as const;
        }

        const merged = mergeSongRows(song, targetRow);
        await repointPlayEvents(songId, targetId);
        await repointPlayDaily(songId, targetId);
        await repointPlaylists(songId, targetId);
        await repointSongAffinity(songId, targetId);
        await repointLibraryAssignment(songId, targetId);

        await appDatabase.local_music.delete(songId);
        await appDatabase.local_music.put(merged);
        if (target.kind === 'docket') await appDatabase.local_music_tombstones.delete(targetId);

        console.info('[LocalMusic][Match]', {
            at: new Date(now).toISOString(),
            from: songId,
            to: targetId,
            title: merged.title,
            playCount: merged.playCount ?? 0,
            addedAt: merged.addedAt,
        });
        return { ok: true, mergedId: targetId } as const;
    },
);

/**
 * Gives the docket's id back to the current row, in one transaction.
 *
 * Refuses when either side is gone, and when the old id is already a library row again: that is a
 * concurrent claim or a scan that re-created it, and overwriting it would attach this row's history
 * to a second file. Nothing is written on a refusal.
 */
export const matchSongToDocket = async (
    songId: string,
    docketId: string,
    now: number = Date.now(),
): Promise<SongMatchResult> => matchSongToTarget(songId, docketId, { kind: 'docket' }, now);

/**
 * Gives a missing row's id back to a fresh file that could not be matched by the scan: the new row
 * keeps its file, metadata and id replaced by the missing row's id, counters are merged, and every
 * reference follows. The missing row is overwritten (not archived) since it is the row being claimed.
 */
export const matchSongToMissingRow = async (
    songId: string,
    missingSongId: string,
    now: number = Date.now(),
): Promise<SongMatchResult> => matchSongToTarget(songId, missingSongId, { kind: 'missing' }, now);
