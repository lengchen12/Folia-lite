import type { LocalSong } from '../../types';
import { cleanLocalLibraryName, getImportedAlbumName } from '../../utils/localLibraryNames';

// src/services/discover/albums.ts
// What the discovery page means by "an album": the stored `albumContextKey` (folder + imported album
// name), so two unrelated folders that happen to share an album name stay apart. Shared by the
// random page's 整张专辑 block and the familiar/stranger album blocks, which ask different questions
// of the same grouping.

export type AlbumBucket = {
    key: string;
    name: string | null;
    songs: LocalSong[];
};

/** Imported album name first (offline, stable), then the matched online name. */
export const albumNameOf = (songs: readonly LocalSong[]): string | null => {
    for (const song of songs) {
        const imported = cleanLocalLibraryName(getImportedAlbumName(song));
        if (imported) return imported;
    }
    for (const song of songs) {
        const online = cleanLocalLibraryName(song.onlineMetadata?.album?.name);
        if (online) return online;
    }
    return null;
};

export const byAlbumTrackOrder = (left: LocalSong, right: LocalSong): number => (
    (left.discNumber ?? 0) - (right.discNumber ?? 0)
    || (left.trackNumber ?? 0) - (right.trackNumber ?? 0)
    || left.title.localeCompare(right.title)
);

/**
 * Albums of the library, keyed by `albumContextKey` and sorted by that key.
 *
 * Sorted so that a seeded pick is stable for a given seed regardless of the order the library
 * happened to come back in. Songs without an imported album name are left out: they are not an
 * album we can honestly call "whole".
 */
export const groupSongsByAlbum = (songs: readonly LocalSong[]): AlbumBucket[] => {
    const groups = new Map<string, LocalSong[]>();
    for (const song of songs) {
        const key = song.albumContextKey;
        if (!key) continue;
        const bucket = groups.get(key);
        if (bucket) bucket.push(song);
        else groups.set(key, [song]);
    }
    return [...groups.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, tracks]) => ({ key, name: albumNameOf(tracks), songs: tracks }));
};

/** One album's tracks in disc/track order, capped at `limit`. */
export const albumTracksOf = (album: AlbumBucket, limit: number): LocalSong[] => (
    album.songs.slice().sort(byAlbumTrackOrder).slice(0, limit)
);
