import { PlayerState, type LyricData, type PlaybackContext, type SongResult, type StagePlayerSnapshot, type SubtitleContentMode } from '../types';
import type {
    PlayerChromeVisibilityMode,
    RemoteControlPlaylistSummary,
    RemoteControlEqualizerState,
    RemoteControlSnapshot,
    RemoteControlStemMixerState,
    RemoteControlThemeState,
    RemoteControlVisualizerState,
    RemoteControlVocalReason,
    RemoteControlVocalState,
    RemoteTrackTransition,
} from '../types/remoteControl';
import type { VideoExportState } from '../types/videoExport';
import type { PlayMode } from '../player/sequencing';
import { getPlaybackSongKey } from './appPlaybackGuards';
import { queueIndexOf, resolvePlaybackNeighbors } from './playbackNeighbors';
import { resolvePlaybackSongArtist, resolvePlaybackSongCoverUrl } from './playbackSongMeta';

// src/utils/playbackSyncBridge.ts
// Derives shared playback publisher models before adapting them to Electron-facing protocols.

export interface PlaybackSyncBridgeModel {
    activePlaybackContext: PlaybackContext;
    currentSong: SongResult | null;
    playQueue: SongResult[];
    hasTrack: boolean;
    title: string | null;
    artist: string | null;
    coverUrl: string | null;
    currentIndex: number;
    currentTimeSec: number;
    durationSec: number;
    playerState: PlayerState;
    loopMode: 'off' | 'all' | 'one';
    playMode: PlayMode;
    canGoPrevious: boolean;
    canGoNext: boolean;
    controlsDisabled: boolean;
    transparentModeEnabled: boolean;
    mainWindowClickThroughEnabled: boolean;
    mainWindowAlwaysOnTop: boolean;
    mainWindowBorderVisible: boolean;
    playerChromeHidden: boolean;
    exportState: VideoExportState;
    isDaylight: boolean;
    isLiked: boolean;
    /** Hearts this song stands on (1-5), or null when it has no rating yet. */
    songRating: number | null;
    lyricOffsetMs?: number;
    sampledAt: number;
}

export interface BuildPlaybackSyncBridgeModelArgs {
    activePlaybackContext: PlaybackContext;
    currentSong: SongResult | null;
    playQueue: SongResult[];
    currentTimeSec: number;
    durationSec: number;
    playerState: PlayerState;
    coverUrl: string | null;
    cachedCoverUrl?: string | null;
    effectiveLoopMode: 'off' | 'all' | 'one';
    playMode: PlayMode;
    controlsDisabled: boolean;
    transparentModeEnabled: boolean;
    mainWindowClickThroughEnabled: boolean;
    mainWindowAlwaysOnTop?: boolean;
    mainWindowBorderVisible: boolean;
    playerChromeHidden: boolean;
    exportState: VideoExportState;
    isDaylight: boolean;
    isLiked: boolean;
    /** Hearts this song stands on (1-5); omitted when the caller does not know. */
    songRating?: number | null;
    lyricOffsetMs?: number;
    sampledAt?: number;
}

export interface RemoteControlSnapshotOptions {
    lyrics?: LyricData | null;
    includeLyrics?: boolean;
    playerChromeVisibilityMode: PlayerChromeVisibilityMode;
    subtitleContentMode: SubtitleContentMode;
    trackTransition?: RemoteTrackTransition | null;
    playlists?: RemoteControlPlaylistSummary[];
    visualizer?: RemoteControlVisualizerState;
    vocal?: RemoteControlVocalState;
    theme?: RemoteControlThemeState;
    equalizer?: RemoteControlEqualizerState;
    stemMixer?: RemoteControlStemMixerState;
}

export interface RemoteVocalStateInput {
    /** Stem mixer is actually taking over playback right now. */
    active: boolean;
    block: RemoteControlVocalReason;
    gains: readonly [number, number, number, number];
    phase: string;
    route: 'web' | 'hifi';
    mode: 'original' | 'accompaniment' | 'vocals';
}

/** Pure derivation shared by the Electron publisher and its unit tests. */
export const buildRemoteVocalState = ({
    active,
    block,
    gains,
    phase,
    route,
    mode,
}: RemoteVocalStateInput): RemoteControlVocalState => ({
    muted: active && gains[3] === 0,
    mode,
    available: block === null,
    reason: block ?? null,
    phase,
    progress: null,
    route,
});

const clampFiniteNumber = (value: number, fallback = 0): number => {
    return Number.isFinite(value) ? value : fallback;
};

const getPlaybackSyncBridgeCoverUrl = (
    song: SongResult | null,
    coverUrl: string | null,
    cachedCoverUrl: string | null | undefined,
): string | null => {
    return coverUrl || cachedCoverUrl || resolvePlaybackSongCoverUrl(song);
};

// Builds the single playback model used by Electron publishers with protocol-specific adapters.
export const buildPlaybackSyncBridgeModel = ({
    activePlaybackContext,
    currentSong,
    playQueue,
    currentTimeSec,
    durationSec,
    playerState,
    coverUrl,
    cachedCoverUrl,
    effectiveLoopMode,
    playMode,
    controlsDisabled,
    transparentModeEnabled,
    mainWindowClickThroughEnabled,
    mainWindowAlwaysOnTop = false,
    mainWindowBorderVisible,
    playerChromeHidden,
    exportState,
    isDaylight,
    isLiked,
    songRating = null,
    lyricOffsetMs,
    sampledAt = Date.now(),
}: BuildPlaybackSyncBridgeModelArgs): PlaybackSyncBridgeModel => {
    const hasTrack = Boolean(currentSong);
    const currentIndex = queueIndexOf(playQueue, currentSong);
    // The same answer as the main window's arrows: enabled exactly when the press does something.
    const neighbors = resolvePlaybackNeighbors({
        playQueue,
        currentSong,
        loopMode: effectiveLoopMode,
    });
    const safeCurrentTimeSec = Math.max(0, clampFiniteNumber(currentTimeSec));
    const safeDurationSec = Math.max(0, clampFiniteNumber(durationSec));

    return {
        activePlaybackContext,
        currentSong,
        playQueue,
        hasTrack,
        title: currentSong?.name ?? null,
        artist: resolvePlaybackSongArtist(currentSong),
        coverUrl: getPlaybackSyncBridgeCoverUrl(currentSong, coverUrl, cachedCoverUrl),
        currentIndex,
        currentTimeSec: safeCurrentTimeSec,
        durationSec: safeDurationSec,
        playerState,
        loopMode: effectiveLoopMode,
        playMode,
        canGoPrevious: neighbors.prev.canGo,
        canGoNext: neighbors.next.canGo,
        controlsDisabled: controlsDisabled || !hasTrack,
        transparentModeEnabled,
        mainWindowClickThroughEnabled,
        mainWindowAlwaysOnTop,
        mainWindowBorderVisible,
        playerChromeHidden,
        exportState,
        isDaylight,
        isLiked,
        songRating,
        lyricOffsetMs,
        sampledAt,
    };
};

export const buildRemoteControlSnapshotFromPlaybackSyncBridge = (
    model: PlaybackSyncBridgeModel,
    options: RemoteControlSnapshotOptions,
): RemoteControlSnapshot => {
    const neighbors = resolvePlaybackNeighbors({
        playQueue: model.playQueue,
        currentSong: model.currentSong,
        loopMode: model.loopMode,
        // 遥控窗口要靠邻居的艺术家与封面预读下一首
        withMetadata: true,
    });

    return {
    hasTrack: model.hasTrack,
    // 没有可控曲目时（舞台播放）与 prev/nextTrackKey 保持一致地置空，
    // 否则占位面会被 key 到一首歌上，之后真正播这首时节点被复用、动画不触发
    trackKey: model.hasTrack && model.currentSong ? getPlaybackSongKey(model.currentSong) : null,
    title: model.title,
    artist: model.artist,
    coverUrl: model.coverUrl,
    currentTime: model.currentTimeSec,
    duration: model.durationSec,
    playerState: model.playerState,
    playMode: model.playMode,
    canGoPrevious: model.canGoPrevious,
    canGoNext: model.canGoNext,
    prevTrackTitle: neighbors.prev.title,
    prevTrackCoverUrl: neighbors.prev.coverUrl,
    nextTrackKey: neighbors.next.key,
    nextTrackTitle: neighbors.next.title,
    nextTrackArtist: neighbors.next.artist,
    nextTrackCoverUrl: neighbors.next.coverUrl,
    trackTransition: options.trackTransition ?? null,
    controlsDisabled: model.controlsDisabled,
    transparentModeEnabled: model.transparentModeEnabled,
    mainWindowClickThroughEnabled: model.mainWindowClickThroughEnabled,
    mainWindowAlwaysOnTop: model.mainWindowAlwaysOnTop,
    mainWindowBorderVisible: model.mainWindowBorderVisible,
    playerChromeVisibilityMode: options.playerChromeVisibilityMode,
    exportState: model.exportState,
    isDaylight: model.isDaylight,
    ...(options.includeLyrics ? { lyrics: options.lyrics ?? null } : {}),
    lyricOffsetMs: model.lyricOffsetMs,
    subtitleContentMode: options.subtitleContentMode,
    isLiked: model.isLiked,
    songRating: model.songRating,
    updatedAt: model.sampledAt,
    ...(options.playlists !== undefined ? { playlists: options.playlists } : {}),
    ...(options.visualizer !== undefined ? { visualizer: options.visualizer } : {}),
    ...(options.vocal !== undefined ? { vocal: options.vocal } : {}),
    ...(options.theme !== undefined ? { theme: options.theme } : {}),
    ...(options.equalizer !== undefined ? { equalizer: options.equalizer } : {}),
    ...(options.stemMixer !== undefined ? { stemMixer: options.stemMixer } : {}),
    };
};

export const buildTaskbarControlsFromPlaybackSyncBridge = (model: PlaybackSyncBridgeModel) => ({
    hasActiveTrack: model.hasTrack,
    canGoPrevious: model.canGoPrevious,
    canGoNext: model.canGoNext,
    isPlaying: model.hasTrack && model.playerState === PlayerState.PLAYING,
});
