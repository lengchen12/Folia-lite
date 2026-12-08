import type { SongResult } from '../../types';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import { getCacheEntriesByKey } from '../db';
import {type LyricCacheSongMetadata, songToExportMetadata} from './lyricCacheMetadata';
import type { FoliaLyricDocumentSong } from '../../utils/lyrics/foliaLyricDocument';
import type { ExportableLyric } from './types';

// src/services/lyricExport/resolveExportMetadata.ts
// Fills in title / artist for export entries so files get readable names.
//
// Local lyrics only, and those entries already carry the song they came from. Anything still
// missing is filled from the song lists cached on this device (playlists, the last queue, the last
// song), then from the lyrics' own `[ti:]` / `[ar:]` tags. There is no online source: the fork has no
// providers, and the toggle that used to offer one was wired to a function that ignored it.

const SONG_LIST_KEY = (key: string) => (
    key === 'last_queue'
    || key === 'last_song'
    || key === 'user_liked_songs'
    || key.startsWith('playlist_tracks_')
);

const MAX_WALK_DEPTH = 3;

const looksLikeSong = (value: unknown): value is SongResult => {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Record<string, unknown>;
    // `artists` is what tells a song apart from a playlist envelope that also has `id` and `name`.
    return (typeof candidate.id === 'number' || typeof candidate.id === 'string')
        && typeof candidate.name === 'string'
        && candidate.name.length > 0
        && (Array.isArray(candidate.artists) || Array.isArray(candidate.ar));
};

// Cached lists come in several envelopes (bare arrays, `{ tracks }`, `{ songs }`), so walk a few
// levels instead of hard-coding each one.
const collectSongs = (value: unknown, sink: SongResult[], depth = 0): void => {
    if (depth > MAX_WALK_DEPTH || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
        value.forEach(item => collectSongs(item, sink, depth + 1));
        return;
    }
    if (looksLikeSong(value)) {
        sink.push(value);
        return;
    }
    Object.values(value).forEach(item => collectSongs(item, sink, depth + 1));
};

/** songKey -> metadata (and the song's own id) from every song list already cached on this device. */
export const buildCachedSongMetadataIndex = async (): Promise<Map<string, LyricCacheSongMetadata>> => {
    const entries = await getCacheEntriesByKey<unknown>(SONG_LIST_KEY, ['metadata_cache', 'api_cache', 'user_cache']);
    const index = new Map<string, LyricCacheSongMetadata>();
    for (const entry of entries) {
        const songs: SongResult[] = [];
        collectSongs(entry.data, songs);
        for (const song of songs) {
            try {
                const key = getPlaybackSongKey(song);
                if (!index.has(key)) index.set(key, { ...songToExportMetadata(song), songId: song.id });
            } catch {
                // A malformed cached row must not stop the rest of the index.
            }
        }
    }
    return index;
};

const offsetKeyFrom = (entry: ExportableLyric, songId: string | number | undefined) => (
    entry.providerRef && songId !== undefined && songId !== '' ? { offsetKey: songId } : {}
);

const isComplete = (song: FoliaLyricDocumentSong) => Boolean(song.title && song.artist);

/** Last resort: the lyrics' own `[ti:]` / `[ar:]` tags, only for whatever is still unknown. */
const withLyricTagFallback = (entry: ExportableLyric): ExportableLyric => (
    isComplete(entry.song)
        ? entry
        : { ...entry, song: mergeSong(entry.song, { title: entry.lyrics.title, artist: entry.lyrics.artist }) }
);

const mergeSong = (base: FoliaLyricDocumentSong, extra: FoliaLyricDocumentSong | undefined): FoliaLyricDocumentSong => ({
    ...base,
    title: base.title || extra?.title,
    artist: base.artist || extra?.artist,
    album: base.album || extra?.album,
    durationMs: base.durationMs || extra?.durationMs,
});

/** Returns entries with the best names available; never rejects because a lookup failed. */
export const resolveExportMetadata = async (entries: ExportableLyric[]): Promise<ExportableLyric[]> => {
    const index = await buildCachedSongMetadataIndex();
    const withCached = entries.map(entry => {
        if (isComplete(entry.song)) return entry;
        const cached = index.get(entry.songKey);
        return cached ? { ...entry, song: mergeSong(entry.song, cached), ...offsetKeyFrom(entry, cached.songId) } : entry;
    });
    return withCached.map(withLyricTagFallback);
};
