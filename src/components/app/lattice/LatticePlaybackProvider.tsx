import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { canOpenPlaylistPickerFor, openAddSongsToPlaylist } from '../../../stores/useAddToPlaylistStore';
import { openSongInfoPanel } from '../../../stores/useAppViewStore';
import type { LyricData, SongResult } from '../../../types';
import type { CommandPalettePlaybackContext } from '../../command-palette/types';
import type { PlayerControlSlotContext } from '../../floating-player/playerControlSlotActions';
import { resolveLikeAvailability } from '../../../utils/playerLikeAvailability';
import { resolvePlaybackNeighbors } from '../../../utils/playbackNeighbors';
import { loopOfPlayMode } from '../../../player/sequencing';

// src/components/app/lattice/LatticePlaybackProvider.tsx
// Reuses the main bar's playback actions for the thin control strip on the wall.
export type LatticePlaybackActions = {
    playback: Pick<CommandPalettePlaybackContext, 'prev' | 'next' | 'toggleLoop' | 'toggleSongLike' | 'isSongLiked' | 'songRating'>;
    playMode: PlayerControlSlotContext['playMode'];
    invokeCommandById: PlayerControlSlotContext['invokeCommandById'];
    canInvokeCommandById: PlayerControlSlotContext['canInvokeCommandById'];
    disabled?: boolean;
};
const PlaybackContext = createContext<PlayerControlSlotContext | null>(null);
export const useLatticePlaybackActions = () => {
    const context = useContext(PlaybackContext);
    if (!context) throw new Error('Lattice playback controls need their provider');
    return context;
};

type Props = {
    actions: LatticePlaybackActions;
    currentSong: SongResult | null;
    queue: SongResult[];
    lyrics: LyricData | null;
    children: ReactNode;
};

export default function LatticePlaybackProvider({ actions, currentSong, queue, children }: Props) {
    const context = useMemo<PlayerControlSlotContext>(() => {
        const neighbors = resolvePlaybackNeighbors({ playQueue: queue, currentSong, loopMode: loopOfPlayMode(actions.playMode) });
        return {
            playMode: actions.playMode,
            onToggleLoop: actions.playback.toggleLoop,
            onPrev: actions.playback.prev,
            onNext: actions.playback.next,
            canPrev: neighbors.prev.canGo && !actions.disabled,
            canNext: neighbors.next.canGo && !actions.disabled,
            onLike: () => { void actions.playback.toggleSongLike(); },
            isLiked: actions.playback.isSongLiked,
            songRating: actions.playback.songRating,
            likeDisabled: resolveLikeAvailability(currentSong, Boolean(actions.disabled)).disabled,
            // Lattice 里这条胶囊是预览用的，喜爱度投票走悬浮播放器（useAppOverlaysModel）。
            onTasteVote: () => {},
            canVoteTaste: false,
            canAddToPlaylist: Boolean(currentSong && canOpenPlaylistPickerFor(currentSong)),
            openSongInfo: openSongInfoPanel,
            onAddToPlaylist: () => {
                if (currentSong) openAddSongsToPlaylist([currentSong]);
            },
            invokeCommandById: actions.invokeCommandById,
            canInvokeCommandById: actions.canInvokeCommandById,
        };
    }, [actions, currentSong, queue]);
    return <PlaybackContext.Provider value={context}>
        {children}
    </PlaybackContext.Provider>;
}
