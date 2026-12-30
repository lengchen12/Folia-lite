// src/services/yearReview/buildYearReview.ts
//
// 年度总结的纯函数层：只吃「日行 + 明细 + 曲库快照 + 歌单」，不碰数据库、不碰 React。
//
// 为什么要在这一层把年月日算清楚，而不是丢给组件：
// 1) 门槛（当年 > 50 条日行）与签名必须在写盘前确定，否则「值不值得更新」没法解释；
// 2) 页面数组是要冻结进记录的，必须可重放、可单测；
// 3) 文案层只允许引用这里算出来的数字，越界就等于编造。
//
// 口径与历史看板保持一致：一天属于哪一年，用它所属的「听众日」（凌晨 4 点换日）。
// 这里的 day 是 `historyDay.ts` 的日序号，不是时间戳。
import type { LocalSong } from '../../types';
import type { PlayDaily, PlayEvent } from '../../types/localHistory';
import { dayOf } from '../history/historyDay';
import type {
    YearReviewAnthemPage,
    YearReviewCreditEntry,
    YearReviewCreditsPage,
    YearReviewDecadeKey,
    YearReviewEncounterPage,
    YearReviewLetterPage,
    YearReviewPage,
    YearReviewRatingsPage,
    YearReviewRecord,
    YearReviewRhythmPage,
    YearReviewScope,
    YearReviewSongSnapshot,
    YearReviewSpanPage,
    YearReviewStats,
    YearReviewTopSongsPage,
    YearReviewUnheardGroup,
    YearReviewUnheardPage,
} from '../../types/yearReview';
import { ratingOfShelf, type SongRating } from '../ratingNames';

export const DAY_MS = 86_400_000;
/** 少于这么多条日行就不给生成：数据太稀，写出来的「这一年」会像假的。 */
export const MIN_REVIEW_DAILY_ROWS = 50;
/** 口径版本：改算法就加一，签名跟着变，旧记录会提示「可更新」。 */
export const SIGNATURE_VERSION = 1;
/** Top 榜与艺人/专辑榜的长度。 */
export const TOP_SONGS_LIMIT = 10;
export const TOP_CREDITS_LIMIT = 5;
/** 遗珠页最多列几首（够填版面，不是全部）。 */
export const UNHEARD_ARTIST_LIMIT = 5;
export const UNHEARD_SONGS_PER_ARTIST = 6;
export const UNHEARD_TOTAL_LIMIT = 30;

/** 一条评级货架的最小形状：不 import LocalPlaylist，免得把整条服务链拖进纯函数测试。 */
export type YearReviewShelf = {
    kind: 'favorite' | 'manual';
    builtinStars?: number;
    name?: string;
    builtin?: boolean;
    songIds: readonly string[];
    createdAt: number;
};

/** 生成一件年度总结需要的全部输入。 */
export type YearReviewSources = {
    daily: readonly PlayDaily[];
    /** 该年的播放明细；三年之外的年份是空数组（作息页会因此缺席）。 */
    events: readonly PlayEvent[];
    songs: readonly LocalSong[];
    playlists: readonly YearReviewShelf[];
    /** 「副本 id → canonical id」；重复导入时歌单、明细、曲库才记得是同一首。 */
    canonicalIds: ReadonlyMap<string, string>;
};

export const dayToDate = (day: number): Date => new Date(day * DAY_MS);

export const yearOfDay = (day: number): number => dayToDate(day).getUTCFullYear();

/**
 * 「现在」属于盘点里的哪一年：直接沿用听众日（设备本地时间 04:00 换日），
 * 与 play_daily.day 的写入口径完全一致，不在跨年边界上产生时区错位。
 */
export const reviewYearOf = (at: number): number => yearOfDay(dayOf(at));

/** 某一年的日序号闭区间（按听众日）。 */
export const yearBounds = (year: number): { from: number; to: number } => ({
    from: Date.UTC(year, 0, 1) / DAY_MS,
    to: Date.UTC(year + 1, 0, 1) / DAY_MS - 1,
});

/** 与 historyStats.monthOf 同一口径（UTC 读回，抵消 4 点换日与设备时区）。 */
export const monthOfDay = (day: number): string => {
    const date = dayToDate(day);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** 这一年有听歌记录的每一天（升序、去重）。 */
export const listeningDaysOfYear = (daily: readonly PlayDaily[], year: number): number[] => {
    const { from, to } = yearBounds(year);
    const days = new Set<number>();
    for (const row of daily) {
        if (row.day >= from && row.day <= to && row.plays > 0) days.add(row.day);
    }
    return [...days].sort((left, right) => left - right);
};

/** 哪几年有记录（降序）：开场页的年份选择只列这些。 */
export const reviewYearsFromDaily = (daily: readonly PlayDaily[]): number[] => {
    const years = new Set<number>();
    for (const row of daily) {
        if (row.plays > 0) years.add(yearOfDay(row.day));
    }
    return [...years].sort((left, right) => right - left);
};

/** 这一年存进去的日行（门槛与签名看行数）。 */
export const dailyRowsOfYear = (daily: readonly PlayDaily[], year: number): PlayDaily[] => {
    const { from, to } = yearBounds(year);
    return daily.filter(row => row.day >= from && row.day <= to);
};

const longestRunOf = (days: readonly number[]): number => {
    let longest = 0;
    let run = 0;
    let previous = Number.NaN;
    for (const day of days) {
        run = day === previous + 1 ? run + 1 : 1;
        longest = Math.max(longest, run);
        previous = day;
    }
    return longest;
};

/**
 * 这一年的全部数字。`today` 是今天的听众日序号（未结束的年份用它当右边界）。
 *
 * `encounterDay` 取的是「有史以来第一次播放」那天，不是这一年——「相遇」讲的是
 * 和这个播放器的关系，跨年才成立；一次都没听过是 null（开场页会换一种说法）。
 */
export const buildYearStats = (
    daily: readonly PlayDaily[],
    year: number,
    today: number,
): YearReviewStats => {
    const rows = dailyRowsOfYear(daily, year);
    const { to } = yearBounds(year);
    const throughDay = Math.min(to, today);

    let plays = 0;
    let completed = 0;
    let skipped = 0;
    let heardMs = 0;
    const songs = new Set<string>();
    let encounterDay: number | null = null;
    for (const row of rows) {
        plays += row.plays;
        completed += row.completed;
        skipped += row.skipped;
        heardMs += row.heardMs;
        if (row.plays > 0) songs.add(row.songId);
    }
    // 相遇日要看全库，不只是这一年。
    for (const row of daily) {
        if (row.plays <= 0) continue;
        if (encounterDay === null || row.day < encounterDay) encounterDay = row.day;
    }

    const days = listeningDaysOfYear(daily, year);
    return {
        year,
        throughDay,
        encounterDay,
        daysListened: days.length,
        plays,
        completed,
        skipped,
        heardMs,
        songs: songs.size,
        longestStreak: longestRunOf(days),
        dailyRows: rows.length,
    };
};

export const canGenerateReview = (stats: YearReviewStats): boolean => (
    stats.dailyRows > MIN_REVIEW_DAILY_ROWS
);

/** 全部生涯（所有保留的 play_daily）的数字。 */
export const buildCareerStats = (
    daily: readonly PlayDaily[],
    today: number,
): YearReviewStats => {
    let plays = 0;
    let completed = 0;
    let skipped = 0;
    let heardMs = 0;
    const songs = new Set<string>();
    const listenedDays = new Set<number>();
    let encounterDay: number | null = null;
    for (const row of daily) {
        plays += row.plays;
        completed += row.completed;
        skipped += row.skipped;
        heardMs += row.heardMs;
        if (row.plays > 0) {
            songs.add(row.songId);
            listenedDays.add(row.day);
            if (encounterDay === null || row.day < encounterDay) encounterDay = row.day;
        }
    }
    const days = [...listenedDays].sort((left, right) => left - right);
    return {
        year: encounterDay === null ? yearOfDay(today) : yearOfDay(encounterDay),
        throughDay: today,
        encounterDay,
        daysListened: days.length,
        plays,
        completed,
        skipped,
        heardMs,
        songs: songs.size,
        longestStreak: longestRunOf(days),
        dailyRows: daily.length,
    };
};

const monthsOf = (daily: readonly PlayDaily[], year: number): YearReviewSpanPage['months'] => {
    const buckets = new Map<string, { month: string; plays: number; heardMs: number }>();
    for (let month = 0; month < 12; month += 1) {
        const key = `${year}-${String(month + 1).padStart(2, '0')}`;
        buckets.set(key, { month: key, plays: 0, heardMs: 0 });
    }
    for (const row of dailyRowsOfYear(daily, year)) {
        const bucket = buckets.get(monthOfDay(row.day));
        if (!bucket) continue;
        bucket.plays += row.plays;
        bucket.heardMs += row.heardMs;
    }
    return [...buckets.values()];
};

const yearBucketsOf = (
    daily: readonly PlayDaily[],
    fromYear: number,
    toYear: number,
): NonNullable<YearReviewSpanPage['yearBuckets']> => {
    const buckets = new Map<number, { year: number; plays: number; heardMs: number }>();
    for (let year = fromYear; year <= toYear; year += 1) {
        buckets.set(year, { year, plays: 0, heardMs: 0 });
    }
    for (const row of daily) {
        const year = yearOfDay(row.day);
        const bucket = buckets.get(year);
        if (!bucket) continue;
        bucket.plays += row.plays;
        bucket.heardMs += row.heardMs;
    }
    return [...buckets.values()];
};

const canonicalOf = (songId: string, canonicalIds: ReadonlyMap<string, string>): string => (
    canonicalIds.get(songId) ?? songId
);

const primaryArtistOf = (song: LocalSong): string => {
    const names = song.importedMetadata.artistNames;
    const cleaned = names.map(name => name.trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned.join(' / ') : '';
};

const albumOf = (song: LocalSong): string => (song.importedMetadata.albumName ?? '').trim();

const titleOf = (song: LocalSong): string => (song.title || song.fileName || song.id).trim();

type SongTally = { plays: number; heardMs: number };

/** 这一年每首歌（按 canonical id）的真实听量。 */
const talliesOfYear = (
    daily: readonly PlayDaily[],
    canonicalIds: ReadonlyMap<string, string>,
    year: number,
): Map<string, SongTally> => {
    const tallies = new Map<string, SongTally>();
    for (const row of dailyRowsOfYear(daily, year)) {
        if (row.plays <= 0) continue;
        const songId = canonicalOf(row.songId, canonicalIds);
        const tally = tallies.get(songId) ?? { plays: 0, heardMs: 0 };
        tally.plays += row.plays;
        tally.heardMs += row.heardMs;
        tallies.set(songId, tally);
    }
    return tallies;
};

/** 全部生涯每首歌（按 canonical id）的听量。 */
const talliesOfAll = (
    daily: readonly PlayDaily[],
    canonicalIds: ReadonlyMap<string, string>,
): Map<string, SongTally> => {
    const tallies = new Map<string, SongTally>();
    for (const row of daily) {
        if (row.plays <= 0) continue;
        const songId = canonicalOf(row.songId, canonicalIds);
        const tally = tallies.get(songId) ?? { plays: 0, heardMs: 0 };
        tally.plays += row.plays;
        tally.heardMs += row.heardMs;
        tallies.set(songId, tally);
    }
    return tallies;
};

/** 曲库快照：canonical id 优先（重复导入时用正本那条的元数据）。 */
const songsById = (songs: readonly LocalSong[], canonicalIds: ReadonlyMap<string, string>): Map<string, LocalSong> => {
    const index = new Map<string, LocalSong>();
    for (const song of songs) {
        const id = canonicalOf(song.id, canonicalIds);
        const existing = index.get(id);
        if (!existing || song.id === id) index.set(id, song);
    }
    return index;
};

const snapshotOf = (song: LocalSong, tally: SongTally): YearReviewSongSnapshot => ({
    id: song.id,
    title: titleOf(song),
    artist: primaryArtistOf(song),
    album: albumOf(song),
    coverAssetId: song.localCoverAssetId ?? null,
    durationMs: song.duration,
    year: typeof song.releaseYear === 'number' ? song.releaseYear : null,
    plays: tally.plays,
    heardMs: tally.heardMs,
});

const rankedSnapshots = (sources: YearReviewSources, year: number): YearReviewSongSnapshot[] => {
    const tallies = talliesOfYear(sources.daily, sources.canonicalIds, year);
    return rankedSnapshotsOf(sources, tallies);
};

const rankedSnapshotsOf = (
    sources: YearReviewSources,
    tallies: ReadonlyMap<string, SongTally>,
): YearReviewSongSnapshot[] => {
    const catalog = songsById(sources.songs, sources.canonicalIds);
    const rows: YearReviewSongSnapshot[] = [];
    for (const [songId, tally] of tallies) {
        const song = catalog.get(songId);
        if (!song) continue;
        rows.push(snapshotOf(song, tally));
    }
    return rows.sort((left, right) => (
        right.plays - left.plays
        || right.heardMs - left.heardMs
        || left.title.localeCompare(right.title)
    ));
};

const buildRhythmPage = (events: readonly PlayEvent[]): YearReviewRhythmPage | null => {
    if (events.length === 0) return null;
    const hours = new Array<number>(24).fill(0);
    const weekdays = new Array<number>(7).fill(0);
    let lateNightPlays = 0;
    for (const event of events) {
        const at = new Date(event.startedAt);
        const hour = at.getHours();
        hours[hour] += 1;
        // 周一在最前：getDay() 的 0 是周日。
        weekdays[(at.getDay() + 6) % 7] += 1;
        if (hour < 6) lateNightPlays += 1;
    }
    const peakOf = (values: readonly number[]): number | null => {
        let best: number | null = null;
        values.forEach((value, index) => {
            if (value <= 0) return;
            if (best === null || value > values[best]) best = index;
        });
        return best;
    };
    return {
        kind: 'rhythm',
        key: 'rhythm',
        hours,
        weekdays,
        lateNightPlays,
        peakHour: peakOf(hours),
        peakWeekday: peakOf(weekdays),
    };
};

const buildSpanPage = (
    stats: YearReviewStats,
    daily: readonly PlayDaily[],
    events: readonly PlayEvent[],
): YearReviewSpanPage => {
    let longestSessionMs: number | null = null;
    for (const event of events) {
        if (longestSessionMs === null || event.heardMs > longestSessionMs) longestSessionMs = event.heardMs;
    }
    return {
        kind: 'span',
        key: 'span',
        year: stats.year,
        plays: stats.plays,
        completed: stats.completed,
        songs: stats.songs,
        heardMs: stats.heardMs,
        daysListened: stats.daysListened,
        longestStreak: stats.longestStreak,
        longestSessionMs,
        months: monthsOf(daily, stats.year),
    };
};

const buildCareerSpanPage = (
    stats: YearReviewStats,
    daily: readonly PlayDaily[],
    events: readonly PlayEvent[],
    today: number,
): YearReviewSpanPage => {
    let longestSessionMs: number | null = null;
    for (const event of events) {
        if (longestSessionMs === null || event.heardMs > longestSessionMs) longestSessionMs = event.heardMs;
    }
    const toYear = Math.max(stats.year, yearOfDay(today));
    return {
        kind: 'span',
        key: 'span',
        year: stats.year,
        plays: stats.plays,
        completed: stats.completed,
        songs: stats.songs,
        heardMs: stats.heardMs,
        daysListened: stats.daysListened,
        longestStreak: stats.longestStreak,
        longestSessionMs,
        months: [],
        yearBuckets: yearBucketsOf(daily, stats.year, toYear),
    };
};

const buildAnthemPage = (
    ranked: readonly YearReviewSongSnapshot[],
    events: readonly PlayEvent[],
    canonicalIds: ReadonlyMap<string, string>,
): YearReviewAnthemPage | null => {
    const anthem = ranked.at(0);
    if (!anthem) return null;
    let firstPlayedAt: number | null = null;
    let lastPlayedAt: number | null = null;
    for (const event of events) {
        if (canonicalOf(event.songId, canonicalIds) !== anthem.id) continue;
        if (firstPlayedAt === null || event.startedAt < firstPlayedAt) firstPlayedAt = event.startedAt;
        if (lastPlayedAt === null || event.startedAt > lastPlayedAt) lastPlayedAt = event.startedAt;
    }
    return { kind: 'anthem', key: 'anthem', song: anthem, firstPlayedAt, lastPlayedAt };
};

const buildCareerAnthemPage = (
    ranked: readonly YearReviewSongSnapshot[],
    daily: readonly PlayDaily[],
    events: readonly PlayEvent[],
    canonicalIds: ReadonlyMap<string, string>,
): YearReviewAnthemPage | null => {
    const anthem = ranked.at(0);
    if (!anthem) return null;
    let firstPlayedAt: number | null = null;
    let lastPlayedAt: number | null = null;
    let firstPlayedDay: number | null = null;
    let lastPlayedDay: number | null = null;
    for (const event of events) {
        if (canonicalOf(event.songId, canonicalIds) !== anthem.id) continue;
        if (firstPlayedAt === null || event.startedAt < firstPlayedAt) firstPlayedAt = event.startedAt;
        if (lastPlayedAt === null || event.startedAt > lastPlayedAt) lastPlayedAt = event.startedAt;
    }
    for (const row of daily) {
        if (row.plays <= 0 || canonicalOf(row.songId, canonicalIds) !== anthem.id) continue;
        if (firstPlayedDay === null || row.day < firstPlayedDay) firstPlayedDay = row.day;
        if (lastPlayedDay === null || row.day > lastPlayedDay) lastPlayedDay = row.day;
    }
    return {
        kind: 'anthem',
        key: 'anthem',
        song: anthem,
        firstPlayedAt,
        lastPlayedAt,
        firstPlayedDay,
        lastPlayedDay,
    };
};

const buildTopSongsPage = (ranked: readonly YearReviewSongSnapshot[]): YearReviewTopSongsPage | null => {
    if (ranked.length === 0) return null;
    return { kind: 'top-songs', key: 'top-songs', songs: ranked.slice(0, TOP_SONGS_LIMIT) };
};

const decadesOf = (snapshots: readonly YearReviewSongSnapshot[]): YearReviewCreditsPage['decades'] => {
    const buckets: Record<YearReviewDecadeKey, number> = {
        'pre-1980': 0,
        '1980s': 0,
        '1990s': 0,
        '2000s': 0,
        '2010s': 0,
        '2020s': 0,
        unknown: 0,
    };
    for (const snapshot of snapshots) {
        const year = snapshot.year;
        if (year === null || !Number.isFinite(year)) {
            buckets.unknown += snapshot.plays;
            continue;
        }
        if (year < 1980) buckets['pre-1980'] += snapshot.plays;
        else if (year < 1990) buckets['1980s'] += snapshot.plays;
        else if (year < 2000) buckets['1990s'] += snapshot.plays;
        else if (year < 2010) buckets['2000s'] += snapshot.plays;
        else if (year < 2020) buckets['2010s'] += snapshot.plays;
        else buckets['2020s'] += snapshot.plays;
    }
    return (Object.keys(buckets) as YearReviewDecadeKey[]).map(key => ({ key, plays: buckets[key] }));
};

const topCredits = (counts: Map<string, number>): YearReviewCreditEntry[] => (
    [...counts.entries()]
        .map(([name, plays]) => ({ name, plays }))
        .sort((left, right) => right.plays - left.plays || left.name.localeCompare(right.name))
        .slice(0, TOP_CREDITS_LIMIT)
);

const buildCreditsPage = (ranked: readonly YearReviewSongSnapshot[]): YearReviewCreditsPage | null => {
    if (ranked.length === 0) return null;
    const artists = new Map<string, number>();
    const albums = new Map<string, { plays: number; artist: string }>();
    for (const snapshot of ranked) {
        if (snapshot.artist) artists.set(snapshot.artist, (artists.get(snapshot.artist) ?? 0) + snapshot.plays);
        if (snapshot.album) {
            const key = `${snapshot.artist}\u0000${snapshot.album}`;
            const bucket = albums.get(key) ?? { plays: 0, artist: snapshot.artist };
            bucket.plays += snapshot.plays;
            albums.set(key, bucket);
        }
    }
    const albumRows = [...albums.entries()]
        .map(([key, value]) => ({ name: key.split('\u0000')[1], artist: value.artist, plays: value.plays }))
        .sort((left, right) => right.plays - left.plays || left.name.localeCompare(right.name))
        .slice(0, TOP_CREDITS_LIMIT);
    return {
        kind: 'credits',
        key: 'credits',
        artists: topCredits(artists),
        albums: albumRows,
        decades: decadesOf(ranked),
    };
};

const ratingsCountsOf = (
    playlists: readonly YearReviewShelf[],
    canonicalIds: ReadonlyMap<string, string>,
): Array<{ rating: SongRating; songs: number }> => {
    const highest = new Map<string, SongRating>();
    for (const playlist of playlists) {
        const rating = ratingOfShelf(playlist);
        if (rating === null) continue;
        for (const rawId of playlist.songIds) {
            const songId = canonicalOf(rawId, canonicalIds);
            const current = highest.get(songId);
            if (current === undefined || rating > current) highest.set(songId, rating);
        }
    }
    return ([5, 4, 3, 2, 1] as SongRating[]).map(rating => ({
        rating,
        songs: [...highest.values()].filter(value => value === rating).length,
    }));
};

const buildRatingsPage = (
    playlists: readonly YearReviewShelf[],
    canonicalIds: ReadonlyMap<string, string>,
    year: number,
): YearReviewRatingsPage | null => {
    const counts = ratingsCountsOf(playlists, canonicalIds);
    const { from } = yearBounds(year);
    const yearStartMs = from * DAY_MS;
    const yearEndMs = (yearBounds(year).to + 1) * DAY_MS;
    const newPlaylists = playlists.filter(playlist => (
        !playlist.builtin && playlist.createdAt >= yearStartMs && playlist.createdAt < yearEndMs
    )).length;
    if (counts.every(row => row.songs === 0) && newPlaylists === 0) return null;
    return { kind: 'ratings', key: 'ratings', counts, newPlaylists };
};

const buildCareerRatingsPage = (
    playlists: readonly YearReviewShelf[],
    canonicalIds: ReadonlyMap<string, string>,
): YearReviewRatingsPage | null => {
    const counts = ratingsCountsOf(playlists, canonicalIds);
    const newPlaylists = playlists.filter(playlist => !playlist.builtin).length;
    if (counts.every(row => row.songs === 0) && newPlaylists === 0) return null;
    return { kind: 'ratings', key: 'ratings', counts, newPlaylists };
};

const unheardPageOf = (
    sources: YearReviewSources,
    tallies: ReadonlyMap<string, SongTally>,
): YearReviewUnheardPage | null => {
    const catalog = songsById(sources.songs, sources.canonicalIds);
    if (catalog.size === 0) return null;

    const artistOf = (song: LocalSong): string => primaryArtistOf(song) || 'Unknown artist';
    const playsByArtist = new Map<string, number>();
    const playedSongs = new Set<string>();
    for (const [songId, tally] of tallies) {
        if (tally.plays <= 0) continue;
        playedSongs.add(songId);
        const song = catalog.get(songId);
        if (!song) continue;
        const artist = artistOf(song);
        playsByArtist.set(artist, (playsByArtist.get(artist) ?? 0) + tally.plays);
    }
    // 熟悉的歌手 = 这一年听得最多的那几位。它们名下没播过的歌才值得推荐：
    // 推荐陌生人唱的陌生歌没有意义，推荐你已经在听的歌手，你才可能在下一首里留下。
    const familiar = [...playsByArtist.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .slice(0, UNHEARD_ARTIST_LIMIT);
    if (familiar.length === 0) return null;

    const songsByArtist = new Map<string, LocalSong[]>();
    for (const song of catalog.values()) {
        if (playedSongs.has(song.id)) continue;
        const artist = artistOf(song);
        const bucket = songsByArtist.get(artist);
        if (bucket) bucket.push(song);
        else songsByArtist.set(artist, [song]);
    }

    const groups: YearReviewUnheardGroup[] = [];
    let unheardTotal = 0;
    let budget = UNHEARD_TOTAL_LIMIT;
    for (const [artist, plays] of familiar) {
        const candidates = songsByArtist.get(artist) ?? [];
        if (candidates.length === 0) continue;
        unheardTotal += candidates.length;
        if (budget <= 0) continue;
        candidates.sort((left, right) => (
            (left.playCount ?? 0) - (right.playCount ?? 0)
            || right.addedAt - left.addedAt
            || titleOf(left).localeCompare(titleOf(right))
        ));
        const picked = candidates.slice(0, Math.min(UNHEARD_SONGS_PER_ARTIST, budget));
        budget -= picked.length;
        groups.push({
            artist,
            plays,
            songs: picked.map(song => snapshotOf(song, { plays: 0, heardMs: 0 })),
        });
    }
    if (groups.length === 0) return null;
    return {
        kind: 'unheard',
        key: 'unheard',
        familiarArtists: familiar.length,
        unheardTotal,
        groups,
    };
};

const buildUnheardPage = (
    sources: YearReviewSources,
    year: number,
): YearReviewUnheardPage | null => (
    unheardPageOf(sources, talliesOfYear(sources.daily, sources.canonicalIds, year))
);

const letterOf = (): YearReviewLetterPage => ({ kind: 'letter', key: 'letter' });

/**
 * 从数字变成页面。页面 key 必须稳定（文案按 key 存），所以这里的顺序就是翻页顺序。
 *
 * 缺数据的页直接不放进去，而不是画一张空页：三年之外的年份没有明细（作息缺席），
 * 全新库可能没有评级（收藏页缺席）。少一页不会让人以为数据错了，空页会。
 */
export const buildYearPages = (
    stats: YearReviewStats,
    sources: YearReviewSources,
    today: number,
): YearReviewPage[] => {
    const encounter: YearReviewEncounterPage = {
        kind: 'encounter',
        key: 'encounter',
        firstDay: stats.encounterDay ?? yearBounds(stats.year).from,
        daysSinceFirstDay: Math.max(0, today - (stats.encounterDay ?? today)),
        daysListened: stats.daysListened,
    };
    const ranked = rankedSnapshots(sources, stats.year);
    const pages: YearReviewPage[] = [encounter, buildSpanPage(stats, sources.daily, sources.events)];
    const rhythm = buildRhythmPage(sources.events);
    if (rhythm) pages.push(rhythm);
    const anthem = buildAnthemPage(ranked, sources.events, sources.canonicalIds);
    if (anthem) pages.push(anthem);
    const topSongs = buildTopSongsPage(ranked);
    if (topSongs) pages.push(topSongs);
    const credits = buildCreditsPage(ranked);
    if (credits) pages.push(credits);
    const ratings = buildRatingsPage(sources.playlists, sources.canonicalIds, stats.year);
    if (ratings) pages.push(ratings);
    const unheard = buildUnheardPage(sources, stats.year);
    if (unheard) pages.push(unheard);
    pages.push(letterOf());
    return pages;
};

/** 生涯汇总的九页：与年度同版式，但统计全部生涯（明细只来自保留的最近三年）。 */
export const buildCareerPages = (
    stats: YearReviewStats,
    sources: YearReviewSources,
    today: number,
): YearReviewPage[] => {
    const encounter: YearReviewEncounterPage = {
        kind: 'encounter',
        key: 'encounter',
        firstDay: stats.encounterDay ?? today,
        daysSinceFirstDay: Math.max(0, today - (stats.encounterDay ?? today)),
        daysListened: stats.daysListened,
    };
    const tallies = talliesOfAll(sources.daily, sources.canonicalIds);
    const ranked = rankedSnapshotsOf(sources, tallies);
    const pages: YearReviewPage[] = [encounter, buildCareerSpanPage(stats, sources.daily, sources.events, today)];
    const rhythm = buildRhythmPage(sources.events);
    if (rhythm) pages.push(rhythm);
    const anthem = buildCareerAnthemPage(ranked, sources.daily, sources.events, sources.canonicalIds);
    if (anthem) pages.push(anthem);
    const topSongs = buildTopSongsPage(ranked);
    if (topSongs) pages.push(topSongs);
    const credits = buildCreditsPage(ranked);
    if (credits) pages.push(credits);
    const ratings = buildCareerRatingsPage(sources.playlists, sources.canonicalIds);
    if (ratings) pages.push(ratings);
    const unheard = unheardPageOf(sources, tallies);
    if (unheard) pages.push(unheard);
    pages.push(letterOf());
    return pages;
};

export const reviewSignature = (stats: YearReviewStats, scope: YearReviewScope = 'year'): string => (
    scope === 'career'
        ? [SIGNATURE_VERSION, 'career', stats.throughDay, stats.dailyRows, stats.plays, stats.songs].join('|')
        : [SIGNATURE_VERSION, stats.year, stats.throughDay, stats.dailyRows, stats.plays, stats.songs].join('|')
);

/** 纯拼装：给定来源与今天，得到一条可以写盘的记录（文案先留模板空串，P4 再填）。 */
export const buildYearReviewRecord = (
    sources: YearReviewSources,
    year: number,
    today: number,
    generatedAt = Date.now(),
): YearReviewRecord => {
    const stats = buildYearStats(sources.daily, year, today);
    return {
        id: String(year),
        scope: 'year',
        year,
        generatedAt,
        throughDay: stats.throughDay,
        signature: reviewSignature(stats),
        pages: buildYearPages(stats, sources, today),
        stats,
        prose: { source: 'template', opening: '', pages: {}, essay: '' },
    };
};

/** 跨整个生涯的汇总记录；id 固定为 'career'，不参与年度列表与任何清理。 */
export const buildCareerReviewRecord = (
    sources: YearReviewSources,
    today: number,
    generatedAt = Date.now(),
): YearReviewRecord => {
    const stats = buildCareerStats(sources.daily, today);
    return {
        id: 'career',
        scope: 'career',
        year: stats.year,
        generatedAt,
        throughDay: stats.throughDay,
        signature: reviewSignature(stats, 'career'),
        pages: buildCareerPages(stats, sources, today),
        stats,
        prose: { source: 'template', opening: '', pages: {}, essay: '' },
    };
};
