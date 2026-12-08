import React, { useCallback } from 'react';
import PlaylistImportReportDialog from '../../shared/PlaylistImportReportDialog';
import { usePlaylistImportReportStore } from '../../../stores/usePlaylistImportReportStore';
import {
    acceptUnresolvedPlaylistEntry,
    deleteLocalPlaylist,
    removeUnresolvedPlaylistEntry,
} from '../../../services/localPlaylistService';
import type { PlaylistImportAutoAcceptChoice } from '../../shared/playlistImportReportModel';

// src/components/app/overlays/PlaylistImportReportHost.tsx
// Keeps the import report store, the sheet and the playlist services in one place, the way
// AddToPlaylistHost does for the picker. Mounted at the app root: the import starts on the home page
// and the library refresh that follows must not take the report down with it.

interface PlaylistImportReportHostProps {
    isDaylight?: boolean;
    /** Reloads the local library (and playlists) after a row is accepted, dropped or the import undone. */
    onRefreshLocalSongs: () => Promise<void> | void;
}

const PlaylistImportReportHost: React.FC<PlaylistImportReportHostProps> = ({
    isDaylight = false,
    onRefreshLocalSongs,
}) => {
    const report = usePlaylistImportReportStore(state => state.report);
    const close = usePlaylistImportReportStore(state => state.close);

    const handleAcceptCandidate = useCallback(async (path: string, songId: string) => {
        const playlistId = usePlaylistImportReportStore.getState().report?.playlistId;
        if (!playlistId) return;
        await acceptUnresolvedPlaylistEntry(playlistId, path, songId);
        await onRefreshLocalSongs();
    }, [onRefreshLocalSongs]);

    const handleRemoveRow = useCallback(async (path: string) => {
        const playlistId = usePlaylistImportReportStore.getState().report?.playlistId;
        if (!playlistId) return;
        await removeUnresolvedPlaylistEntry(playlistId, path);
        await onRefreshLocalSongs();
    }, [onRefreshLocalSongs]);

    const handleAcceptAll = useCallback(async (choices: readonly PlaylistImportAutoAcceptChoice[]) => {
        const playlistId = usePlaylistImportReportStore.getState().report?.playlistId;
        if (!playlistId) return;
        for (const choice of choices) {
            await acceptUnresolvedPlaylistEntry(playlistId, choice.path, choice.songId);
        }
        await onRefreshLocalSongs();
    }, [onRefreshLocalSongs]);

    const handleCancelImport = useCallback(async () => {
        const playlistId = usePlaylistImportReportStore.getState().report?.playlistId;
        if (!playlistId) return;
        await deleteLocalPlaylist(playlistId);
        await onRefreshLocalSongs();
    }, [onRefreshLocalSongs]);

    return (
        <PlaylistImportReportDialog
            isOpen={report !== null}
            isDaylight={isDaylight}
            report={report}
            onClose={close}
            onAcceptCandidate={handleAcceptCandidate}
            onRemoveRow={handleRemoveRow}
            onAcceptAll={handleAcceptAll}
            onCancelImport={handleCancelImport}
        />
    );
};

export default PlaylistImportReportHost;
