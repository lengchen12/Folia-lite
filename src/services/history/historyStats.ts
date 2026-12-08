// src/services/history/historyStats.ts
// What the history can answer, as arithmetic over rows (M3-02c / H2).
//
// Two halves, on purpose:
// - the `compute*` functions are pure: they take the rows they need and a clock, so a test can hand
//   them a fixed day and read an exact number back. Nothing here reads the database or the clock on
//   its own.
// - the `load*` functions are the only place that touches Dexie, and they return rows rather than
//   answers, so a caller can compute several pictures from one read.
//
// The split matters because the dashboard draws seven pictures at once: reading `play_daily` once and
// folding it four ways is cheaper than four queries that each re-read the table.

import { appDatabase } from '../appDatabase';
import type { PlayDaily, PlayEvent } from '../../types/localHistory';
import { DAY_BEGINS_HOUR, dayOf } from './historyDay';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** What a set of day rows adds up to. `completedShare` is 0 when nothing was played, never NaN. */
export type HistoryTotals = {
    plays: number;
    completed: number;
    skipped: number;
    heardMs: number;
    completedShare: number;
    /** How many different songs appear in the rows. */
    songs: number;
};

export type MonthlyTotals = {
    /** `YYYY-MM`, in the listener's own calendar. */
    month: string;
    plays: number;
    completed: number;
    heardMs: number;
};

export type YearlyTotals = {
    year: number;
    plays: number;
    completed: number;
    heardMs: number;
};

/** The day rows add up to one set of numbers. */
export const totalsOf = (daily: readonly PlayDaily[]): HistoryTotals => {
    let plays = 0;
    let completed = 0;
    let skipped = 0;
    let heardMs = 0;
    const songs = new Set<string>();
    for (const row of daily) {
        plays += row.plays;
        completed += row.completed;
        skipped += row.skipped;
        heardMs += row.heardMs;
        songs.add(row.songId);
    }
    return {
        plays,
        completed,
        skipped,
        heardMs,
        completedShare: plays > 0 ? completed / plays : 0,
        songs: songs.size,
    };
};

/**
 * The calendar month a listener's day belongs to.
 *
 * Day numbers are shifted by the device's zone and by the 04:00 boundary, so they are read back
 * through UTC midnight: a day that starts at 04:00 local lands in the same month under any zone once
 * the shift is undone. A day within an hour of a month boundary can therefore be counted in the
 * neighbouring month — the same tolerance the day number itself already has across a DST change.
 */
export const monthOf = (day: number): string => {
    const date = new Date(day * DAY_MS);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** The day rows folded by calendar month, oldest first. */
export const monthlyTotals = (daily: readonly PlayDaily[]): MonthlyTotals[] => {
    const months = new Map<string, MonthlyTotals>();
    for (const row of daily) {
        const month = monthOf(row.day);
        const bucket = months.get(month) ?? { month, plays: 0, completed: 0, heardMs: 0 };
        bucket.plays += row.plays;
        bucket.completed += row.completed;
        bucket.heardMs += row.heardMs;
        months.set(month, bucket);
    }
    return [...months.values()].sort((left, right) => left.month.localeCompare(right.month));
};

/** The day rows folded by calendar year, oldest first. */
export const yearlyTotals = (daily: readonly PlayDaily[]): YearlyTotals[] => {
    const years = new Map<number, YearlyTotals>();
    for (const row of daily) {
        const year = new Date(row.day * DAY_MS).getUTCFullYear();
        const bucket = years.get(year) ?? { year, plays: 0, completed: 0, heardMs: 0 };
        bucket.plays += row.plays;
        bucket.completed += row.completed;
        bucket.heardMs += row.heardMs;
        years.set(year, bucket);
    }
    return [...years.values()].sort((left, right) => left.year - right.year);
};

/**
 * How many listens began in each hour of the day (24 buckets, index 0 = 00:00–00:59 local).
 *
 * Only the detail table can answer this: the day rows do not know an hour. That is why the events are
 * kept for three years while the day rows are kept forever — the hour picture is the one that ages out.
 */
export const hourHistogram = (events: readonly PlayEvent[]): number[] => {
    const hours = new Array<number>(24).fill(0);
    for (const event of events) {
        hours[new Date(event.startedAt).getHours()] += 1;
    }
    return hours;
};

/** How many listens began on each weekday (7 buckets, index 0 = Sunday, as `Date#getDay`). */
export const weekdayHistogram = (events: readonly PlayEvent[]): number[] => {
    const days = new Array<number>(7).fill(0);
    for (const event of events) {
        days[new Date(event.startedAt).getDay()] += 1;
    }
    return days;
};

/**
 * Whole-life weekday totals from the day rows (index 0 = Sunday), weighted by listens.
 *
 * 周度分布要的是「全历史」，所以它看按天表而不是明细表：后者三年就剪，前者永不剪。
 */
export const weekdayDailyHistogram = (daily: readonly PlayDaily[]): number[] => {
    const days = new Array<number>(7).fill(0);
    for (const row of daily) {
        days[((row.day + 4) % 7 + 7) % 7] += row.plays;
    }
    return days;
};

/**
 * 两段播放之间超过这个空档，就算另起一次收听。
 *
 * 十分钟是「起身去倒杯水、换张专辑」的量级：再短会把连续听的同一段切碎，再长会把中间停过
 * 一小时的也算成一段。
 */
export const SESSION_GAP_MS = 10 * 60_000;

export type SessionEvent = { startedAt: number; heardMs: number };

/**
 * 最长的一次「连续收听」，毫秒。
 *
 * 同一首歌听四分钟不是这个数字；用户要的是「一口气连着听了几首」。所以按开始时间排好，
 * 后一首在前一首结束（开始 + 实际收听时长）之后 SESSION_GAP_MS 以内开始，就并进同一段，
 * 段的长度按「第一首开始 → 最后一首结束」的墙钟时间算 —— 那才是人感觉到的「听了多久」。
 */
export const longestSessionMs = (
    events: readonly SessionEvent[],
    gapMs = SESSION_GAP_MS,
): number => {
    if (events.length === 0) return 0;
    const ordered = [...events].sort((left, right) => left.startedAt - right.startedAt);
    let longest = 0;
    let start = 0;
    let end = 0;
    let started = false;
    for (const event of ordered) {
        const until = event.startedAt + Math.max(0, event.heardMs);
        if (!started) {
            start = event.startedAt;
            end = until;
            started = true;
            continue;
        }
        if (event.startedAt - end <= gapMs) {
            end = Math.max(end, until);
            continue;
        }
        longest = Math.max(longest, end - start);
        start = event.startedAt;
        end = until;
    }
    return Math.max(longest, end - start);
};

/** 读明细表（三年内）算最长连续收听；明细被剪掉的部分算不进来。 */
export const loadLongestSessionMs = async (gapMs = SESSION_GAP_MS): Promise<number> => {
    const events: SessionEvent[] = [];
    await appDatabase.play_events
        .orderBy('startedAt')
        .each((event) => {
            events.push({ startedAt: event.startedAt, heardMs: event.heardMs });
        });
    return longestSessionMs(events, gapMs);
};

/**
 * Consecutive days of listening, counted from `today` (a day number, not a timestamp).
 *
 * `current` is the run that ends today, so a day without a listen breaks it — this is the number a
 * streak badge shows, not "the longest run that happens to be recent". `longest` is every run's best.
 */
export const listeningStreak = (
    days: readonly number[],
    today: number,
): { current: number; longest: number } => {
    const unique = [...new Set(days)].sort((left, right) => left - right);
    let longest = 0;
    let run = 0;
    let previous = Number.NaN;
    for (const day of unique) {
        run = day === previous + 1 ? run + 1 : 1;
        longest = Math.max(longest, run);
        previous = day;
    }
    let current = 0;
    if (unique.length > 0 && unique[unique.length - 1] === today) {
        current = 1;
        for (let index = unique.length - 1; index > 0; index -= 1) {
            if (unique[index] - unique[index - 1] !== 1) break;
            current += 1;
        }
    }
    return { current, longest };
};

/** The songs played most, by the day rows. Ties fall back to the song id so a page never reshuffles. */
export const topSongsByPlays = (
    daily: readonly PlayDaily[],
    limit = 50,
): { songId: string; plays: number; completed: number }[] => {
    const songs = new Map<string, { songId: string; plays: number; completed: number }>();
    for (const row of daily) {
        const bucket = songs.get(row.songId) ?? { songId: row.songId, plays: 0, completed: 0 };
        bucket.plays += row.plays;
        bucket.completed += row.completed;
        songs.set(row.songId, bucket);
    }
    return [...songs.values()]
        .sort((left, right) => (
            right.plays - left.plays || left.songId.localeCompare(right.songId)
        ))
        .slice(0, limit);
};

/** One song's own day rows, oldest first: what a bar chart of one track is drawn from. */
export const dailySeriesFor = (daily: readonly PlayDaily[], songId: string): PlayDaily[] => (
    daily
        .filter(row => row.songId === songId)
        .sort((left, right) => left.day - right.day)
);

/** The most recent listens, newest first. `play_events` is the only table that knows the order. */
export const recentEvents = (events: readonly PlayEvent[], limit = 50): PlayEvent[] => (
    [...events].sort((left, right) => right.startedAt - left.startedAt).slice(0, limit)
);

/** Every day row. One read, folded by the compute functions above as often as needed. */
export const loadPlayDaily = (): Promise<PlayDaily[]> => appDatabase.play_daily.toArray();

/**
 * The detail rows from `since` on. The hour and weekday pictures only ever look at the retention
 * window, so this is the read that keeps them from walking three years of rows on every draw.
 */
export const loadPlayEventsSince = (since: number): Promise<PlayEvent[]> => (
    appDatabase.play_events.where('startedAt').aboveOrEqual(since).toArray()
);

/**
 * Every detail row of one listening day, newest first.
 *
 * 天号是「本地日、凌晨 4 点起算」，没法用一条纯算术的反函数求边界：时区偏移随日期变（夏令时），
 * 所以先按锚点前后各放三小时去查区间，再用 `dayOf` 精确过滤一遍。多读的越界行只有个位数。
 */
export const loadPlayEventsForDay = async (day: number): Promise<PlayEvent[]> => {
    const anchor = day * DAY_MS + DAY_BEGINS_HOUR * HOUR_MS;
    const rows = await appDatabase.play_events
        .where('startedAt')
        .between(anchor - 3 * HOUR_MS, anchor + DAY_MS + 3 * HOUR_MS, true, true)
        .toArray();
    return rows
        .filter(row => dayOf(row.startedAt) === day)
        .sort((left, right) => right.startedAt - left.startedAt);
};

/**
 * One song's own recent listens, newest first.
 *
 * 读的是 `[songId+startedAt]` 复合索引，所以这是「一首歌取 20 行」而不是「扫三年明细再筛」。
 * 面板一首歌的历史只值得这么点开销。
 */
export const loadPlayEventsForSong = async (songId: string, limit = 20): Promise<PlayEvent[]> => {
    if (!songId) return [];
    return appDatabase.play_events
        .where('[songId+startedAt]')
        .between([songId, -Infinity], [songId, Infinity], true, true)
        .reverse()
        .limit(limit)
        .toArray();
};

/** One song's counters, as the library's six columns keep them. */
export type SongPlayCount = {
    /** The song's name, so a row can be labelled without reading the song again. */
    name: string;
    /** The credited artist, so a poster row can show two lines without a second read. */
    artist: string;
    plays: number;
    lastPlayedAt: number;
};

/**
 * The counters of every song that has been played at least once: what the familiar and stranger pools
 * rank on. Read from `local_music`, which is the point of keeping the sums there — ranking is an index
 * read, not a fold over the day rows.
 */
export const loadPlayCounts = async (): Promise<Map<string, SongPlayCount>> => {
    const songs = await appDatabase.local_music.toArray();
    const counts = new Map<string, SongPlayCount>();
    for (const song of songs) {
        if (typeof song.playCount !== 'number' || song.playCount <= 0) continue;
        counts.set(song.id, {
            name: song.title || song.id,
            artist: song.importedMetadata.artistNames.join(', '),
            plays: song.playCount,
            lastPlayedAt: typeof song.lastPlayedAt === 'number' ? song.lastPlayedAt : 0,
        });
    }
    return counts;
};

/** How the library credits a song: who it is by, and which album it belongs to. */
export type LibraryCredits = {
    /** Song id → the artist entities it is credited to. */
    artistIdsBySong: Map<string, string[]>;
    /** Song id → its album entity. */
    albumIdBySong: Map<string, string>;
    /**
     * Entity id → the name to show. An entity that was merged away points at the one that absorbed
     * it, so a ranking never shows a name the library has since decided was another name.
     */
    entityNameById: Map<string, string>;
};

/** A merge chain longer than this is a corrupt table, not a merge: stop following it. */
const MERGE_CHAIN_LIMIT = 16;

/**
 * The library's credits, as the artist and album rankings need them.
 *
 * Merges are resolved here rather than in the ranking: two artist rows that were merged into one have
 * to add up under the surviving name, and the ranking should not have to know that happened.
 */
export const loadLibraryCredits = async (): Promise<LibraryCredits> => {
    const [assignments, entities] = await Promise.all([
        appDatabase.local_library_assignments.toArray(),
        appDatabase.local_library_entities.toArray(),
    ]);
    const byId = new Map(entities.map(entity => [entity.id, entity]));
    const nameOf = (id: string): string => {
        let current = byId.get(id);
        for (let step = 0; current?.mergedInto && step < MERGE_CHAIN_LIMIT; step += 1) {
            const next = byId.get(current.mergedInto);
            if (!next || next.id === current.id) break;
            current = next;
        }
        return current?.displayName || id;
    };
    const entityNameById = new Map<string, string>();
    for (const entity of entities) entityNameById.set(entity.id, nameOf(entity.id));
    const artistIdsBySong = new Map<string, string[]>();
    const albumIdBySong = new Map<string, string>();
    for (const assignment of assignments) {
        if (assignment.artistEntityIds.length > 0) {
            artistIdsBySong.set(assignment.songId, assignment.artistEntityIds);
        }
        if (assignment.albumEntityId) albumIdBySong.set(assignment.songId, assignment.albumEntityId);
    }
    return { artistIdsBySong, albumIdBySong, entityNameById };
};
