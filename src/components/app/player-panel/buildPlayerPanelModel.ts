import type React from 'react';
import type { RefObject } from 'react';
import type UnifiedPanel from '../../UnifiedPanel';
import type { SongRating } from '../../../services/ratingNames';
import { setIsPanelOpen, setPanelTab } from '../../../stores/useAppViewStore';
import { openSettings } from '../../../stores/useSettingsModalStore';

// src/components/app/player-panel/buildPlayerPanelModel.ts

type UnifiedPanelProps = React.ComponentProps<typeof UnifiedPanel>;

export type PlayerPanelViewModel = {
    panelProps: UnifiedPanelProps;
};

// What usePlayerPanelModel can produce for itself: store reads, the two "open what is playing in the
// wall" entries and the copy-success handler. All of them used to be named in App.tsx twice - once
// as an argument and once as a dependency.
type PlayerPanelAmbient = {

    isPanelOpen: boolean;
    coverUrl: string | null;
    isLiked: boolean;
    songRating: SongRating | null;
    hasLyrics: boolean;
    lyricTimelineOffsetMs: number;
    playerState: UnifiedPanelProps['playback']['playerState'];
    hideToggleButton: boolean;
    activePlaybackContext: 'main' | 'stage';
    openCurrentLocalAlbum: UnifiedPanelProps['library']['onOpenCurrentLocalAlbum'];
    openCurrentLocalArtist: UnifiedPanelProps['library']['onOpenCurrentLocalArtist'];
    handleCopySongInfoSuccess: UnifiedPanelProps['library']['onCopySongInfoSuccess'];
    isDaylight: UnifiedPanelProps['account']['isDaylight'];
};

// What only the caller can supply: controller callbacks and values App.tsx computes.
export type PlayerPanelDeps = {
    navigateToHome: UnifiedPanelProps['playback']['onNavigateHome'];
    navigateToLattice: UnifiedPanelProps['queue']['onOpenLattice'];
    handleDirectHomeFromPanel: UnifiedPanelProps['playback']['onNavigateHomeDirect'];
    currentSong: UnifiedPanelProps['playback']['currentSong'];
    handleAlbumSelect: UnifiedPanelProps['playback']['onAlbumSelect'];
    handleArtistSelect: UnifiedPanelProps['playback']['onSelectArtist'];
    handleLike: UnifiedPanelProps['playback']['onLike'];
    theme: UnifiedPanelProps['playback']['theme'];
    handleUpdateLocalLyrics: UnifiedPanelProps['playback']['onUpdateLocalLyrics'];
    handleChangeLyricsSource: UnifiedPanelProps['playback']['onChangeLyricsSource'];
    handleLyricTimelineOffsetChange: UnifiedPanelProps['playback']['onLyricTimelineOffsetChange'];
    handleNextTrack: UnifiedPanelProps['playback']['onNextTrack'];
    handlePrevTrack: UnifiedPanelProps['playback']['onPrevTrack'];
    togglePlay: UnifiedPanelProps['playback']['onTogglePlay'];
    isNowPlayingControlDisabled: boolean;
    playQueue: UnifiedPanelProps['queue']['playQueue'];
    playSong: UnifiedPanelProps['queue']['onPlaySong'];
    queueScrollRef: RefObject<HTMLDivElement | null>;
    removeQueueSong: UnifiedPanelProps['queue']['onRemoveSong'];
    moveQueueSongToEnd: UnifiedPanelProps['queue']['onMoveSongToEnd'];
    moveQueueSongToNext: UnifiedPanelProps['queue']['onMoveSongToNext'];
    saveCurrentQueueAsLocalPlaylist: UnifiedPanelProps['library']['onSaveCurrentQueueAsPlaylist'];
};

type BuildPlayerPanelModelParams = PlayerPanelAmbient & PlayerPanelDeps;

// Builds the player panel model from raw app state and actions so App.tsx no longer assembles nested props inline.
export const buildPlayerPanelModel = ({
    isPanelOpen,
    navigateToHome,
    navigateToLattice,
    handleDirectHomeFromPanel,
    coverUrl,
    currentSong,
    handleAlbumSelect,
    handleArtistSelect,
    handleLike,
    isLiked,
    songRating,
    hasLyrics,
    theme,
    handleUpdateLocalLyrics,
    handleChangeLyricsSource,
    lyricTimelineOffsetMs,
    handleLyricTimelineOffsetChange,
    handleNextTrack,
    handlePrevTrack,
    playerState,
    togglePlay,
    hideToggleButton,
    activePlaybackContext,
    isNowPlayingControlDisabled,

    playQueue,
    playSong,
    queueScrollRef,
    removeQueueSong,
    moveQueueSongToEnd,
    moveQueueSongToNext,
    saveCurrentQueueAsLocalPlaylist,
    openCurrentLocalAlbum,
    openCurrentLocalArtist,
    handleCopySongInfoSuccess,
    isDaylight,
}: BuildPlayerPanelModelParams): PlayerPanelViewModel => ({
    panelProps: {
        playback: {
            isOpen: isPanelOpen,
            onTabChange: setPanelTab,
            onToggle: () => setIsPanelOpen(!isPanelOpen),
            onNavigateHome: navigateToHome,
            onNavigateHomeDirect: handleDirectHomeFromPanel,
            coverUrl,
            currentSong,
            onAlbumSelect: handleAlbumSelect,
            onSelectArtist: handleArtistSelect,
            onLike: handleLike,
            isLiked,
            rating: songRating,
            hasLyrics,
            theme,
            onUpdateLocalLyrics: handleUpdateLocalLyrics,
            onChangeLyricsSource: handleChangeLyricsSource,
            lyricTimelineOffsetMs,
            onLyricTimelineOffsetChange: handleLyricTimelineOffsetChange,
            onNextTrack: handleNextTrack,
            onPrevTrack: handlePrevTrack,
            playerState,
            onTogglePlay: togglePlay,
            hideToggleButton,
            isStageContext: activePlaybackContext === 'stage',
            playbackControlsDisabled: isNowPlayingControlDisabled,
            onOpenSettings: () => {
                openSettings('options');
            },

        },
        queue: {
            playQueue,
            onPlaySong: playSong,
            queueScrollRef,
            onRemoveSong: removeQueueSong,
            onMoveSongToEnd: moveQueueSongToEnd,
            onMoveSongToNext: moveQueueSongToNext,
            onOpenLattice: navigateToLattice,
        },
        library: {
            onSaveCurrentQueueAsPlaylist: saveCurrentQueueAsLocalPlaylist,
            onOpenCurrentLocalAlbum: openCurrentLocalAlbum,
            onOpenCurrentLocalArtist: openCurrentLocalArtist,
            onCopySongInfoSuccess: handleCopySongInfoSuccess,
        },
        account: {
            isDaylight,
        },
    },
});
