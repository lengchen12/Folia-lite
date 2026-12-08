import type { PlaybackRoute } from '../../../types/hifi';

// src/components/app/presentation/buildPlayerViewFlags.ts

// Builds top-level player-view booleans used by the shell, overlays, and floating controls.
export const buildPlayerViewFlags = ({
    currentView,
    disableHomeDynamicBackground,
    hidePlayerProgressBar,
    hidePlayerTranslationSubtitle,
    hidePlayerRightPanelButton,
    audioSrc,
    playbackRoute,
    hasHifiTrack,
}: {
    currentView: string;
    disableHomeDynamicBackground: boolean;
    hidePlayerProgressBar: boolean;
    hidePlayerTranslationSubtitle: boolean;
    hidePlayerRightPanelButton: boolean;
    audioSrc: string | null;
    /** Which engine sounds the current song. On 'hifi' audioSrc is always null: mpv plays it. */
    playbackRoute: PlaybackRoute;
    /** useHifiTrackStore has a current track (loading, ready, or the one mpv still holds). */
    hasHifiTrack: boolean;
}) => {
    const isPlayerView = currentView === 'player';
    return {
        isPlayerView,
        shouldPauseVisualizerBackground: currentView !== 'player' && disableHomeDynamicBackground,
        shouldHidePlayerProgressBar: isPlayerView && hidePlayerProgressBar,
        shouldHidePlayerTranslationSubtitle: isPlayerView && hidePlayerTranslationSubtitle,
        shouldHidePlayerRightPanelButton: isPlayerView && hidePlayerRightPanelButton,
        canToggleCurrentPlayback: Boolean(audioSrc || (playbackRoute === 'hifi' && hasHifiTrack)),
    };
};
