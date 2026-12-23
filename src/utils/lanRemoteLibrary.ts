import type { LocalPlaylist, LocalSong } from '../types';
import type { LocalLibraryDisplayCatalog } from '../services/playbackAdapters';
import { buildLocalQueue } from '../services/playbackAdapters';
import { buildCanonicalLocalSongIdIndex } from '../services/localPlaylistService';
import { ratingOfShelf } from '../services/ratingNames';
import type { RemoteControlPlaylistSummary } from '../types/remoteControl';
import type { LanRemoteQueryTrack } from '../types/lanRemote';
import { resolvePlaybackSongArtist, resolvePlaybackSongCoverUrl } from './playbackSongMeta';

// src/utils/lanRemoteLibrary.ts
// Pure conversions shared by the LAN remote query responder, cover responder and remote command bridge.

export const LAN_REMOTE_SEARCH_TRACK_LIMIT = 40;
export const LAN_REMOTE_PLAYLIST_TRACK_LIMIT = 100;
export const LAN_REMOTE_PLAYLIST_SUMMARY_LIMIT = 100;

/** Playlists the phone may add songs to: never hidden ones or any of the five rating shelves. */
export const isWritableLanRemotePlaylist = (
    playlist: Pick<LocalPlaylist, 'kind' | 'hidden' | 'name' | 'builtinStars'>,
): boolean => !playlist.hidden && ratingOfShelf(playlist) === null;

export const buildLanRemotePlaylistSummaries = (
    playlists: readonly LocalPlaylist[],
): RemoteControlPlaylistSummary[] => playlists
    .filter(playlist => !playlist.hidden)
    .slice(0, LAN_REMOTE_PLAYLIST_SUMMARY_LIMIT)
    .map(playlist => ({
        id: playlist.id,
        name: playlist.name,
        trackCount: playlist.songIds.length,
        writable: isWritableLanRemotePlaylist(playlist),
    }));

export const buildLanRemoteTrackRow = (
    song: LocalSong,
    catalog?: LocalLibraryDisplayCatalog,
): LanRemoteQueryTrack => {
    const unified = buildLocalQueue([song], undefined, catalog)[0];
    return {
        songId: song.id,
        key: `local:${song.id}`,
        title: unified.name || song.title || song.fileName || '',
        artist: resolvePlaybackSongArtist(unified) ?? '',
        album: unified.album.name || '',
        durationMs: unified.durationMs,
        coverUrl: resolvePlaybackSongCoverUrl(unified),
    };
};

/** Resolves a playlist's stored ids in order, following the desktop canonical-id mapping. */
export const resolveLanRemotePlaylistSongs = (
    playlist: Pick<LocalPlaylist, 'songIds'>,
    songs: readonly LocalSong[],
): LocalSong[] => {
    const canonicalIds = buildCanonicalLocalSongIdIndex([...songs]);
    const songsByCanonicalId = new Map<string, LocalSong>();
    for (const song of songs) {
        songsByCanonicalId.set(canonicalIds.get(song.id) ?? song.id, song);
    }
    const resolved: LocalSong[] = [];
    for (const id of playlist.songIds) {
        const song = songsByCanonicalId.get(canonicalIds.get(id) ?? id);
        if (song) resolved.push(song);
    }
    return resolved;
};
