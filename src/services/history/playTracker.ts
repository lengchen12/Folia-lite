import { appDatabase } from '../appDatabase';
import type { PlayEndReason, PlayDaily, PlayEvent } from '../../types/localHistory';
import { dayOf } from './historyDay';
import { notifyHistoryChanged } from './recentListens';
import { classifySkip, currentSessionId, noteSessionActivity } from '../taste/affinityModel';
import { recordAffinityForEvent } from '../taste/affinityStore';

// src/services/history/playTracker.ts
// What one listen is, until it ends.
//
// The rest of the app only says three things: a song started sounding, this much of it really
// sounded, and it is over (and why). Everything the history is made of comes from those three,
// because the alternative - reading the element from here - would tie the history to one playback
// route, and the HiFi route has no element at all.
//
// A listen that never reached `PLAY_THRESHOLD_MS` of sound is not written. That threshold is the
// one the recent-play list already used for "this was not played": a song skipped in its first
// seconds leaves no trace in either record, so the two agree on what counts.
//
// Writes are one transaction: the listener, the day and the song's counters are the same fact at
// three resolutions. A crash between them would leave the counters disagreeing with the rows they
// sum, and nothing would ever reconcile them.

/** Sounding shorter than this is not a play, in either record. */
export const PLAY_THRESHOLD_MS = 5_000;

/** Heard this share of the song and it counts as listened through. */
export const COMPLETED_SHARE = 0.95;

interface ListenState {
    songId: string;
    songName: string;
    startedAt: number;
    durationMs: number;
    heardMs: number;
    seekCount: number;
}

let listen: ListenState | null = null;

/** Just enough of a song to key a listen: the app holds it as `LocalSong` or as a `SongResult`. */
type HistorySong = {
    /** A `SongResult` carries a `MediaId`, which is a string here and may be a number elsewhere. */
    id?: string | number;
    name?: string;
    localRef?: { songId?: string };
    localData?: { id?: string };
};

/**
 * The library id of a song, which is what every history row is keyed by.
 *
 * A `SongResult` reaches its library id through its local reference; a `LocalSong` has it directly.
 * Anything else - a song that is not from the library - has no history, because there is no row to
 * point at.
 */
export const localHistorySongIdOf = (song: HistorySong | null | undefined): string | null => {
    const fromRef = song?.localRef?.songId;
    if (typeof fromRef === 'string' && fromRef.length > 0) return fromRef;
    const fromData = song?.localData?.id;
    if (typeof fromData === 'string' && fromData.length > 0) return fromData;
    const direct = song?.id;
    if (direct === undefined) return null;
    const id = String(direct);
    return id.length > 0 ? id : null;
};

const reset = (): void => {
    listen = null;
};

/** The listen in progress, for tests and for "is this song already being counted". */
export const currentListen = (): Readonly<ListenState> | null => listen;

/**
 * A song began sounding.
 *
 * A second call for the song already being counted continues it: switching route (the HiFi shim
 * standing in for the deck) or swapping decks mid-song is the same listen, and splitting it there
 * would count one play twice with half the sound in each.
 */
export const noteListenStart = (song: HistorySong | null, durationMs: number, at: number = Date.now()): void => {
    const songId = localHistorySongIdOf(song);
    if (songId === null) {
        reset();
        return;
    }
    if (listen?.songId === songId) {
        // The length can become known after the song starts (the element's metadata arrives late).
        if (durationMs > 0) listen.durationMs = durationMs;
        return;
    }
    // 30 分钟的沉默之后，下一次开播就算新会话：会话帽（
    // recentSessionPos/Neg）要靠它轮换，否则一整晚都在同一顶帽里。
    noteSessionActivity(at);
    listen = {
        songId,
        songName: song?.name ?? songId,
        startedAt: at,
        durationMs: Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0,
        heardMs: 0,
        seekCount: 0,
    };
};

/** This much of the song really sounded. Paused time and jumps are the caller's to exclude. */
export const noteHeard = (seconds: number): void => {
    if (!listen || !Number.isFinite(seconds) || seconds <= 0) return;
    listen.heardMs += Math.round(seconds * 1000);
};

/** The listener dragged the position: it is part of what the listen looked like. */
export const noteSeek = (): void => {
    if (listen) listen.seekCount += 1;
};

const isCompleted = (state: ListenState, reason: PlayEndReason): boolean => {
    if (reason === 'ended') return true;
    if (state.durationMs <= 0) return false;
    return state.heardMs >= state.durationMs * COMPLETED_SHARE;
};

const eventId = (startedAt: number): string => (
    `${startedAt.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
);

/**
 * The listen is over. Writes what it was, and forgets it.
 *
 * Returns whether a row was written: a listen under the play threshold writes nothing at all.
 * Calling it twice is safe - the second call has nothing to write.
 */
export const noteListenEnd = async (
    reason: PlayEndReason,
    at: number = Date.now(),
): Promise<PlayEvent | null> => {
    const state = listen;
    reset();
    if (!state || state.heardMs < PLAY_THRESHOLD_MS) return null;

    const completed = isCompleted(state, reason) ? 1 : 0;
    const day = dayOf(state.startedAt);
    const event: PlayEvent = {
        id: eventId(state.startedAt),
        songId: state.songId,
        startedAt: state.startedAt,
        endedAt: at,
        heardMs: state.heardMs,
        durationMs: state.durationMs,
        completed,
        endReason: reason,
        seekCount: state.seekCount,
        day,
        sessionId: currentSessionId(),
        skipKind: classifySkip(state),
    };

    try {
        await appDatabase.transaction('rw', appDatabase.play_events, appDatabase.play_daily, appDatabase.local_music, async () => {
            await appDatabase.play_events.put(event);

            const dailyId = `${day}:${state.songId}`;
            const daily = await appDatabase.play_daily.get(dailyId);
            const row: PlayDaily = daily
                ? {
                    ...daily,
                    plays: daily.plays + 1,
                    completed: daily.completed + completed,
                    skipped: daily.skipped + (completed === 1 ? 0 : 1),
                    heardMs: daily.heardMs + state.heardMs,
                }
                : {
                    id: dailyId,
                    day,
                    songId: state.songId,
                    plays: 1,
                    completed,
                    skipped: completed === 1 ? 0 : 1,
                    heardMs: state.heardMs,
                    legacy: 0,
                };
            await appDatabase.play_daily.put(row);

            const song = await appDatabase.local_music.get(state.songId);
            if (song) {
                await appDatabase.local_music.update(state.songId, {
                    playCount: (song.playCount ?? 0) + 1,
                    completedCount: (song.completedCount ?? 0) + completed,
                    skipCount: (song.skipCount ?? 0) + (completed === 1 ? 0 : 1),
                    totalHeardMs: (song.totalHeardMs ?? 0) + state.heardMs,
                    // The first listen of a song is the earliest one this build saw; a carried-over
                    // day count never invented one, so this is the first real timestamp there is.
                    firstPlayedAt: song.firstPlayedAt === undefined ? state.startedAt : Math.min(song.firstPlayedAt, state.startedAt),
                    lastPlayedAt: Math.max(song.lastPlayedAt ?? 0, at),
                });
            }
        });
    } catch (error) {
        console.error('[History] the listen could not be written:', error);
        return null;
    }

    // Taste comes after the frozen chain, never inside it: a score that fails to write must not
    // roll back a listen that did happen. The store swallows its own failures; the catch here only
    // keeps a broken module from breaking history.
    try {
        await recordAffinityForEvent(event);
    } catch (error) {
        console.warn('[Taste] the affinity write failed:', error);
    }

    // The tables changed under any list that is standing: the explore wall's two sections read
    // them, and one of them may now hold a song it did not a moment ago.
    notifyHistoryChanged();
    return event;
};

/** For tests: forget the listen in progress without writing it. */
export const resetListenForTests = reset;
