import { useEffect, useRef } from 'react';
import type { LocalLibraryDisplayCatalog } from '../services/playbackAdapters';
import type { LocalPlaylist, LocalSong } from '../types';
import type {
    LanRemoteQueryReply,
    LanRemoteQueryRequest,
} from '../types/lanRemote';
import { searchLocalLibrary } from '../library/search/searchLocalLibrary';
import {
    buildLanRemoteTrackRow,
    LAN_REMOTE_PLAYLIST_TRACK_LIMIT,
    LAN_REMOTE_SEARCH_TRACK_LIMIT,
    resolveLanRemotePlaylistSongs,
} from '../utils/lanRemoteLibrary';

// src/hooks/useLanRemoteQueryResponder.ts
// Answers LAN hub search/playlist queries from the renderer's in-memory library.

export interface LanRemoteQueryLibrary {
    songs: readonly LocalSong[];
    playlists: readonly LocalPlaylist[];
    catalog?: LocalLibraryDisplayCatalog;
}

export const resolveLanRemoteQuery = (
    request: LanRemoteQueryRequest,
    library: LanRemoteQueryLibrary,
): LanRemoteQueryReply => {
    const requestId = request.requestId;
    if (request.kind === 'search') {
        const query = request.query.trim();
        if (!query) {
            return { requestId, ok: false, error: 'invalid' };
        }
        const results = searchLocalLibrary({
            songs: library.songs,
            catalog: library.catalog,
            query,
            mode: 'track',
            sort: 'default',
        });
        const tracks = results.tracks
            .slice(0, LAN_REMOTE_SEARCH_TRACK_LIMIT)
            .map(track => buildLanRemoteTrackRow(track.song, library.catalog));
        return {
            requestId,
            ok: true,
            kind: 'search',
            query,
            tracks,
            total: results.matchedTotal,
            truncated: results.truncated || results.matchedTotal > tracks.length,
        };
    }

    const playlist = library.playlists.find(item => item.id === request.playlistId && !item.hidden);
    if (!playlist) {
        return { requestId, ok: false, error: 'not-found' };
    }
    const resolved = resolveLanRemotePlaylistSongs(playlist, library.songs);
    const visible = resolved.slice(0, LAN_REMOTE_PLAYLIST_TRACK_LIMIT);
    return {
        requestId,
        ok: true,
        kind: 'playlist',
        playlist: {
            id: playlist.id,
            name: playlist.name,
            total: resolved.length,
            truncated: resolved.length > visible.length,
            tracks: visible.map(song => buildLanRemoteTrackRow(song, library.catalog)),
        },
    };
};

export function useLanRemoteQueryResponder(library: LanRemoteQueryLibrary): void {
    const libraryRef = useRef(library);
    libraryRef.current = library;

    useEffect(() => {
        const electron = window.electron;
        if (!electron?.onLanRemoteQueryRequest) {
            return;
        }

        return electron.onLanRemoteQueryRequest((request) => {
            let reply: LanRemoteQueryReply;
            try {
                reply = resolveLanRemoteQuery(request, libraryRef.current);
            } catch (error) {
                console.warn('[LanRemote] Failed to answer query', error);
                reply = { requestId: request.requestId, ok: false, error: 'unavailable' };
            }
            electron.replyLanRemoteQuery(reply);
        });
    }, []);
}
