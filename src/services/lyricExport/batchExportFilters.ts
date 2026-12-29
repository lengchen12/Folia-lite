import type { LocalPlaylist, LocalSong } from '../../types';
import type { SongRating } from '../songRating';
import type { PlayEvent } from '../../types/localHistory';
import { buildCanonicalLocalSongIdIndex } from '../localPlaylistService';
import { readLocalSongLyricInventory } from '../../utils/lyrics/localSongLyricInventory';
import { localSongAlbumText, localSongArtistText } from '../../stores/useAmllSourceStore';

// src/services/lyricExport/batchExportFilters.ts
// Pure selection rules for the lyrics batch export: scope, playlist, search and top-N ranges.

export type BatchExportScope = 'all' | 'libraryLyrics' | 'favoriteTop50' | 'recentTop50';
export type BatchExportReadiness = 'exportable' | 'noLyrics' | 'pureMusic';

export const BATCH_EXPORT_SCOPES: readonly BatchExportScope[] = [
    'all',
    'libraryLyrics',
    'favoriteTop50',
    'recentTop50',
];

export const BATCH_RECENT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const BATCH_TOP_LIMIT = 50;

export interface BatchExportFilterState {
    songs: readonly LocalSong[];
    playlists: readonly LocalPlaylist[];
    /** Raw playlist song id -> rating, as returned by `collectSongRatings`. */
    ratings: ReadonlyMap<string, SongRating>;
    recentEvents: readonly PlayEvent[];
    query: string;
    playlistId: string | null;
    scope: BatchExportScope;
    now: number;
}

const canonicalIndex = (songs: readonly LocalSong[]): Map<string, string> => (
    buildCanonicalLocalSongIdIndex([...songs])
);

const canonicalIdOf = (id: string, index: ReadonlyMap<string, string>): string => index.get(id) ?? id;

const matchesQuery = (song: LocalSong, query: string): boolean => {
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return [
        song.title,
        localSongArtistText(song),
        localSongAlbumText(song),
    ].some(text => text.toLowerCase().includes(needle));
};

const inPlaylist = (
    song: LocalSong,
    playlistId: string | null,
    playlists: readonly LocalPlaylist[],
    index: ReadonlyMap<string, string>,
): boolean => {
    if (!playlistId) return true;
    const playlist = playlists.find(item => item.id === playlistId);
    if (!playlist) return false;
    return playlist.songIds.some(id => canonicalIdOf(id, index) === song.id);
};

const ratingByCanonicalSong = (
    songs: readonly LocalSong[],
    ratings: ReadonlyMap<string, SongRating>,
    index: ReadonlyMap<string, string>,
): Map<string, SongRating> => {
    const result = new Map<string, SongRating>();
    for (const [rawSongId, rating] of ratings) {
        const songId = canonicalIdOf(rawSongId, index);
        const previous = result.get(songId);
        if (previous === undefined || rating > previous) result.set(songId, rating);
    }
    return result;
};

const recentCountByCanonicalSong = (
    songs: readonly LocalSong[],
    events: readonly PlayEvent[],
    index: ReadonlyMap<string, string>,
    now: number,
): Map<string, { count: number; latest: number }> => {
    const since = now - BATCH_RECENT_WINDOW_MS;
    const known = new Set(songs.map(song => song.id));
    const result = new Map<string, { count: number; latest: number }>();
    for (const event of events) {
        if (event.startedAt < since || event.startedAt > now) continue;
        const songId = canonicalIdOf(event.songId, index);
        if (!known.has(songId)) continue;
        const current = result.get(songId);
        if (current) {
            current.count += 1;
            current.latest = Math.max(current.latest, event.startedAt);
        } else {
            result.set(songId, { count: 1, latest: event.startedAt });
        }
    }
    return result;
};

const byRatingThenHistory = (
    ratingOf: ReadonlyMap<string, SongRating>,
) => (a: LocalSong, b: LocalSong): number => {
    const ratingDiff = (ratingOf.get(b.id) ?? 0) - (ratingOf.get(a.id) ?? 0);
    if (ratingDiff !== 0) return ratingDiff;
    const countDiff = (b.playCount ?? 0) - (a.playCount ?? 0);
    if (countDiff !== 0) return countDiff;
    const playedDiff = (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0);
    if (playedDiff !== 0) return playedDiff;
    return a.id.localeCompare(b.id);
};

/** 当前筛选后的歌曲列表；选择集合由调用方在筛选之外维持。 */
export const filterBatchExportSongs = (state: BatchExportFilterState): LocalSong[] => {
    const { songs, playlists, ratings, recentEvents, query, playlistId, scope, now } = state;
    const index = canonicalIndex(songs);
    const scoped = songs.filter(song => inPlaylist(song, playlistId, playlists, index));
    const searched = scoped.filter(song => matchesQuery(song, query));

    if (scope === 'all') return searched;
    if (scope === 'libraryLyrics') {
        return searched.filter(song => {
            const inventory = readLocalSongLyricInventory(song);
            const system = inventory.system;
            return Boolean(system?.content && system.content.trim());
        });
    }
    if (scope === 'favoriteTop50') {
        const ratingOf = ratingByCanonicalSong(songs, ratings, index);
        return searched
            .filter(song => ratingOf.has(song.id))
            .sort(byRatingThenHistory(ratingOf))
            .slice(0, BATCH_TOP_LIMIT);
    }
    const recent = recentCountByCanonicalSong(songs, recentEvents, index, now);
    return searched
        .flatMap(song => {
            const counts = recent.get(song.id);
            return counts ? [{ song, ...counts }] : [];
        })
        .sort((a, b) => b.count - a.count
            || b.latest - a.latest
            || a.song.id.localeCompare(b.song.id))
        .slice(0, BATCH_TOP_LIMIT)
        .map(entry => entry.song);
};

/** 选歌页的粗略预计：有可读歌词 vs 无歌词 vs 纯音乐。真正导出时仍按解析结果判定。 */
export const classifyBatchExportSong = (song: LocalSong): BatchExportReadiness => {
    if (song.markedPureMusic || song.matchedIsPureMusic === true) return 'pureMusic';
    const inventory = readLocalSongLyricInventory(song);
    const hasContent = Object.values(inventory).some(entry => Boolean(entry.content && entry.content.trim()));
    return hasContent ? 'exportable' : 'noLyrics';
};

export const summarizeBatchExportSongs = (
    songs: readonly LocalSong[],
): Record<BatchExportReadiness, number> => {
    const summary: Record<BatchExportReadiness, number> = { exportable: 0, noLyrics: 0, pureMusic: 0 };
    for (const song of songs) summary[classifyBatchExportSong(song)] += 1;
    return summary;
};
