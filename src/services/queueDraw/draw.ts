// src/services/queueDraw/draw.ts
// Draws a queue out of whatever pool a mode hands over: take the songs the tier asks for, then let the
// duration nudge that count up or down. Nothing here changes a song's tempo or trims it; the total
// is allowed to land anywhere inside a band around the target.
//
// The rules, in the order they are applied:
//   1. count first — shuffle the whole library and take the target number of songs;
//   2. too short — keep drawing until the total passes the lower bound;
//   3. too long — drop from the tail until it falls under the upper bound, never below a floor;
//   4. not enough songs — deal more rounds, each shuffled on its own, never the same song twice in a
//      row and never the same song opening the next round that closed the previous one.

import type { SongResult } from '../../types';
import { isLocalPlaybackSong } from '../../utils/appPlaybackGuards';
import { shuffleTake } from './shuffle';
import type { QueueDrawTier } from './sizes';

export type QueueDrawInput<T> = {
    /** Whatever the mode considers playable. May hold fewer songs than the target. */
    pool: readonly T[];
    target: QueueDrawTier;
    /** Injected in tests; production uses Math.random. */
    random?: () => number;
    /**
     * How long an item takes, in ms. Defaults to reading a `SongResult`, which lets a caller deal in
     * raw library records and only convert the handful that were actually drawn.
     */
    durationMsOf?: (item: T) => number;
    /** Identity of an item, for the "no song twice in a row" rule. */
    keyOf?: (item: T) => string;
};

export type QueueDrawResult<T> = {
    /** Ready to play: index 0 is where playback starts. */
    songs: T[];
    /** How many songs the tier asked for, before the duration moved it. */
    targetCount: number;
    totalMs: number;
    /** True when the library ran out and a song was dealt more than once. */
    repeated: boolean;
};

/** A song whose duration the scanner could not read still takes up room. */
const ASSUMED_TRACK_MS = 3 * 60_000;
/** Below this share of the target the queue is "too short" and grows. */
const LOWER_SHARE = 0.85;
/** Above this share it is "too long" and shrinks. */
const UPPER_SHARE = 1.2;
/** Shrinking stops here, so a size of 40 cannot collapse into a handful. */
const KEEP_SHARE = 0.6;

/** Identity of a song inside a queue: the local record when there is one. */
const songKeyOf = (song: SongResult | undefined): string => {
    if (!song) {
        return '';
    }
    return isLocalPlaybackSong(song) ? `local:${song.localRef.songId}` : `id:${String(song.id)}`;
};

const songDurationOf = (song: SongResult): number => (
    Number.isFinite(song.durationMs) && song.durationMs > 0 ? song.durationMs : ASSUMED_TRACK_MS
);

/**
 * Deals `count` songs out of `pool`, wrapping around as needed. Each wrap shuffles again and swaps
 * its first song away when that would repeat the song the previous round ended on.
 */
const deal = <T>(pool: readonly T[], count: number, random: () => number, keyOf: (item: T) => string): T[] => {
    const songs: T[] = [];
    while (songs.length < count) {
        const round = shuffleTake(pool, pool.length, random);
        const previous = songs[songs.length - 1];
        if (round.length > 1 && previous !== undefined && keyOf(round[0]) === keyOf(previous)) {
            const at = 1 + Math.floor(random() * (round.length - 1));
            const first = round[0];
            round[0] = round[at];
            round[at] = first;
        }
        for (const song of round) {
            songs.push(song);
            if (songs.length >= count) {
                break;
            }
        }
    }
    return songs;
};

/** Draws the queue a mode plays, or null when the pool is empty. */
export const drawQueue = <T,>({
    pool,
    target,
    random = Math.random,
    durationMsOf = songDurationOf as (item: T) => number,
    keyOf = songKeyOf as (item: T) => string,
}: QueueDrawInput<T>): QueueDrawResult<T> | null => {
    if (pool.length === 0) {
        return null;
    }

    const targetCount = target.songs;
    const targetMs = target.minutes * 60_000;
    const mostCount = Math.max(targetCount, target.maxSongs);
    const leastCount = Math.max(1, Math.min(targetCount, Math.ceil(targetCount * KEEP_SHARE)));

    // Dealt once to the widest count the duration could ask for, then trimmed by prefix sums, so a
    // song is never dealt twice just because the band moved.
    const dealt = deal(pool, mostCount, random, keyOf);
    const totals: number[] = [];
    let running = 0;
    for (const song of dealt) {
        running += durationMsOf(song);
        totals.push(running);
    }

    let count = Math.min(targetCount, dealt.length);
    while (count < dealt.length && totals[count - 1] < targetMs * LOWER_SHARE) {
        count += 1;
    }
    while (count > leastCount && totals[count - 1] > targetMs * UPPER_SHARE) {
        count -= 1;
    }

    const songs = dealt.slice(0, count);
    const seen = new Set<string>();
    let repeated = false;
    for (const song of songs) {
        const key = keyOf(song);
        if (seen.has(key)) {
            repeated = true;
            break;
        }
        seen.add(key);
    }

    return {
        songs,
        targetCount,
        totalMs: count > 0 ? totals[count - 1] : 0,
        repeated,
    };
};
