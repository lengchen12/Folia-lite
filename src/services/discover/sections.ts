import type { LocalSong } from '../../types';
import type { PlayDaily, PlayEvent } from '../../types/localHistory';
import type { DiscoverSection, DiscoverSectionId, SmartPlaylistId } from '../../types/localDiscover';
import { albumTracksOf, groupSongsByAlbum } from './albums';
import { DISCOVER_PLAY_ALL_LIMIT, DISCOVER_SECTION_LIMIT } from './limits';
import {
    familiarAlbumOf,
    familiarArtistDeepCutsOf,
    familiarPastOf,
    familiarRecentOf,
    lovedSongsOf,
    strangerAlbumOf,
    strangerNeverPlayedOf,
    strangerNewOf,
    strangerStaleOf,
    type DiscoverWeights,
} from './familiarity';
import { dayKeyOf, hashSeed, seededRandom } from './seededDraw';
import { smartPlaylistOf } from './smartPlaylists';
import { drawTodayPicks, type TodayPick, type TodayPickReason } from './todayPicks';

export { DISCOVER_PLAY_ALL_LIMIT, DISCOVER_SECTION_IDS, DISCOVER_SECTION_LIMIT } from './limits';

// src/services/discover/sections.ts
// What the blocks of the smart playlist page hold. Pure: songs, play rows and the moment come in,
// sections come out, and the same inputs always give the same page — the seeded draw is the only
// source of "randomness", so the page is reproducible across re-renders and covered by tests.
//
// A block is built on its own (`SECTION_BUILDERS`); a smart playlist is a reading order of blocks
// (`smartPlaylists.ts`). Adding a playlist therefore costs a list of ids, and adding a block costs
// one entry here — the two do not have to know about each other.

/** 新入库: the window and play ceiling that keep an import "new". */
export const DISCOVER_NEW_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const DISCOVER_NEW_MAX_PLAYS = 2;

/** 整张专辑: a block only stands for a real album, not for a two-track single folder. */
export const DISCOVER_ALBUM_MIN_TRACKS = 3;

/** 没听完的: heard between 20% and 90% of the song, and not marked completed. */
export const DISCOVER_UNFINISHED_MIN_RATIO = 0.2;
export const DISCOVER_UNFINISHED_MAX_RATIO = 0.9;

/** How far back 没听完的 looks. `play_events` is indexed by `startedAt`, not `completed`. */
export const DISCOVER_UNFINISHED_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** 新入库: added in the last `DISCOVER_NEW_WINDOW_MS`, barely played, newest import first. */
export const newArrivalsOf = (songs: readonly LocalSong[], now: number): LocalSong[] => songs
    .filter(song => song.addedAt >= now - DISCOVER_NEW_WINDOW_MS && (song.playCount ?? 0) <= DISCOVER_NEW_MAX_PLAYS)
    .sort((left, right) => right.addedAt - left.addedAt || left.id.localeCompare(right.id))
    .slice(0, DISCOVER_SECTION_LIMIT);

/** Just the plays that were left unfinished: not completed, and heard between 20% and 90%. */
export const unfinishedPlaysOf = (events: readonly PlayEvent[]): PlayEvent[] => events
    .filter(event => event.completed === 0 && event.durationMs > 0)
    .filter(event => {
        const heardRatio = event.heardMs / event.durationMs;
        return heardRatio >= DISCOVER_UNFINISHED_MIN_RATIO && heardRatio <= DISCOVER_UNFINISHED_MAX_RATIO;
    })
    .sort((left, right) => right.startedAt - left.startedAt);

/**
 * 没听完的 songs, most recently heard first.
 *
 * One row per song: a song that was abandoned five times is still one "song you left unfinished",
 * and the newest abandoned play decides its place.
 */
export const unfinishedSongsOf = (events: readonly PlayEvent[], songs: readonly LocalSong[]): LocalSong[] => {
    const byId = new Map(songs.map(song => [song.id, song] as const));
    const seen = new Set<string>();
    const result: LocalSong[] = [];
    for (const event of unfinishedPlaysOf(events)) {
        if (seen.has(event.songId)) continue;
        const song = byId.get(event.songId);
        if (!song) continue; // The song was deleted since it was heard: nothing to put on the wall.
        seen.add(event.songId);
        result.push(song);
        if (result.length >= DISCOVER_SECTION_LIMIT) break;
    }
    return result;
};

export type AlbumPick = {
    key: string;
    name: string | null;
    songs: LocalSong[];
};

/**
 * 整张专辑: one seeded album from the albums holding at least `DISCOVER_ALBUM_MIN_TRACKS` songs.
 *
 * Albums are identified by the stored `albumContextKey` (folder + imported album name), so two
 * unrelated folders that happen to share an album name stay apart. Album keys are sorted before
 * the seeded pick, which keeps the choice stable for a given seed regardless of library order.
 */
export const pickAlbumOf = (songs: readonly LocalSong[], seed: number): AlbumPick | null => {
    const candidates = groupSongsByAlbum(songs)
        .filter(album => album.songs.length >= DISCOVER_ALBUM_MIN_TRACKS);
    if (candidates.length === 0) return null;
    const chosen = candidates[Math.floor(seededRandom(seed)() * candidates.length)];
    return {
        key: chosen.key,
        name: chosen.name,
        songs: albumTracksOf(chosen, DISCOVER_SECTION_LIMIT),
    };
};

export type DiscoverSeedInput = {
    day: string;
    nonce: number;
    playlist: SmartPlaylistId;
    librarySize: number;
};

/** The one seed the whole page hangs off: day + 换一批 counter + playlist + library size. */
export const discoverSeedOf = ({ day, nonce, playlist, librarySize }: DiscoverSeedInput): number => (
    hashSeed([day, nonce, playlist, librarySize])
);

export type DiscoverInput = {
    songs: readonly LocalSong[];
    events: readonly PlayEvent[];
    now: number;
    playlist: SmartPlaylistId;
    nonce: number;
    /** Day rows: 熟悉的 reads them to answer "inside the last 30 days" without guessing. */
    daily?: readonly PlayDaily[];
    /** The taste model's weight per song; absent means "rank by `familiarityOf`". */
    weights?: DiscoverWeights;
    /** Songs inside their mute window, kept off the stranger blocks. */
    mutedIds?: ReadonlySet<string>;
};

type Seed = number;

type SectionBuilder = (input: DiscoverInput, seed: Seed) => DiscoverSection | null;

/** An album block, or nothing when no album qualified. */
const albumSection = (
    pick: { name: string | null; songs: LocalSong[] } | null,
    id: DiscoverSectionId,
    titleKey: DiscoverSection['titleKey'],
    noNameKey: DiscoverSection['titleKey'],
): DiscoverSection | null => {
    if (!pick) return null;
    return {
        id,
        titleKey: pick.name ? titleKey : noNameKey,
        ...(pick.name ? { titleValues: { album: pick.name } } : {}),
        songs: pick.songs,
    };
};

const section = (id: DiscoverSectionId, titleKey: DiscoverSection['titleKey'], songs: LocalSong[]): DiscoverSection | null => (
    songs.length > 0 ? { id, titleKey, songs } : null
);

/**
 * One builder per block. Each reads only the inputs its question needs; the playlist decides which
 * of them the page runs, so a playlist is cheap to add and a block is cheap to move.
 */
const SECTION_BUILDERS: Readonly<Partial<Record<DiscoverSectionId, SectionBuilder>>> = {
    'discover-new-arrivals': ({ songs, now }) => section(
        'discover-new-arrivals',
        'home.discoverNew',
        newArrivalsOf(songs, now),
    ),
    'discover-album': ({ songs }, seed) => albumSection(
        pickAlbumOf(songs, seed),
        'discover-album',
        'home.discoverAlbum',
        'home.discoverAlbumNoName',
    ),
    'discover-unfinished': ({ songs, events }) => section(
        'discover-unfinished',
        'home.discoverUnfinished',
        unfinishedSongsOf(events, songs),
    ),
    'discover-familiar-recent': ({ songs, daily = [], now, weights }) => section(
        'discover-familiar-recent',
        'home.discoverFamiliarRecent',
        familiarRecentOf({ songs, daily, now, weights }),
    ),
    'discover-familiar-past': ({ songs, now, weights }) => section(
        'discover-familiar-past',
        'home.discoverFamiliarPast',
        familiarPastOf({ songs, now, weights }),
    ),
    'discover-familiar-album': ({ songs, now, weights }, seed) => albumSection(
        familiarAlbumOf({ songs, now, weights, seed }),
        'discover-familiar-album',
        'home.discoverFamiliarAlbum',
        'home.discoverFamiliarAlbumNoName',
    ),
    'discover-familiar-artist': ({ songs, now, weights }) => section(
        'discover-familiar-artist',
        'home.discoverFamiliarArtist',
        familiarArtistDeepCutsOf({ songs, now, weights }),
    ),
    'discover-stranger-never': ({ songs, now, weights, mutedIds }) => section(
        'discover-stranger-never',
        'home.discoverStrangerNever',
        strangerNeverPlayedOf({ songs, now, weights, mutedIds }),
    ),
    'discover-stranger-stale': ({ songs, now, weights }) => section(
        'discover-stranger-stale',
        'home.discoverStrangerStale',
        strangerStaleOf({ songs, now, weights }),
    ),
    'discover-stranger-album': ({ songs, now, weights }, seed) => albumSection(
        strangerAlbumOf({ songs, now, weights, seed }),
        'discover-stranger-album',
        'home.discoverStrangerAlbum',
        'home.discoverStrangerAlbumNoName',
    ),
    'discover-stranger-new': ({ songs, now, weights, mutedIds }) => section(
        'discover-stranger-new',
        'home.discoverStrangerNew',
        strangerNewOf({ songs, now, weights, mutedIds }),
    ),
    'discover-loved': ({ songs, now, weights }) => section(
        'discover-loved',
        'home.discoverLoved',
        lovedSongsOf({ songs, now, weights }),
    ),
};

/** What each share is called when a caller has to name a pick's reason out loud (the review prompt). */
export const TODAY_PICK_REASON_KEY: Readonly<Record<TodayPickReason, string>> = {
    missed: 'home.discoverTodayMissed',
    fresh: 'home.discoverTodayFresh',
    stranger: 'home.discoverTodayStranger',
    'deep-cut': 'home.discoverTodayDeepcut',
    loved: 'home.discoverTodayLoved',
};

/**
 * 今日推荐's twenty songs, drawn once from the five shares.
 *
 * Exported because the day's review is written over exactly these songs with exactly these
 * reasons: the caller that draws the review must not draw a second, slightly different list.
 * Same library + same day + same seed gives the same twenty, so both sides agree.
 */
export const pickTodayPicks = (input: DiscoverInput, seed: number): TodayPick[] => drawTodayPicks({
    songs: input.songs,
    now: input.now,
    seed,
    weights: input.weights,
    mutedIds: input.mutedIds,
});

/**
 * 今日推荐: one heading over twenty songs. The five shares decide *which* songs are here, not how
 * the page is cut up — the page is one playlist, and mixing the shares is the point.
 */
const buildTodaySections = (input: DiscoverInput, seed: number): DiscoverSection[] => {
    const picks = pickTodayPicks(input, seed);
    if (picks.length === 0) return [];
    // Drawn share by share, shown shuffled: otherwise the page reads as five blocks in a row.
    const random = seededRandom(seed ^ 0x5f3759df);
    const songs = picks.map(pick => pick.song);
    for (let index = songs.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(random() * (index + 1));
        [songs[index], songs[swap]] = [songs[swap], songs[index]];
    }
    return [{ id: 'discover-today', titleKey: 'home.discoverToday', songs }];
};

/**
 * A playlist's blocks, in its reading order. Blocks that would be empty are left out, so a page
 * never shows a heading over nothing. The same song may appear in more than one block: the
 * questions are different, and hiding it from one because it also fits another would make the page
 * lie about what the library holds.
 */
export const buildSmartPlaylistSections = (input: DiscoverInput): DiscoverSection[] => {
    const seed = discoverSeedOf({
        day: dayKeyOf(input.now),
        nonce: input.nonce,
        playlist: input.playlist,
        librarySize: input.songs.length,
    });
    if (input.playlist === 'today') return buildTodaySections(input, seed);
    const sections: DiscoverSection[] = [];
    for (const id of smartPlaylistOf(input.playlist).sectionIds) {
        const builder = SECTION_BUILDERS[id];
        if (!builder) continue;
        const built = builder(input, seed);
        if (built) sections.push(built);
    }
    return sections;
};

/**
 * 播放这批: the page as one queue — every block, merged, in reading order, with each song once,
 * cut at `DISCOVER_PLAY_ALL_LIMIT`.
 */
export const discoverBatchSongsOf = (sections: readonly DiscoverSection[]): LocalSong[] => {
    const seen = new Set<string>();
    const merged: LocalSong[] = [];
    for (const section of sections) {
        for (const song of section.songs) {
            if (seen.has(song.id)) continue;
            seen.add(song.id);
            merged.push(song);
            if (merged.length >= DISCOVER_PLAY_ALL_LIMIT) return merged;
        }
    }
    return merged;
};
