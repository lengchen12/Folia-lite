import { appDatabase } from './appDatabase';
import {
    getFavoriteLocalPlaylist,
    getLocalPlaylists,
    saveLocalPlaylists,
    unfavoriteLocalSongs,
} from './localPlaylistService';
import { readAffinityMap } from './taste/affinityStore';

// src/services/localUserData.ts
// What only the listener has, and how much of it there is. The 应用数据 page shows these counts and
// offers a confirmed delete per row; nothing here touches the audio files on disk.
//
// 歌单 and 收藏 are two views of the same table (a favorite playlist is a playlist with kind
// 'favorite'), so the two clear actions have to leave the other one alone: clearing the playlists
// keeps the favorites, clearing the favorites keeps every playlist the listener named.

export interface LocalUserDataCounts {
    /** Named playlists, the favorite one excluded. */
    playlists: number;
    /** Songs on the favorite playlist. */
    favorites: number;
    /** Rows that carry a play count, a completion count or listening time. */
    playedSongs: number;
    /** Rows in the taste model. */
    tasteSongs: number;
}

const isFavorite = (playlist: { kind?: string }) => playlist.kind === 'favorite';

export const countLocalUserData = async (): Promise<LocalUserDataCounts> => {
    const [playlists, favorite, stats, taste] = await Promise.all([
        getLocalPlaylists(),
        getFavoriteLocalPlaylist(),
        appDatabase.local_music.filter(song => (song.playCount ?? 0) > 0
            || (song.completedCount ?? 0) > 0
            || (song.totalHeardMs ?? 0) > 0).count(),
        readAffinityMap(),
    ]);
    return {
        playlists: playlists.filter(playlist => !isFavorite(playlist)).length,
        favorites: favorite.songIds.length,
        playedSongs: stats,
        tasteSongs: taste.size,
    };
};

/** Drops every named playlist, and keeps the favorites exactly as they are. */
export const clearLocalPlaylists = async (): Promise<void> => {
    const playlists = await getLocalPlaylists();
    const kept = playlists.filter(isFavorite);
    await saveLocalPlaylists(kept);
};

/** Empties the favorite playlist, and keeps the named playlists. */
export const clearLocalFavorites = async (): Promise<void> => {
    const favorite = await getFavoriteLocalPlaylist();
    if (favorite.songIds.length === 0) return;
    await unfavoriteLocalSongs(favorite.songIds);
};

/**
 * Zeroes the lifetime counters on every library row. The per-day table (play_daily) is history and
 * stays: it is what the board reads, and it is cleared on its own row above.
 */
export const clearPlayStatistics = async (): Promise<void> => {
    await appDatabase.local_music.toCollection().modify(song => {
        song.playCount = 0;
        song.completedCount = 0;
        song.totalHeardMs = 0;
        song.lastPlayedAt = 0;
    });
};

/** Drops the taste model; the next listening rebuilds it. */
export const clearTasteModel = async (): Promise<void> => {
    await appDatabase.song_affinity.clear();
};
