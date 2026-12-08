import React, { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import PlaylistPickerDialog from '../../shared/PlaylistPickerDialog';
import { canOpenPlaylistPickerFor, useAddToPlaylistStore, type AddToPlaylistAvailability } from '../../../stores/useAddToPlaylistStore';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { buildCanonicalLocalSongIdIndex } from '../../../services/localPlaylistService';
import { isLocalPlaybackSong } from '../../../utils/appPlaybackGuards';
import { LOCAL_FAVORITES_CHANGED } from '../../../services/localFavorites';
import { setStatusMessage } from '../../../stores/useStatusMessageStore';
import type { LocalPlaylist, LocalSong, SongResult } from '../../../types';
import type { SongRating } from '../../../services/ratingNames';

// src/components/app/overlays/AddToPlaylistHost.tsx
// Keeps the "add to playlist" store, the dialog and the library in one place. The store only knows
// whether the action applies and whether it can run; this host works both out from the songs the
// callers named, draws the picker, and writes through the same two handlers the collection page uses.
//
// It is mounted at the app root, not inside the panel: the command palette entry and a Lattice card
// both open it with the panel closed.

interface AddToPlaylistHostProps {
    localSongs: readonly LocalSong[];
    localPlaylists: readonly LocalPlaylist[];
    isDaylight?: boolean;
    /** Writes the picked songs into an existing playlist (and reloads it). */
    onAddSongsToPlaylist: (playlistId: string, songs: SongResult[]) => Promise<void>;
    /** Takes the picked songs back out of a playlist (and reloads it). */
    onRemoveFromPlaylist: (playlistId: string, songs: SongResult[]) => Promise<void>;
    /** The rating the selected song already has, so the picker can toggle it off. */
    getSongRating: (song: SongResult | null) => SongRating | null;
    /** Re-reads the playlists after a rating change, so the shelves and the marks agree. */
    onRefreshPlaylists: () => Promise<void>;
    /** Creates a playlist holding the picked songs (and reloads the list). */
    onCreatePlaylistWithSongs: (name: string, songs: SongResult[]) => Promise<void>;
}

const AddToPlaylistHost: React.FC<AddToPlaylistHostProps> = ({
    localSongs,
    localPlaylists,
    isDaylight = false,
    onAddSongsToPlaylist,
    onRemoveFromPlaylist,
    getSongRating,
    onRefreshPlaylists,
    onCreatePlaylistWithSongs,
}) => {
    const { t } = useTranslation();
    const isOpen = useAddToPlaylistStore(state => state.isOpen);
    const requested = useAddToPlaylistStore(state => state.songs);
    const close = useAddToPlaylistStore(state => state.close);
    const setAvailability = useAddToPlaylistStore(state => state.setAvailability);
    const currentSong = usePlaybackStore(state => state.currentSong);

    // What the dialog acts on: the songs a caller named, or the one that is playing.
    const songs = useMemo<readonly SongResult[]>(() => {
        if (requested !== null && requested.length > 0) return requested;
        return currentSong !== null ? [currentSong] : [];
    }, [requested, currentSong]);

    const isApplicable = songs.length > 0 && songs.every(song => canOpenPlaylistPickerFor(song));
    // Making a playlist needs no existing one, so an empty library still allows the action.
    const canAdd = isApplicable;

    useEffect(() => {
        const next: AddToPlaylistAvailability = {
            isApplicable,
            canAdd,
            disabledReason: isApplicable ? undefined : t('playlistPicker.localOnly'),
        };
        const current = useAddToPlaylistStore.getState().availability;
        // Publish on change only: this effect runs on every song change, and writing the store on
        // each of them would re-render everything that reads the availability.
        if (current.isApplicable === next.isApplicable
            && current.canAdd === next.canAdd
            && current.disabledReason === next.disabledReason) {
            return;
        }
        setAvailability(next);
    }, [isApplicable, canAdd, setAvailability, t]);

    const librarySongIds = useMemo(() => new Set(localSongs.map(song => song.id)), [localSongs]);
    const canonicalIds = useMemo(() => buildCanonicalLocalSongIdIndex([...localSongs]), [localSongs]);
    // 选择器拿一首歌时给出的是文件那条记录，歌单里存的可能是它的 canonical：先换算再比。
    const pendingIds = useMemo(
        () => songs
            .map(song => (isLocalPlaybackSong(song) ? song.localRef.songId : ''))
            .map(id => (id === '' ? '' : (canonicalIds.get(id) ?? id)))
            .filter(id => id !== ''),
        [canonicalIds, songs],
    );

    // 评级写的是歌单（五个心就是歌单），写完得让本组件拿到新歌单，否则高亮还是旧的。
    useEffect(() => {
        const refresh = () => { void onRefreshPlaylists(); };
        window.addEventListener(LOCAL_FAVORITES_CHANGED, refresh);
        return () => window.removeEventListener(LOCAL_FAVORITES_CHANGED, refresh);
    }, [onRefreshPlaylists]);

    // 选完不关窗：一次给三张歌单加歌不该开三次框。只有 Esc / 叉号 / 点遮罩才关。
    const handleAdd = useCallback(async (playlistId: string, picked: readonly SongResult[]) => {
        try {
            await onAddSongsToPlaylist(playlistId, [...picked]);
            setStatusMessage({ type: 'success', text: t('status.playlistUpdated'), nonce: Date.now(), durationMs: 1400 });
        } catch (error) {
            setStatusMessage({ type: 'error', text: t('playlistPicker.addFailed'), nonce: Date.now(), durationMs: 2400 });
            throw error;
        }
    }, [onAddSongsToPlaylist, t]);

    const handleRemove = useCallback(async (playlistId: string, picked: readonly SongResult[]) => {
        try {
            await onRemoveFromPlaylist(playlistId, [...picked]);
            setStatusMessage({ type: 'success', text: t('status.playlistUpdated'), nonce: Date.now(), durationMs: 1400 });
        } catch (error) {
            setStatusMessage({ type: 'error', text: t('playlistPicker.addFailed'), nonce: Date.now(), durationMs: 2400 });
            throw error;
        }
    }, [onRemoveFromPlaylist, t]);

    const handleCreate = useCallback(async (name: string, picked: readonly SongResult[]) => {
        try {
            // The library hook says "playlist updated" itself once the new one is written.
            await onCreatePlaylistWithSongs(name, [...picked]);
        } catch (error) {
            setStatusMessage({ type: 'error', text: t('playlistPicker.createFailed'), nonce: Date.now(), durationMs: 2400 });
            throw error;
        }
    }, [onCreatePlaylistWithSongs, t]);

    return (
        <PlaylistPickerDialog
            isOpen={isOpen}
            isDaylight={isDaylight}
            songs={songs}
            playlists={localPlaylists}
            librarySongIds={librarySongIds}
            onClose={close}
            songRating={songs.length === 1 ? getSongRating(songs[0]) : null}
            pendingIds={pendingIds}
            onAddToPlaylist={handleAdd}
            onRemoveFromPlaylist={handleRemove}
            onCreatePlaylist={handleCreate}
        />
    );
};

export default AddToPlaylistHost;
