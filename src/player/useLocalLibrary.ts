// src/player/useLocalLibrary.ts
//
// What the player knows about the library on disk: every song, every playlist, which one the
// listener is on, and the two ways it changes (liking the playing song, saving a queue or a
// selection as a playlist). The songs themselves are files; this holds their records.

import { useCallback, useMemo, useState } from 'react';
import type { LocalPlaylist, LocalSong, SongResult } from '../types';
import { getLocalSongs } from '../services/db';
import { addSongsToLocalPlaylist, buildCanonicalLocalSongIdIndex, createLocalPlaylist, getLocalPlaylists, removeSongsFromLocalPlaylist } from '../services/localPlaylistService';
import { collectSongRatings, getLastSongRating, nextSongRating, rateSong } from '../services/songRating';
import type { SongRating } from '../services/ratingNames';
import { buildLocalQueue } from '../services/playbackAdapters';
import { makeSongCurrent } from '../components/app/playback/currentSong';
import { usePlaybackStore } from '../stores/usePlaybackStore';
import { setStatusMessage } from '../stores/useStatusMessageStore';
import { isLocalPlaybackSong } from '../utils/appPlaybackGuards';
import { useTranslation } from 'react-i18next';

export type LocalLibraryController = {
    localSongs: LocalSong[];
    localPlaylists: LocalPlaylist[];
    loadLocalSongs: () => Promise<void>;
    loadLocalPlaylists: () => Promise<void>;
    /** Re-reads the library, then rebuilds the playing song and the queue from it. */
    onRefreshLocalSongs: () => Promise<void>;
    resolveLocalSongRecord: (song: SongResult | null | undefined) => LocalSong | undefined;
    isLocalSongLiked: (song: SongResult | null) => boolean;
    /** How many hearts the song is rated, or null. Reads the same shelves `rateSong` writes. */
    localSongRating: (song: SongResult | null) => SongRating | null;
    handleLike: () => Promise<void>;
    saveCurrentQueueAsLocalPlaylist: (name: string) => Promise<void>;
    addPickedSongsToLocalPlaylist: (playlistId: string, songs: SongResult[]) => Promise<void>;
    /** Takes the picked songs out of a playlist (the picker's "click the standing shelf again"). */
    removePickedSongsFromLocalPlaylist: (playlistId: string, songs: SongResult[]) => Promise<void>;
    createLocalPlaylistWithSongs: (name: string, songs: SongResult[]) => Promise<void>;
};

export const useLocalLibrary = (): LocalLibraryController => {
    const { t } = useTranslation();
    const [localSongs, setLocalSongs] = useState<LocalSong[]>([]);
    const [localPlaylists, setLocalPlaylists] = useState<LocalPlaylist[]>([]);

    const resolveLocalSongRecord = useCallback((song: SongResult | null | undefined): LocalSong | undefined => {
        if (!song || !isLocalPlaybackSong(song)) return undefined;
        return localSongs.find(localSong => localSong.id === song.localRef.songId);
    }, [localSongs]);

    const loadLocalSongs = useCallback(async () => {
        try {
            setLocalSongs(await getLocalSongs());
        } catch (error) {
            console.error('[Library] failed to load local songs:', error);
        }
    }, []);

    const loadLocalPlaylists = useCallback(async () => {
        try {
            setLocalPlaylists(await getLocalPlaylists());
        } catch (error) {
            console.error('[Library] failed to load local playlists:', error);
            // 以前这一步只在控制台留一行：歌单读不出来和「还没有歌单」在界面上长得一样。
            setStatusMessage({ type: 'error', text: t('status.playlistLoadFailed'), nonce: Date.now(), durationMs: 2400 });
        }
    }, [t]);

    const onRefreshLocalSongs = useCallback(async () => {
        const [songs] = await Promise.all([getLocalSongs(), loadLocalPlaylists()]);
        setLocalSongs(songs);

        // Everything the player holds is built from a library record, so a record that is gone (its
        // file deleted, its folder removed) takes its song out of the queue rather than leaving a
        // row the player can no longer open.
        const songsById = new Map(songs.map(song => [song.id, song]));
        const rebuild = (song: SongResult): SongResult | null => {
            if (!isLocalPlaybackSong(song)) return null;
            const localSong = songsById.get(song.localRef.songId);
            return localSong ? buildLocalQueue([localSong])[0] ?? null : null;
        };
        const store = usePlaybackStore.getState();
        if (store.currentSong) {
            const rebuiltCurrent = rebuild(store.currentSong);
            if (rebuiltCurrent) makeSongCurrent(rebuiltCurrent);
        }
        store.setPlayQueue(store.playQueue.map(rebuild).filter((song): song is SongResult => song !== null));
    }, [loadLocalPlaylists]);

    const favoritePlaylist = useMemo(
        () => localPlaylists.find(playlist => playlist.isFavorite) ?? null,
        [localPlaylists],
    );
    // A file imported twice leaves the playlist pointing at the canonical copy's id, while the
    // song playing may be the other one.
    const canonicalLocalSongIds = useMemo(() => buildCanonicalLocalSongIdIndex(localSongs), [localSongs]);

    const songRatingById = useMemo(() => collectSongRatings(localPlaylists), [localPlaylists]);

    const isLocalSongLiked = useCallback((song: SongResult | null) => {
        if (!song || !isLocalPlaybackSong(song) || !favoritePlaylist) return false;
        const songId = song.localRef.songId;
        return favoritePlaylist.songIds.includes(canonicalLocalSongIds.get(songId) ?? songId);
    }, [canonicalLocalSongIds, favoritePlaylist]);

    const localSongRating = useCallback((song: SongResult | null): SongRating | null => {
        if (!song || !isLocalPlaybackSong(song)) return null;
        const songId = song.localRef.songId;
        return songRatingById.get(canonicalLocalSongIds.get(songId) ?? songId) ?? null;
    }, [canonicalLocalSongIds, songRatingById]);

    const handleLike = useCallback(async () => {
        const song = usePlaybackStore.getState().currentSong;
        if (!song) return;
        const localSong = resolveLocalSongRecord(song);
        if (!isLocalPlaybackSong(song) || !localSong) return;

        // 心现在是五档评级：空 → ♥5 → 空 → ♥1 → ♥2 → ♥3 → ♥4 → ♥5 …（见 nextSongRating）。
        const canonicalSongId = canonicalLocalSongIds.get(localSong.id) ?? localSong.id;
        const current = songRatingById.get(canonicalSongId) ?? null;
        const next = nextSongRating(current, getLastSongRating(canonicalSongId));
        try {
            await rateSong(canonicalSongId, next);
            await loadLocalPlaylists();
            setStatusMessage({
                type: 'success',
                text: next === null ? t('status.ratingCleared') : t('status.rated', { count: next }),
                nonce: Date.now(),
                durationMs: 1200,
            });
        } catch (error) {
            console.error('[Library] failed to change the song rating', error);
            setStatusMessage({ type: 'error', text: t('status.likeFailed'), nonce: Date.now(), durationMs: 1600 });
        }
    }, [canonicalLocalSongIds, loadLocalPlaylists, resolveLocalSongRecord, songRatingById, t]);

    const resolvePickedSongs = useCallback((songs: SongResult[]): LocalSong[] => {
        const records = songs.map(song => (isLocalPlaybackSong(song) ? resolveLocalSongRecord(song) : undefined));
        if (records.length === 0 || records.some(record => !record)) {
            throw new Error('Picked songs are not all in the library');
        }
        return records as LocalSong[];
    }, [resolveLocalSongRecord]);

    const saveCurrentQueueAsLocalPlaylist = useCallback(async (name: string) => {
        const trimmed = name.trim();
        if (!trimmed) throw new Error('Playlist name is empty');
        const queueSongs = usePlaybackStore.getState().playQueue.map(resolveLocalSongRecord)
            .filter((song): song is LocalSong => Boolean(song?.id));
        if (queueSongs.length === 0) throw new Error('No local songs in the queue');

        try {
            await createLocalPlaylist(trimmed, queueSongs);
        } catch (error) {
            // 这条入口没有行内提示位（墙上工具与面板都只等一个 promise），所以在这里说一次。
            console.error('[Library] failed to save the queue as a playlist', error);
            setStatusMessage({ type: 'error', text: t('status.playlistSaveFailed'), nonce: Date.now(), durationMs: 2400 });
            throw error;
        }
        await loadLocalPlaylists();
    }, [loadLocalPlaylists, resolveLocalSongRecord, t]);

    const addPickedSongsToLocalPlaylist = useCallback(async (playlistId: string, songs: SongResult[]) => {
        await addSongsToLocalPlaylist(playlistId, resolvePickedSongs(songs));
        await loadLocalPlaylists();
    }, [loadLocalPlaylists, resolvePickedSongs]);

    const removePickedSongsFromLocalPlaylist = useCallback(async (playlistId: string, songs: SongResult[]) => {
        const ids = songs
            .map(song => (isLocalPlaybackSong(song) ? song.localRef.songId : ''))
            .map(id => (id === '' ? '' : (canonicalLocalSongIds.get(id) ?? id)))
            .filter(id => id !== '');
        if (ids.length === 0) return;
        await removeSongsFromLocalPlaylist(playlistId, ids);
        await loadLocalPlaylists();
    }, [canonicalLocalSongIds, loadLocalPlaylists]);

    const createLocalPlaylistWithSongs = useCallback(async (name: string, songs: SongResult[]) => {
        const trimmed = name.trim();
        if (!trimmed) throw new Error('Playlist name is empty');
        await createLocalPlaylist(trimmed, resolvePickedSongs(songs));
        await loadLocalPlaylists();
        setStatusMessage({ type: 'success', text: t('status.playlistUpdated') || '', nonce: Date.now(), durationMs: 1200 });
    }, [loadLocalPlaylists, resolvePickedSongs, t]);

    return {
        localSongs,
        localPlaylists,
        loadLocalSongs,
        loadLocalPlaylists,
        onRefreshLocalSongs,
        resolveLocalSongRecord,
        isLocalSongLiked,
        localSongRating,
        handleLike,
        saveCurrentQueueAsLocalPlaylist,
        addPickedSongsToLocalPlaylist,
        removePickedSongsFromLocalPlaylist,
        createLocalPlaylistWithSongs,
    };
};
