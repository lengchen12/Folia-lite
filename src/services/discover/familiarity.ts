import type { LocalSong } from '../../types';
import type { PlayDaily } from '../../types/localHistory';
import { dayOf } from '../history/historyDay';
import { albumTracksOf, groupSongsByAlbum, type AlbumBucket } from './albums';
import { DISCOVER_SECTION_LIMIT } from './limits';
import { seededRandom } from './seededDraw';

// src/services/discover/familiarity.ts
// 熟悉 / 陌生: the two discovery modes that are not "a different random seed" (M3-06b).
//
// Familiar asks "what have you liked enough to want again, and which corners of it have you not
// heard yet". Stranger asks "what have you never touched, or touched once and left". Both are pure
// functions of the library, the day rows, the moment, and (optionally) the taste model's weights.
//
// The taste model only ranks: the thresholds below decide *whether* a song belongs to a block, the
// weights decide *where in it* it sits. With no affinity rows (a fresh library, the taste feature
// switched off) the same blocks come out of `familiarityOf` — the page never depends on the model
// having learned anything yet.

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** 最近常听: plays inside this window count as "recent". */
export const DISCOVER_FAMILIAR_RECENT_WINDOW_MS = 30 * DAY_MS;
export const DISCOVER_FAMILIAR_RECENT_MIN_PLAYS = 2;

/** 以前常听: enough plays, and quiet for this long. */
export const DISCOVER_FAMILIAR_PAST_MIN_PLAYS = 5;
export const DISCOVER_FAMILIAR_PAST_QUIET_MS = 90 * DAY_MS;
/** Rows that only ever knew a day count have no `lastPlayedAt`; total time stands in for it. */
export const DISCOVER_FAMILIAR_PAST_MIN_HEARD_MS = 10 * 60_000;

/** 把这张补全: a real album, mostly heard, with something left in it. */
export const DISCOVER_FAMILIAR_ALBUM_MIN_TRACKS = 4;
export const DISCOVER_FAMILIAR_ALBUM_MIN_HEARD_SHARE = 0.7;

/** 熟悉歌手的生歌: how many artists by listening time, and how many songs they need to have. */
export const DISCOVER_FAMILIAR_ARTIST_TOP = 8;
export const DISCOVER_FAMILIAR_ARTIST_MIN_SONGS = 2;

/** 很久没听: played at least once, and not for this long. */
export const DISCOVER_STRANGER_STALE_MS = 180 * DAY_MS;

/** 整张没碰过: an album with almost no plays on it at all. */
export const DISCOVER_STRANGER_ALBUM_MIN_TRACKS = 4;
export const DISCOVER_STRANGER_ALBUM_MAX_PLAYS = 1;

/** 新入库未播: imported recently and still unplayed. */
export const DISCOVER_STRANGER_NEW_WINDOW_MS = 30 * DAY_MS;

/** The parts of a song's counters the score reads. */
export type FamiliarityStats = {
    playCount?: number;
    completedCount?: number;
    totalHeardMs?: number;
    lastPlayedAt?: number;
};

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

const finiteOrZero = (value: number | undefined): number => (
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
);

/** The score's scale constants: 20 plays, one hour heard, one month of recency. */
const PLAYS_FULL = 20;
const HEARD_FULL_MS = HOUR_MS;
const RECENCY_FULL_MS = 30 * DAY_MS;

/**
 * How familiar a song is, 0–100, from the six counters `local_music` carries.
 *
 * 40 for how often it was played (20 plays fills this), 25 for how often it was played to the end,
 * 20 for time heard (an hour fills this), 15 for recency (a month of silence spends it). This is the
 * fallback ranking, and the score the page can always compute: it is never shown to the user.
 */
export const familiarityOf = (stats: FamiliarityStats, now: number): number => {
    const plays = finiteOrZero(stats.playCount);
    const completed = finiteOrZero(stats.completedCount);
    const heardMs = finiteOrZero(stats.totalHeardMs);
    const lastPlayedAt = finiteOrZero(stats.lastPlayedAt);
    const recency = lastPlayedAt > 0 ? Math.exp(-Math.max(0, now - lastPlayedAt) / RECENCY_FULL_MS) : 0;
    const score = 40 * clamp01(Math.log1p(plays) / Math.log1p(PLAYS_FULL))
        + 25 * clamp01(plays > 0 ? completed / plays : 0)
        + 20 * clamp01(heardMs / HEARD_FULL_MS)
        + 15 * recency;
    return Math.min(100, Math.max(0, score));
};

/** The other end of the same scale: how much of a stranger a song still is. */
export const strangenessOf = (stats: FamiliarityStats, now: number): number => 100 - familiarityOf(stats, now);

/**
 * A song's taste weight, 0..1, or null when the taste model has no row for it.
 *
 * Computed by the caller (the database read), because the model's options and the listener's
 * 「口味基准」 live outside a pure function; this module only consumes the number.
 */
export type DiscoverWeights = (songId: string) => number | null;

const weightOr = (weights: DiscoverWeights | undefined, song: LocalSong, now: number): number => {
    const weighted = weights?.(song.id);
    if (typeof weighted === 'number' && Number.isFinite(weighted)) return clamp01(weighted);
    return familiarityOf(song, now) / 100;
};

const weightOf = (weights: DiscoverWeights | undefined, song: LocalSong, now: number): number => weightOr(weights, song, now);

const playsOf = (song: LocalSong): number => finiteOrZero(song.playCount);

const lastPlayedOf = (song: LocalSong): number => finiteOrZero(song.lastPlayedAt);

const artistOf = (song: LocalSong): string => {
    // 老记录可能没有导入快照；类型上它必填，盘上不一定。
    const imported: { artistNames?: string[] } | undefined = song.importedMetadata;
    return imported?.artistNames?.at(0)?.trim()
        ?? song.onlineMetadata?.artists.at(0)?.name?.trim()
        ?? '';
};

/**
 * 最喜爱的: the records' own verdict, with the taste model as a boost on top.
 *
 * The score is `familiarityOf` — the very number 「熟悉」 uses, both here and in the machine queue —
 * plus up to `TASTE_BOOST` for what the scoring system thinks. Reading the model alone would rank a
 * song the model has never seen at a neutral 50, which outranks a favourite whose recency has decayed;
 * reading the counters alone would ignore a song the listener hearted yesterday.
 *
 * Anything that still scores zero is left off.
 */
const TASTE_BOOST = 40;

export const lovedSongsOf = ({ songs, now, weights }: Omit<FamiliarInput, 'daily'>): LocalSong[] => songs
    .map(song => {
        const taste = weights?.(song.id);
        const boost = typeof taste === 'number' && Number.isFinite(taste) ? clamp01(taste) : 0;
        return { song, score: familiarityOf(song, now) + boost * TASTE_BOOST };
    })
    .filter(candidate => candidate.score > 0)
    .sort((left, right) => (
        right.score - left.score
        || (right.song.playCount ?? 0) - (left.song.playCount ?? 0)
        || left.song.id.localeCompare(right.song.id)
    ))
    .slice(0, DISCOVER_SECTION_LIMIT)
    .map(candidate => candidate.song);

/** Seeded weighted pick; weights are relative, not normalised. */
const pickWeighted = <T>(items: readonly T[], weights: readonly number[], seed: number): T | null => {
    if (items.length === 0) return null;
    const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
    if (total <= 0) return items[0] ?? null;
    let ticket = seededRandom(seed)() * total;
    for (let index = 0; index < items.length; index += 1) {
        ticket -= Math.max(0, weights[index] ?? 0);
        if (ticket <= 0) return items[index] ?? null;
    }
    return items[items.length - 1] ?? null;
};

export type DiscoverSectionPick = {
    key: string;
    name: string | null;
    songs: LocalSong[];
};

export type FamiliarInput = {
    songs: readonly LocalSong[];
    daily: readonly PlayDaily[];
    now: number;
    weights?: DiscoverWeights;
};

/**
 * 最近常听: played at least twice inside the last 30 days.
 *
 * The day rows are the source of "inside the window" when they exist; a library that only has the
 * six counters falls back to `playCount` and `lastPlayedAt`, which is the same question asked of a
 * coarser record.
 */
export const familiarRecentOf = ({ songs, daily, now, weights }: FamiliarInput): LocalSong[] => {
    const sinceDay = dayOf(now - DISCOVER_FAMILIAR_RECENT_WINDOW_MS);
    const windowPlays = new Map<string, number>();
    for (const row of daily) {
        if (row.day < sinceDay) continue;
        windowPlays.set(row.songId, (windowPlays.get(row.songId) ?? 0) + Math.max(0, row.plays));
    }
    return songs
        .map((song) => {
            const inWindow = lastPlayedOf(song) >= now - DISCOVER_FAMILIAR_RECENT_WINDOW_MS;
            const windowed = windowPlays.get(song.id) ?? 0;
            const plays = windowed > 0 ? windowed : inWindow ? playsOf(song) : 0;
            return { song, plays };
        })
        .filter(row => row.plays >= DISCOVER_FAMILIAR_RECENT_MIN_PLAYS)
        .sort((left, right) => (
            right.plays - left.plays
            || lastPlayedOf(right.song) - lastPlayedOf(left.song)
            || weightOf(weights, right.song, now) - weightOf(weights, left.song, now)
            || left.song.id.localeCompare(right.song.id)
        ))
        .slice(0, DISCOVER_SECTION_LIMIT)
        .map(row => row.song);
};

/**
 * 以前常听: five plays or more, and silent for three months.
 *
 * A row that only knows a day count has no `lastPlayedAt`; it counts as "long ago" when it carries
 * ten minutes of listening, so the old backfilled records do not vanish from the page.
 */
export const familiarPastOf = ({ songs, now, weights }: Omit<FamiliarInput, 'daily'>): LocalSong[] => songs
    .filter(song => playsOf(song) >= DISCOVER_FAMILIAR_PAST_MIN_PLAYS)
    .filter((song) => {
        const lastPlayedAt = lastPlayedOf(song);
        if (lastPlayedAt === 0) return finiteOrZero(song.totalHeardMs) >= DISCOVER_FAMILIAR_PAST_MIN_HEARD_MS;
        return lastPlayedAt <= now - DISCOVER_FAMILIAR_PAST_QUIET_MS;
    })
    .sort((left, right) => (
        playsOf(right) - playsOf(left)
        || lastPlayedOf(left) - lastPlayedOf(right)
        || weightOf(weights, right, now) - weightOf(weights, left, now)
        || left.id.localeCompare(right.id)
    ))
    .slice(0, DISCOVER_SECTION_LIMIT);

/**
 * 把这张补全: an album you mostly know, whose unplayed tracks are the point.
 *
 * Only albums with at least `DISCOVER_FAMILIAR_ALBUM_MIN_TRACKS` tracks, at least 70% of them
 * played, and something left unplayed qualify. The seeded pick is weighted by how much the
 * unplayed tracks are liked, so the album most likely to be worth finishing comes up first.
 */
export const familiarAlbumOf = ({ songs, now, weights, seed }: Omit<FamiliarInput, 'daily'> & { seed: number }): DiscoverSectionPick | null => {
    const candidates = groupSongsByAlbum(songs)
        .filter(album => album.songs.length >= DISCOVER_FAMILIAR_ALBUM_MIN_TRACKS)
        .map((album) => {
            const heard = album.songs.filter(song => playsOf(song) > 0);
            const unheard = album.songs.filter(song => playsOf(song) === 0);
            return { album, heardShare: heard.length / album.songs.length, unheard };
        })
        .filter(candidate => candidate.unheard.length > 0
            && candidate.heardShare >= DISCOVER_FAMILIAR_ALBUM_MIN_HEARD_SHARE);
    const chosen = pickWeighted(
        candidates,
        candidates.map(candidate => 0.01 + candidate.unheard.reduce(
            (sum, song) => sum + weightOf(weights, song, now),
            0,
        )),
        seed,
    );
    if (!chosen) return null;
    const unheard: AlbumBucket = { key: chosen.album.key, name: chosen.album.name, songs: chosen.unheard };
    return { key: chosen.album.key, name: chosen.album.name, songs: albumTracksOf(unheard, DISCOVER_SECTION_LIMIT) };
};

/**
 * 熟悉歌手的生歌: for the eight artists you have spent the most time on, the song of theirs you have
 * played least. Ties go to the more recently imported file.
 */
export const familiarArtistDeepCutsOf = ({ songs, now, weights }: Omit<FamiliarInput, 'daily'>): LocalSong[] => {
    const byArtist = new Map<string, { heardMs: number; songs: LocalSong[] }>();
    for (const song of songs) {
        const artist = artistOf(song);
        if (!artist) continue;
        const bucket = byArtist.get(artist) ?? { heardMs: 0, songs: [] };
        bucket.heardMs += finiteOrZero(song.totalHeardMs);
        bucket.songs.push(song);
        byArtist.set(artist, bucket);
    }
    return [...byArtist.entries()]
        .filter(([, bucket]) => bucket.songs.length >= DISCOVER_FAMILIAR_ARTIST_MIN_SONGS)
        .filter(([, bucket]) => bucket.songs.some(song => playsOf(song) > 0))
        .sort(([leftName, left], [rightName, right]) => right.heardMs - left.heardMs || leftName.localeCompare(rightName))
        .slice(0, DISCOVER_FAMILIAR_ARTIST_TOP)
        .map(([, bucket]) => bucket.songs.slice().sort((left, right) => (
            playsOf(left) - playsOf(right)
            || right.addedAt - left.addedAt
            || weightOf(weights, right, now) - weightOf(weights, left, now)
            || left.id.localeCompare(right.id)
        ))[0])
        .filter((song): song is LocalSong => Boolean(song))
        .slice(0, DISCOVER_SECTION_LIMIT);
};

export type StrangerInput = {
    songs: readonly LocalSong[];
    now: number;
    weights?: DiscoverWeights;
    /** Songs the listener said "not this one" about, still inside the mute window. */
    mutedIds?: ReadonlySet<string>;
};

/** 从没播过: never started, and not muted, newest import first. */
export const strangerNeverPlayedOf = ({ songs, now, weights, mutedIds }: StrangerInput): LocalSong[] => songs
    .filter(song => playsOf(song) === 0)
    .filter(song => !mutedIds?.has(song.id))
    .sort((left, right) => (
        right.addedAt - left.addedAt
        || weightOf(weights, right, now) - weightOf(weights, left, now)
        || left.id.localeCompare(right.id)
    ))
    .slice(0, DISCOVER_SECTION_LIMIT);

/** 很久没听: played at least once, and not for half a year; the longest silence first. */
export const strangerStaleOf = ({ songs, now, weights }: StrangerInput): LocalSong[] => songs
    .filter(song => playsOf(song) >= 1)
    .filter(song => {
        const lastPlayedAt = lastPlayedOf(song);
        return lastPlayedAt > 0 && lastPlayedAt <= now - DISCOVER_STRANGER_STALE_MS;
    })
    .sort((left, right) => (
        lastPlayedOf(left) - lastPlayedOf(right)
        || playsOf(left) - playsOf(right)
        || weightOf(weights, left, now) - weightOf(weights, right, now)
        || left.id.localeCompare(right.id)
    ))
    .slice(0, DISCOVER_SECTION_LIMIT);

/**
 * 整张没碰过: a real album with at most one play across all of it, weighted towards the albums the
 * taste model likes least — the ones that have had no chance at all.
 */
export const strangerAlbumOf = ({ songs, now, weights, seed }: Omit<StrangerInput, 'mutedIds'> & { seed: number }): DiscoverSectionPick | null => {
    const candidates = groupSongsByAlbum(songs)
        .filter(album => album.songs.length >= DISCOVER_STRANGER_ALBUM_MIN_TRACKS)
        .map(album => ({ album, plays: album.songs.reduce((sum, song) => sum + playsOf(song), 0) }))
        .filter(candidate => candidate.plays <= DISCOVER_STRANGER_ALBUM_MAX_PLAYS);
    const chosen = pickWeighted(
        candidates,
        candidates.map(candidate => 0.01 + candidate.album.songs.reduce(
            (sum, song) => sum + (1 - weightOf(weights, song, now)),
            0,
        )),
        seed,
    );
    if (!chosen) return null;
    return {
        key: chosen.album.key,
        name: chosen.album.name,
        songs: albumTracksOf(chosen.album, DISCOVER_SECTION_LIMIT),
    };
};

/** 新入库未播: imported in the last 30 days and still unplayed, newest first. */
export const strangerNewOf = ({ songs, now, weights, mutedIds }: StrangerInput): LocalSong[] => songs
    .filter(song => song.addedAt >= now - DISCOVER_STRANGER_NEW_WINDOW_MS && playsOf(song) === 0)
    .filter(song => !mutedIds?.has(song.id))
    .sort((left, right) => (
        right.addedAt - left.addedAt
        || weightOf(weights, right, now) - weightOf(weights, left, now)
        || left.id.localeCompare(right.id)
    ))
    .slice(0, DISCOVER_SECTION_LIMIT);
