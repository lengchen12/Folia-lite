import type { PlayerState, LyricData, SubtitleContentMode } from '../types';
import type { PlayMode } from '../player/sequencing';
import type { VideoExportPreset, VideoExportStartMode, VideoExportState } from './videoExport';

// src/types/remoteControl.ts
// Shared payloads for the Electron remote control window.
export type PlayerChromeVisibilityMode = 'always-hidden' | 'always-visible' | 'auto-hide';

export interface RemoteTrackTransition {
    /** Unix time when the audible AutoMix/Crossfade transition started. */
    startedAtMs: number;
    /** Actual wall-clock span scheduled by the shared transition session. */
    durationSec: number;
    /** Point inside the span where the incoming track becomes dominant, 0..1. */
    crossover: number;
}

/** One row of the play queue as the remote window shows it. Built by the main window. */
export interface RemoteQueueItem {
    /** getPlaybackSongKey: the remote names a row by it, so a queue that moved meanwhile still finds it. */
    readonly key: string;
    readonly title: string;
    readonly artist: string;
    /** Already translated ("Unavailable", "Video"), or empty. */
    readonly tag: string;
    /** Normalized: position, title, artists, album, aliases, translated names. */
    readonly searchText: string;
}

export type RemoteQueueCommandType = 'queue-play' | 'queue-play-next' | 'queue-move-to-end' | 'queue-remove';

/** A row of the queue acted on from the remote: its key, and where it was in the queue the remote saw. */
export interface RemoteQueueCommand {
    type: RemoteQueueCommandType;
    key: string;
    index: number;
}

/** Where the remote window grew to show the queue, and by how much. */
export interface RemoteQueueExpansion {
    direction: 'down' | 'up';
    /** Pixels added to the window's height. */
    height: number;
}

export type RemoteControlCommand =
    | { type: 'play-pause' }
    | { type: 'play' }
    | { type: 'pause' }
    | { type: 'previous' }
    | { type: 'next' }
    | { type: 'seek'; time: number }
    | { type: 'cycle-loop-mode' }
    | { type: 'song-play'; songId: string; mode?: 'queue' | 'next' | 'now' }
    | { type: 'playlist-play'; playlistId: string; mode: 'now' | 'queue' }
    | { type: 'playlist-add-songs'; playlistId: string; songIds: string[] }
    | { type: 'visualizer-set'; mode: string }
    | { type: 'visualizer-background-set'; mode: string }
    | { type: 'vocal-set'; on: boolean }
    | { type: 'vocal-mode-set'; mode: RemoteControlVocalMode }
    | { type: 'equalizer-set'; enabled?: boolean; preset?: string; gains?: number[] }
    | { type: 'stem-mixer-set'; enabled?: boolean; preset?: string; gains?: number[] }
    | { type: 'resize-main-window'; width: number; height: number }
    | { type: 'set-main-window-border-visible'; visible: boolean }
    | { type: 'set-main-window-click-through'; enabled: boolean }
    | { type: 'set-main-window-always-on-top'; enabled: boolean }
    | { type: 'set-transparent-mode-enabled'; enabled: boolean }
    | { type: 'disable-transparent-mode' }
    | { type: 'cycle-player-chrome-visibility-mode' }
    | { type: 'set-player-chrome-visibility-mode'; mode: PlayerChromeVisibilityMode }
    | { type: 'start-export'; preset: VideoExportPreset; startMode: VideoExportStartMode }
    | { type: 'stop-export' }
    | { type: 'cancel-export' }
    | { type: 'toggle-like' }
    | { type: 'add-to-playlist' }
    | RemoteQueueCommand;

export interface RemoteControlPlaylistSummary {
    id: string;
    name: string;
    trackCount: number;
    writable: boolean;
}

export interface RemoteControlVisualizerOption {
    id: string;
    label: string;
}

export interface RemoteControlVisualizerState {
    mode: string;
    backgroundMode: string | null;
    modes: RemoteControlVisualizerOption[];
    backgrounds: RemoteControlVisualizerOption[];
}

export type RemoteControlVocalReason = 'automix' | 'external' | 'noGpu' | 'tooSlow' | null;
export type RemoteControlVocalMode = 'original' | 'accompaniment' | 'vocals';

export interface RemoteControlVocalState {
    /** True while the stem mixer is actively playing the karaoke preset (vocals gain at 0). */
    muted: boolean;
    /** 播放器三态：原始（原样输出）、伴奏（去人声）、清唱（只留人声）。 */
    mode: RemoteControlVocalMode;
    /** Device capability is present (no real blocker); HiFi route is not a blocker, the switch moves the song to Web. */
    available: boolean;
    reason: RemoteControlVocalReason;
    phase: string | null;
    progress?: number | null;
    /** Current playback route, for the phone's "switching to Web / back to HiFi" state. */
    route: 'web' | 'hifi';
}

export interface RemoteControlThemeState {
    isDaylight: boolean;
    backgroundColor: string;
    primaryColor: string;
    accentColor: string;
    secondaryColor: string;
}

export interface RemoteControlEqualizerState {
    enabled: boolean;
    available: boolean;
    gains: number[];
    preset: string;
    presets: string[];
}

export interface RemoteControlStemMixerState {
    enabled: boolean;
    available: boolean;
    gains: number[];
    preset: string;
    presets: string[];
    blockedReason: RemoteControlVocalReason;
    phase: string | null;
    route: 'web' | 'hifi';
}

export interface RemoteControlSnapshot {
    hasTrack: boolean;
    /** 当前曲目标识，遥控窗口据此判断"换歌了"并触发过渡 */
    trackKey: string | null;
    title: string | null;
    artist: string | null;
    coverUrl: string | null;
    currentTime: number;
    duration: number;
    playerState: PlayerState;
    playMode: PlayMode;
    canGoPrevious: boolean;
    canGoNext: boolean;
    prevTrackTitle: string | null;
    prevTrackCoverUrl: string | null;
    nextTrackKey: string | null;
    nextTrackTitle: string | null;
    nextTrackArtist: string | null;
    nextTrackCoverUrl: string | null;
    /** Present while an AutoMix or explicitly selected Crossfade transition is audible. */
    trackTransition: RemoteTrackTransition | null;
    controlsDisabled: boolean;
    transparentModeEnabled: boolean;
    mainWindowClickThroughEnabled: boolean;
    mainWindowAlwaysOnTop: boolean;
    mainWindowBorderVisible: boolean;
    playerChromeVisibilityMode: PlayerChromeVisibilityMode;
    exportState: VideoExportState;
    isDaylight?: boolean;
    lyrics?: LyricData | null;
    lyricOffsetMs?: number;
    /** The main window's setting for what sits under a lyric line; the remote's second line follows it. */
    subtitleContentMode: SubtitleContentMode;
    isLiked?: boolean;
    /** Hearts this song stands on (1–5), or null when it has no rating yet. */
    songRating?: number | null;
    canLike?: boolean;
    /** The current song can be put in a playlist, and the picker has somewhere to put it. */
    canAddToPlaylist?: boolean;
    updatedAt: number;
    /** Changes after an intentional seek or a new media timeline, permitting small backward seeks. */
    clockRevision?: number;
    /**
     * The play queue. Like `lyrics`, only sent when it changed (and on the first publish after the
     * remote opens); the main process and the remote keep the last one sent.
     */
    queue?: readonly RemoteQueueItem[];
    /** Key of the song the player holds (during an AutoMix blend the incoming one; `trackKey` is the audible one). */
    queuePlayingKey?: string | null;
    /** Non-hidden playlists, newest snapshot first; capped by the LAN hub. */
    playlists?: readonly RemoteControlPlaylistSummary[];
    visualizer?: RemoteControlVisualizerState;
    vocal?: RemoteControlVocalState;
    theme?: RemoteControlThemeState;
    equalizer?: RemoteControlEqualizerState;
    stemMixer?: RemoteControlStemMixerState;
}
