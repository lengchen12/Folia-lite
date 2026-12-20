import { useEffect } from 'react';
import type React from 'react';
import type { StatusMessage } from '../../../../types';
import { runStatusMessageTime, setStatusMessage as setStatusMsg } from '../../../../stores/useStatusMessageStore';

// App-level UI side effects that do not own playback business logic.
type UsePlaybackUiEffectsOptions = {

    statusMsg: StatusMessage | null;
    loadLocalSongs: () => void | Promise<void>;
    loadLocalPlaylists: () => Promise<void>;
    localMusicUpdatedEvent: string;
    localPlaylistsUpdatedEvent?: string;
    blobUrlRef: React.RefObject<string | null>;
    volumePreviewFrameRef: React.RefObject<number | null>;
    onClearPendingUnavailableSkip?: () => void;
};

export const usePlaybackUiEffects = ({
    statusMsg,
    loadLocalSongs,
    loadLocalPlaylists,
    localMusicUpdatedEvent,
    localPlaylistsUpdatedEvent,
    blobUrlRef,
    volumePreviewFrameRef,
    onClearPendingUnavailableSkip,
}: UsePlaybackUiEffectsOptions) => {
    useEffect(() => {
        const handleLocalMusicUpdated = () => {
            void loadLocalSongs();
            void loadLocalPlaylists();
        };

        window.addEventListener(localMusicUpdatedEvent, handleLocalMusicUpdated);
        return () => window.removeEventListener(localMusicUpdatedEvent, handleLocalMusicUpdated);
    }, [loadLocalPlaylists, loadLocalSongs, localMusicUpdatedEvent]);

    // 歌单自身的改动（隐藏、改名、删除）只重读歌单（含卡片墙的歌单架），不像曲库变更那样触发重扫。
    useEffect(() => {
        if (!localPlaylistsUpdatedEvent) return;
        const handleLocalPlaylistsUpdated = () => {
            void loadLocalPlaylists();
        };
        window.addEventListener(localPlaylistsUpdatedEvent, handleLocalPlaylistsUpdated);
        return () => window.removeEventListener(localPlaylistsUpdatedEvent, handleLocalPlaylistsUpdated);
    }, [loadLocalPlaylists, localPlaylistsUpdatedEvent]);

    useEffect(() => {
        return () => {
            if (blobUrlRef.current) {
                URL.revokeObjectURL(blobUrlRef.current);
            }
            if (volumePreviewFrameRef.current !== null) {
                cancelAnimationFrame(volumePreviewFrameRef.current);
            }
        };
    }, [blobUrlRef, volumePreviewFrameRef]);

    useEffect(() => {
        if (!statusMsg || statusMsg.persistent) {
            return;
        }

        // Stands still while the pointer rests on the toast.
        return runStatusMessageTime(statusMsg.durationMs ?? 3000, () => setStatusMsg(null));
    }, [setStatusMsg, statusMsg]);

    useEffect(() => {
        return () => onClearPendingUnavailableSkip?.();
    }, [onClearPendingUnavailableSkip]);
};
