import type { LocalSong } from '../../types';
import {
    familiarArtistDeepCutsOf,
    familiarityOf,
    lovedSongsOf,
    strangerNeverPlayedOf,
    strangerStaleOf,
    type DiscoverWeights,
} from './familiarity';
import { seededRandom } from './seededDraw';

// src/services/discover/todayPicks.ts
// 今日推荐: one day's twenty songs, in five shares. Where the other playlists answer one question
// each, this one answers five at once and promises the whole page is a listening order: something
// you dropped, something new, something uncharted, a deep cut of an artist you know, and what you
// like right now. The shares are the point — a page that is half favourites and half discovery is
// a different promise from "here are twenty songs".
//
// Pure: songs, the moment and a seed come in, twenty picks come out. The same seed always gives the
// same twenty, so 「换一批」 and the day's own draw are the only two things that move it.

const DAY_MS = 24 * 60 * 60 * 1000;

/** How many songs the page holds. */
export const TODAY_PICK_SIZE = 20;

/** 「最近没听过」 and 「新入库」 both look back this far. */
export const TODAY_PICK_WINDOW_MS = 30 * DAY_MS;

/** A song played this recently is not "dropped" yet, and an import played this much is not "new". */
export const TODAY_PICK_QUIET_MS = 30 * DAY_MS;
export const TODAY_PICK_FRESH_MAX_PLAYS = 1;

export const TODAY_PICK_REASONS = ['missed', 'fresh', 'stranger', 'deep-cut', 'loved'] as const;

export type TodayPickReason = (typeof TODAY_PICK_REASONS)[number];

/** The five shares, adding up to 1: 10 / 10 / 10 / 20 / 50. */
export const TODAY_PICK_SHARES: Readonly<Record<TodayPickReason, number>> = {
    missed: 0.1,
    fresh: 0.1,
    stranger: 0.1,
    'deep-cut': 0.2,
    loved: 0.5,
};

export type TodayPick = {
    song: LocalSong;
    /** Why this song is on the page; the card says it in one word, the review says it in a sentence. */
    reason: TodayPickReason;
};

export type TodayPickInput = {
    songs: readonly LocalSong[];
    now: number;
    seed: number;
    weights?: DiscoverWeights;
    mutedIds?: ReadonlySet<string>;
};

/**
 * The five shares as whole songs, by the largest remainders, so they add up to `size` exactly and
 * the rounding does not always fall on the same bucket: twenty songs give 2 / 2 / 2 / 4 / 10.
 */
export const todayPickCounts = (size: number = TODAY_PICK_SIZE): Record<TodayPickReason, number> => {
    const exact = TODAY_PICK_REASONS.map(reason => ({ reason, exact: TODAY_PICK_SHARES[reason] * size }));
    const counts = Object.fromEntries(
        exact.map(({ reason, exact: value }) => [reason, Math.floor(value)]),
    ) as Record<TodayPickReason, number>;
    let left = size - TODAY_PICK_REASONS.reduce((sum, reason) => sum + counts[reason], 0);
    const byRemainder = [...exact].sort((left, right) => (right.exact % 1) - (left.exact % 1));
    for (const { reason } of byRemainder) {
        if (left <= 0) break;
        counts[reason] += 1;
        left -= 1;
    }
    return counts;
};

const shuffle = <T>(items: readonly T[], seed: number): T[] => {
    const random = seededRandom(seed);
    const result = [...items];
    for (let index = result.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(random() * (index + 1));
        const held = result[index];
        result[index] = result[swap];
        result[swap] = held;
    }
    return result;
};

const lastPlayedOf = (song: LocalSong): number => (typeof song.lastPlayedAt === 'number' ? song.lastPlayedAt : 0);
const playsOf = (song: LocalSong): number => (typeof song.playCount === 'number' ? song.playCount : 0);

/** 之前听过、最近没听: heard before, quiet for a month, the ones you liked most first. */
const missedSongsOf = (songs: readonly LocalSong[], now: number): LocalSong[] => songs
    .filter(song => playsOf(song) > 0 && lastPlayedOf(song) > 0 && now - lastPlayedOf(song) >= TODAY_PICK_QUIET_MS)
    .sort((left, right) => (
        familiarityOf(right, now) - familiarityOf(left, now)
        || lastPlayedOf(left) - lastPlayedOf(right)
        || left.id.localeCompare(right.id)
    ));

/** 新入库: imported in the window, barely touched. */
const freshSongsOf = (songs: readonly LocalSong[], now: number): LocalSong[] => songs
    .filter(song => song.addedAt >= now - TODAY_PICK_WINDOW_MS && playsOf(song) <= TODAY_PICK_FRESH_MAX_PLAYS)
    .sort((left, right) => right.addedAt - left.addedAt || left.id.localeCompare(right.id));

/**
 * The pools, in the order the shares are filled. `stranger` is two questions merged (never played,
 * and played once half a year ago) so the share is one pool of equal strangers rather than two.
 */
const poolsOf = ({ songs, now, weights, mutedIds }: TodayPickInput): Record<TodayPickReason, LocalSong[]> => ({
    missed: missedSongsOf(songs, now),
    fresh: freshSongsOf(songs, now),
    stranger: [
        ...strangerNeverPlayedOf({ songs, now, weights, mutedIds }),
        ...strangerStaleOf({ songs, now, weights }),
    ],
    'deep-cut': familiarArtistDeepCutsOf({ songs, now, weights }),
    loved: lovedSongsOf({ songs, now, weights }),
});

/**
 * The day's twenty, five shares in a row, each drawn from its own pool with the seed.
 *
 * A share whose pool runs dry does not shrink the page: what is missing is filled from the rest of
 * the library, in the taste model's order, so a small or one-sided library still gets twenty songs
 * — the shortfall lands on 喜欢你 rather than on an empty card.
 */
export const drawTodayPicks = (input: TodayPickInput): TodayPick[] => {
    const { songs, now, seed, weights } = input;
    const counts = todayPickCounts();
    const pools = poolsOf(input);
    const taken = new Set<string>();
    const picks: TodayPick[] = [];
    const takeFrom = (reason: TodayPickReason, source: readonly LocalSong[], count: number): void => {
        let drawn = 0;
        for (const song of shuffle(source, seed + TODAY_PICK_REASONS.indexOf(reason) + 1)) {
            if (drawn >= count) return;
            if (taken.has(song.id)) continue;
            taken.add(song.id);
            picks.push({ song, reason });
            drawn += 1;
        }
    };

    for (const reason of TODAY_PICK_REASONS) {
        takeFrom(reason, pools[reason], counts[reason]);
    }
    if (picks.length < TODAY_PICK_SIZE) {
        takeFrom('loved', lovedSongsOf({ songs, now, weights }), TODAY_PICK_SIZE - picks.length);
    }
    if (picks.length < TODAY_PICK_SIZE) {
        // The taste model knows nothing about these yet: fall back to the whole library, shuffled.
        takeFrom('stranger', songs, TODAY_PICK_SIZE - picks.length);
    }
    return picks;
};

/** The picks of one share, in the order they were drawn. */
/** The section id a reason is drawn into, so a built page can be read back as picks. */
export const TODAY_PICK_SECTION_OF: Readonly<Record<TodayPickReason, string>> = {
    missed: 'discover-today-missed',
    fresh: 'discover-today-fresh',
    stranger: 'discover-today-stranger',
    'deep-cut': 'discover-today-deepcut',
    loved: 'discover-today-loved',
};

/** The reason a page section stands for, or null for a section that is not one of the five. */
export const todayPickReasonOfSection = (sectionId: string): TodayPickReason | null => (
    TODAY_PICK_REASONS.find(reason => TODAY_PICK_SECTION_OF[reason] === sectionId) ?? null
);

export const picksOfReason = (picks: readonly TodayPick[], reason: TodayPickReason): LocalSong[] => (
    picks.filter(pick => pick.reason === reason).map(pick => pick.song)
);
