// src/services/history/recentListens.ts
// The two lists the explore wall draws, read from the history tables instead of the old
// localStorage record (M3-02e / H4).
//
// "Recently played" is the newest day a song has a row for, not the newest listen: `play_daily`
// keeps one row per day per song and outlives the three-year event log, so a song heard last
// month still shows up after the events are gone. "Play again" is the lifetime counter the
// library already keeps for every song, which is why it survives a cleared play log.
//
// Both hand back the library's own rows: the caller turns them into queue items with
// `buildLocalQueue`, so covers and titles come out exactly as the song list shows them.

import { appDatabase } from '../appDatabase';
import type { LocalSong } from '../../types';

/** Fired after a listen is written, so a mounted list can read the tables again. */
export const HISTORY_CHANGED_EVENT = 'folia:history-changed';

/** How many of each list the explore wall stands up. */
export const RECENT_LISTEN_LIMIT = 30;
export const REPLAYED_LIMIT = 30;

/** Tells the listeners that a listen landed. A no-op outside a window (the recorders run in tests). */
export const notifyHistoryChanged = (): void => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new Event(HISTORY_CHANGED_EVENT));
};

/**
 * Songs with a listen on record, newest day first, each once.
 *
 * Read from `play_daily` rather than `play_events`: the day table is the one that is never
 * pruned, so this list keeps working three years from now.
 */
export const loadRecentListens = async (limit = RECENT_LISTEN_LIMIT): Promise<LocalSong[]> => {
    if (limit <= 0) return [];
    const rows = await appDatabase.play_daily.orderBy('day').reverse().toArray();
    const songIds: string[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
        if (seen.has(row.songId)) continue;
        seen.add(row.songId);
        songIds.push(row.songId);
        if (songIds.length >= limit) break;
    }
    if (songIds.length === 0) return [];

    // A song that has left the library keeps its listens but has nothing to show: skip it and let
    // the next one up stand in, rather than shortening the list by however many were deleted.
    const songs = await appDatabase.local_music.bulkGet(songIds);
    return songs.filter((song): song is LocalSong => Boolean(song)).slice(0, limit);
};

/** Songs listened to more than once, most played first. Ties go to the song heard most recently. */
export const loadReplayedSongs = async (limit = REPLAYED_LIMIT): Promise<LocalSong[]> => {
    if (limit <= 0) return [];
    const rows = await appDatabase.local_music.where('playCount').above(1).toArray();
    return rows
        .sort((left, right) => (
            (right.playCount ?? 0) - (left.playCount ?? 0)
            || (right.lastPlayedAt ?? 0) - (left.lastPlayedAt ?? 0)
            || left.id.localeCompare(right.id)
        ))
        .slice(0, limit);
};
