import { useRemoteSeekRevision } from '../../../remote/useRemoteSeekRevision';
import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import type { RefObject } from 'react';
import type { PlayerChromeVisibilityMode, RemoteControlCommand, RemoteControlSnapshot } from '../../../../types/remoteControl';
import type { PlayMode } from '../../../../player/sequencing';
import type { VideoExportState } from '../../../../types/videoExport';
import { buildPlaybackSyncBridgeModel, buildRemoteControlSnapshotFromPlaybackSyncBridge, buildTaskbarControlsFromPlaybackSyncBridge } from '../../../../utils/playbackSyncBridge';
import { getPlaybackSongKey, getPlaybackSourceRef } from '../../../../utils/appPlaybackGuards';
import { createRemoteTrackTransitionFeed, type RemoteTrackTransitionFeed } from './remoteTrackTransitionFeed';
import { buildRemoteQueueItems, isRemoteQueueCommand } from './remoteQueueFeed';
import { runTransportButtonAction } from './useTransportCommandRefs';
import i18n from '../../../../i18n/config';
import { useStableActionSurface } from '../../../../hooks/useStableCallbacks';
import { useLanRemoteCoverResponder } from '../../../../hooks/useLanRemoteCoverResponder';
import { selectDisplayCoverUrl, selectDisplayDuration, selectDisplayLyrics, selectDisplayPlayerState, selectDisplaySong, usePlaybackStore } from '../../../../stores/usePlaybackStore';
import { useAppChromeStore } from '../../../../stores/useAppChromeStore';
import { useThemeSettingsStore } from '../../../../stores/useThemeSettingsStore';
import { usePlayerChromeSettingsStore } from '../../../../stores/usePlayerChromeSettingsStore';
import { useTypographySettingsStore } from '../../../../stores/useTypographySettingsStore';
import { currentTime } from '../../../../stores/motionSignals';
import { openAddToPlaylist, useAddToPlaylistStore } from '../../../../stores/useAddToPlaylistStore';
import { getObservedMedia } from '../../../../services/hifi/hifiMediaShim';
import { seekHifiRoute } from '../../../hifi/hifiRouteTransport';
import { PlayerState } from '../../../../types';
import type { SongResult } from '../../../../types';

// Bridges Electron-specific shell features without coupling to UI components.

type UseElectronPlaybackBridgeOptions = {
    isElectronWindow: boolean;
    playerChromeVisibilityMode: PlayerChromeVisibilityMode;
    onRemotePlayerChromeVisibilityModeCycle?: () => void;
    onRemotePlayerChromeVisibilityModeSet?: (mode: PlayerChromeVisibilityMode) => void;
    isNowPlayingControlDisabledRef: RefObject<boolean>;
    audioRef: RefObject<HTMLAudioElement | null>;
    /**
     * The deck whose clock the now-playing picture belongs to, or null when the picture is live.
     *
     * During an automix blend `audioRef` already names the INCOMING deck - the track arriving,
     * seconds before the listener hears it - while everything the panels should show still belongs
     * to the outgoing track. `currentSong`/`duration`/`coverUrl` are passed as the held picture by
     * the caller; this is the matching clock, so the remote's progress bar reads the outgoing deck
     * rather than snapping to zero the moment a blend arms. Mirrors what the media-session bridge
     * already does with the displayed track.
     */
    getDisplayAudioElement?: () => HTMLAudioElement | null;
    effectiveLoopMode: 'off' | 'all' | 'one';
    playMode: PlayMode;
    mediaSessionPlayRef: RefObject<() => Promise<void>>;
    mediaSessionPauseRef: RefObject<() => void>;
    mediaSessionPrevRef: RefObject<() => void>;
    mediaSessionNextRef: RefObject<() => Promise<void> | void>;
    taskbarHasTrackRef: RefObject<boolean>;
    taskbarPlayerStateRef: RefObject<PlayerState>;
    exportState: VideoExportState;
    lyricTimelineOffsetMs?: number;
    onRemoteExportCommand?: (command: RemoteControlCommand) => boolean;
    onRemoteCycleLoopMode?: () => void;
    /**
     * Handles a remote seek that lands during an automix blend, returning true when it did.
     *
     * The remote's bar, like the window's, shows the OUTGOING track mid-blend while `audioRef`
     * names the incoming deck, so a plain `currentTime =` would move a track nobody can see. This
     * routes such a seek through the same cancel-and-resume the window's bar uses. Returns false
     * (and the ordinary seek runs) when no blend is in flight.
     */
    onRemoteTransitionSeek?: (time: number) => boolean;
    /** Publishes the audible transition cue for either AutoMix or Crossfade mode. */
    publishTrackTransition: boolean;
    /** Filters out settings previews and cues emitted outside a live deck transition. */
    isTrackTransitionAudible: () => boolean;
    isLiked: boolean;
    /** Hearts the displayed song stands on (1-5), or null when it has no rating yet. */
    songRating: number | null;
    onLike?: () => void;
};

const emptyPlaybackSyncBridgeStatus = (): ElectronPlaybackSyncBridgeStatus => ({
    remoteControlOpen: false,
    lanRemoteEnabled: false,
});

export const useElectronPlaybackBridge = ({
    isElectronWindow,
    playerChromeVisibilityMode,
    onRemotePlayerChromeVisibilityModeCycle,
    onRemotePlayerChromeVisibilityModeSet,
    isNowPlayingControlDisabledRef,
    audioRef,
    getDisplayAudioElement,
    effectiveLoopMode,
    playMode,
    mediaSessionPlayRef,
    mediaSessionPauseRef,
    mediaSessionPrevRef,
    mediaSessionNextRef,
    taskbarHasTrackRef,
    taskbarPlayerStateRef,
    exportState,
    lyricTimelineOffsetMs,
    onRemoteExportCommand,
    onRemoteCycleLoopMode,
    onRemoteTransitionSeek,
    publishTrackTransition,
    isTrackTransitionAudible,
    isLiked,
    songRating,
    onLike,
}: UseElectronPlaybackBridgeOptions) => {
    // Read here rather than passed in: all store fields or a module-level motion signal.
    const setIsTitlebarRevealed = useAppChromeStore(state => state.setIsTitlebarRevealed);
    const isPlayerChromeHidden = useAppChromeStore(state => state.isPlayerChromeHidden);
    const showTransparentWindowBorder = useAppChromeStore(state => state.showTransparentWindowBorder);
    const setShowTransparentWindowBorder = useAppChromeStore(state => state.setShowTransparentWindowBorder);
    const mainWindowClickThroughEnabled = useAppChromeStore(state => state.isMainWindowClickThroughEnabled);
    const transparentPlayerBackground = usePlayerChromeSettingsStore(state => state.transparentPlayerBackground);
    const isDaylight = useThemeSettingsStore(state => state.isDaylight);
    const subtitleContentMode = useTypographySettingsStore(state => state.subtitleContentMode);
    const audioSrc = usePlaybackStore(state => state.audioSrc);
    // On the HiFi route the clock and source below are read off the HiFi media shim instead of a deck.
    const playbackRoute = usePlaybackStore(state => state.playbackRoute);
    const cachedCoverUrl = usePlaybackStore(state => state.cachedCoverUrl);
    const playQueue = usePlaybackStore(state => state.playQueue);
    // The HELD picture and its clock, so the remote and the taskbar switch song when a
    // blend settles rather than when it arms - the same thing useMediaSessionBridge publishes.
    // The raw transport reads IDLE for the length of a blend's lead, which drew a stopped player
    // on the remote over a track the listener could still hear, offering a play button.
    const currentSong = usePlaybackStore(selectDisplaySong);
    const lyrics = usePlaybackStore(selectDisplayLyrics);
    const coverUrl = usePlaybackStore(selectDisplayCoverUrl);
    const duration = usePlaybackStore(selectDisplayDuration);
    const playerState = usePlaybackStore(selectDisplayPlayerState);
    useLanRemoteCoverResponder();

    const [playbackSyncBridgeStatus, setPlaybackSyncBridgeStatus] = useState<ElectronPlaybackSyncBridgeStatus>(() => emptyPlaybackSyncBridgeStatus());
    const pausedByVoiceInputRef = useRef(false);
    const remoteTrackTransitionFeedRef = useRef<RemoteTrackTransitionFeed | null>(null);
    /**
     * The queue the remote was last sent, and in which language its tags were; null until the remote
     * opens, so the first publish carries it.
     */
    const remoteQueueSentRef = useRef<{ queue: SongResult[]; language: string } | null>(null);
    const publishTrackTransitionRef = useRef(publishTrackTransition);
    const isTrackTransitionAudibleRef = useRef(isTrackTransitionAudible);
    // 渲染期改 ref 会让被丢弃的那次渲染也留下痕迹；这两个只在事件与定时发布里读，放进 effect 即可。
    useEffect(() => {
        publishTrackTransitionRef.current = publishTrackTransition;
        isTrackTransitionAudibleRef.current = isTrackTransitionAudible;
    }, [publishTrackTransition, isTrackTransitionAudible]);
    const currentSongSource = currentSong ? getPlaybackSourceRef(currentSong) : null;
    const canLikeCurrentSong = Boolean(
        currentSong
        && currentSongSource?.kind === 'local',
    );

    // Published by the host: answering it needs the playlist list, which is fetched.
    const canAddCurrentSongToPlaylist = useAddToPlaylistStore(state => state.availability.canAdd);

    const remoteClockRevision = useRemoteSeekRevision(getObservedMedia(getDisplayAudioElement?.() ?? audioRef.current));

    // The cue is event-shaped in the main renderer. Keep only the current low-frequency snapshot
    // so the Remote's existing 500ms publisher can carry it without a React render loop.
    useEffect(() => {
        const feed = createRemoteTrackTransitionFeed(
            () => publishTrackTransitionRef.current && isTrackTransitionAudibleRef.current(),
        );
        remoteTrackTransitionFeedRef.current = feed;
        return () => {
            feed.dispose();
            remoteTrackTransitionFeedRef.current = null;
        };
    }, []);

    const buildPlaybackSyncBridgeModelFromCurrentState = () => {
        // The clock the picture belongs to: the outgoing deck during a blend, the active deck the
        // rest of the time. The metadata below is already the held picture (the caller passes
        // `currentSong`/`duration`/`coverUrl` as the displayed track), so reading the active deck's
        // position here would show the outgoing song's title against the incoming song's clock.
        const audioElement = getObservedMedia(getDisplayAudioElement?.() ?? audioRef.current);
        const currentTimeSec = audioElement?.currentTime ?? currentTime.get();

        return buildPlaybackSyncBridgeModel({
            activePlaybackContext: 'main',
            currentSong,
            playQueue,
            currentTimeSec,
            durationSec: duration,
            playerState,
            coverUrl,
            cachedCoverUrl,
            effectiveLoopMode,
            playMode,
            controlsDisabled: isNowPlayingControlDisabledRef.current,
            transparentModeEnabled: transparentPlayerBackground,
            mainWindowClickThroughEnabled,
            mainWindowBorderVisible: showTransparentWindowBorder,
            playerChromeHidden: isPlayerChromeHidden,
            exportState,
            isDaylight,
            isLiked,
            songRating,
            lyricOffsetMs: lyricTimelineOffsetMs ?? 0,
        });
    };

    const buildRemoteSnapshot = (options: { includeLyrics?: boolean; includeQueue?: boolean } = {}): RemoteControlSnapshot => {
        const snapshot = buildRemoteControlSnapshotFromPlaybackSyncBridge(
            buildPlaybackSyncBridgeModelFromCurrentState(),
            {
                includeLyrics: options.includeLyrics,
                lyrics,
                playerChromeVisibilityMode,
                subtitleContentMode,
                trackTransition: remoteTrackTransitionFeedRef.current?.read() ?? null,
            },
        );
        const heldSong = usePlaybackStore.getState().currentSong;
        return {
            ...snapshot,
            clockRevision: remoteClockRevision.current,
            ...(options.includeQueue
                ? {
                    queue: buildRemoteQueueItems(playQueue, {
                        unavailable: i18n.t('status.songUnavailableTag'),
                        video: i18n.t('status.songVideoTag'),
                    }),
                }
                : {}),
            queuePlayingKey: heldSong ? getPlaybackSongKey(heldSong) : null,
            canLike: canLikeCurrentSong,
            canAddToPlaylist: canAddCurrentSongToPlaylist,
        };
    };

    useEffect(() => {
        // Click-through keeps forwarding mouse-move into the renderer, so the titlebar would keep
        // revealing itself on a window the cursor cannot actually reach. Stop tracking while it is on.
        if (!isElectronWindow || mainWindowClickThroughEnabled) {
            setIsTitlebarRevealed(false);
            return;
        }

        const revealThreshold = 56;
        const handleMouseMove = (event: MouseEvent) => {
            const nextVisible = event.clientY <= revealThreshold;
            setIsTitlebarRevealed(prev => (prev === nextVisible ? prev : nextVisible));
        };
        const handleMouseLeave = () => setIsTitlebarRevealed(false);

        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseleave', handleMouseLeave);

        return () => {
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseleave', handleMouseLeave);
        };
    }, [isElectronWindow, mainWindowClickThroughEnabled, setIsTitlebarRevealed]);

    useEffect(() => {
        if (!window.electron?.onTaskbarControl) {
            return;
        }

        return window.electron.onTaskbarControl((action) => {
            runTransportButtonAction({
                mediaSessionPlayRef,
                mediaSessionPauseRef,
                mediaSessionPrevRef,
                mediaSessionNextRef,
                taskbarHasTrackRef,
                taskbarPlayerStateRef,
                isNowPlayingControlDisabledRef,
                audioRef,
            }, action);
        });
    }, [audioRef, isNowPlayingControlDisabledRef, mediaSessionNextRef, mediaSessionPauseRef, mediaSessionPlayRef, mediaSessionPrevRef, taskbarHasTrackRef, taskbarPlayerStateRef]);

    useEffect(() => {
        if (!window.electron?.updateTaskbarControls) {
            return;
        }

        const model = buildPlaybackSyncBridgeModelFromCurrentState();
        void window.electron.updateTaskbarControls({
            ...buildTaskbarControlsFromPlaybackSyncBridge(model),
            title: model.hasTrack ? model.title : null,
            artist: model.hasTrack ? model.artist : null,
            loopMode: model.loopMode,
            canCycleLoop: model.hasTrack,
        }).catch((error) => {
            console.warn('[Electron] Failed to update playback controls', error);
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentSong, effectiveLoopMode, playQueue, playbackRoute, playerState]);

    // System/IME voice input pauses playback and resumes it afterwards. Resume only
    // fires when this bridge caused the pause and the track is still paused, so a
    // manual user pause during dictation is never overridden.
    useEffect(() => {
        if (!isElectronWindow || !window.electron?.onVoiceInputStateChanged) {
            return;
        }

        return window.electron.onVoiceInputStateChanged((state) => {
            if (state?.active) {
                pausedByVoiceInputRef.current = false;
                if (
                    taskbarPlayerStateRef.current === PlayerState.PLAYING
                    && taskbarHasTrackRef.current
                    && !isNowPlayingControlDisabledRef.current
                ) {
                    pausedByVoiceInputRef.current = true;
                    mediaSessionPauseRef.current();
                }
                return;
            }

            if (!pausedByVoiceInputRef.current) {
                return;
            }

            pausedByVoiceInputRef.current = false;
            if (taskbarPlayerStateRef.current === PlayerState.PAUSED && !isNowPlayingControlDisabledRef.current) {
                void mediaSessionPlayRef.current();
            }
        });
    }, [isElectronWindow, isNowPlayingControlDisabledRef, mediaSessionPauseRef, mediaSessionPlayRef, taskbarHasTrackRef, taskbarPlayerStateRef]);

    useEffect(() => {
        if (!isElectronWindow) {
            setPlaybackSyncBridgeStatus(emptyPlaybackSyncBridgeStatus());
            return;
        }

        void window.electron?.getPlaybackSyncBridgeStatus?.().then(status => {
            setPlaybackSyncBridgeStatus(status);
        }).catch((error) => {
            console.warn('[Electron] Failed to read playback sync bridge status', error);
        });

        return window.electron?.onPlaybackSyncBridgeStatusChanged?.(status => {
            setPlaybackSyncBridgeStatus(status);
        });
    }, [isElectronWindow]);

    useEffect(() => {
        if (!playbackSyncBridgeStatus.remoteControlOpen && !playbackSyncBridgeStatus.lanRemoteEnabled) {
            remoteQueueSentRef.current = null;
            return;
        }

        if (!window.electron?.publishRemoteControlSnapshot) {
            return;
        }

        const publish = (options: { includeLyrics?: boolean } = {}) => {
            // The queue rides along only when it changed: a long queue is too much for every 500 ms.
            const sent = remoteQueueSentRef.current;
            const includeQueue = sent?.queue !== playQueue || sent.language !== i18n.language;
            if (includeQueue) {
                remoteQueueSentRef.current = { queue: playQueue, language: i18n.language };
            }
            void window.electron?.publishRemoteControlSnapshot(buildRemoteSnapshot({ ...options, includeQueue })).catch((error) => {
                if (includeQueue) {
                    remoteQueueSentRef.current = null;
                }
                console.warn('[Electron] Failed to publish remote control snapshot', error);
            });
        };

        publish({ includeLyrics: true });
        const intervalId = window.setInterval(() => publish(), 500);

        let lastReportedDpr = window.devicePixelRatio || 1;
        const handleResize = () => {
            publish();
            // Only report DPR when it actually changes (avoids unnecessary IPC round-trips).
            const currentDpr = window.devicePixelRatio || 1;
            if (currentDpr !== lastReportedDpr) {
                lastReportedDpr = currentDpr;
                window.electron?.reportDevicePixelRatio(currentDpr);
            }
        };
        window.addEventListener('resize', handleResize);
        // Report once on mount in case the window is never resized before exporting.
        window.electron?.reportDevicePixelRatio(lastReportedDpr);

        return () => {
            window.clearInterval(intervalId);
            window.removeEventListener('resize', handleResize);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cachedCoverUrl, coverUrl, currentSong, duration, effectiveLoopMode, exportState, isDaylight, isPlayerChromeHidden, playerChromeVisibilityMode, lyrics, lyricTimelineOffsetMs, mainWindowClickThroughEnabled, playbackRoute, playbackSyncBridgeStatus, playQueue, playerState, showTransparentWindowBorder, subtitleContentMode, transparentPlayerBackground, isLiked]);

    useEffect(() => {
        if (!window.electron?.onRemoteControlCommand) {
            return;
        }

        const runCommand = (command: RemoteControlCommand) => {
            // The queue's rows are handled by useRemoteQueueCommands.
            if (isRemoteQueueCommand(command)) {
                return;
            }
            if (onRemoteExportCommand?.(command)) {
                return;
            }

            if (command.type === 'set-main-window-border-visible') {
                setShowTransparentWindowBorder(command.visible);
                return;
            }

            if (command.type === 'cycle-player-chrome-visibility-mode') {
                onRemotePlayerChromeVisibilityModeCycle?.();
                return;
            }

            if (command.type === 'set-player-chrome-visibility-mode') {
                onRemotePlayerChromeVisibilityModeSet?.(command.mode);
                return;
            }

            if (command.type === 'add-to-playlist') {
                if (canAddCurrentSongToPlaylist && !isNowPlayingControlDisabledRef.current) openAddToPlaylist();
                return;
            }

            if (command.type === 'toggle-like') {
                if (canLikeCurrentSong && !isNowPlayingControlDisabledRef.current) onLike?.();
                return;
            }

            if (command.type === 'cycle-loop-mode') {
                if (!isNowPlayingControlDisabledRef.current) onRemoteCycleLoopMode?.();
                return;
            }

            if (isNowPlayingControlDisabledRef.current || !taskbarHasTrackRef.current) {
                return;
            }

            if (command.type === 'previous') {
                mediaSessionPrevRef.current();
                return;
            }

            if (command.type === 'next') {
                void mediaSessionNextRef.current();
                return;
            }

            if (command.type === 'pause') {
                mediaSessionPauseRef.current();
                return;
            }

            if (command.type === 'play') {
                void mediaSessionPlayRef.current();
                return;
            }

            if (command.type === 'seek') {
                const audioElement = audioRef.current;
                if (!Number.isFinite(command.time)) {
                    return;
                }

                const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : getObservedMedia(audioElement)?.duration;
                const upperBound = typeof safeDuration === 'number' && Number.isFinite(safeDuration) && safeDuration > 0
                    ? safeDuration
                    : command.time;
                const nextTime = Math.max(0, Math.min(command.time, upperBound));
                // During a blend the visible track is the outgoing one; route through the same
                // cancel-and-resume the window's bar uses instead of moving the hidden incoming deck.
                // mpv seeks on the HiFi route. Like the deck's seek below, it leaves a paused track paused.
                if (seekHifiRoute(nextTime)) {
                    // Handled: mpv has the song, the deck has no source.
                } else if (onRemoteTransitionSeek?.(nextTime)) {
                    // Handled: the re-play seeks the deck itself once it reloads.
                } else if (audioElement) {
                    audioElement.currentTime = nextTime;
                }
                currentTime.set(nextTime);
                void window.electron?.publishRemoteControlSnapshot(buildRemoteSnapshot());
                return;
            }

            if (taskbarPlayerStateRef.current === PlayerState.PLAYING) {
                mediaSessionPauseRef.current();
            } else {
                void mediaSessionPlayRef.current();
            }
        };

        return window.electron.onRemoteControlCommand(runCommand);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [audioRef, canLikeCurrentSong, canAddCurrentSongToPlaylist, currentTime, duration, isNowPlayingControlDisabledRef, mediaSessionNextRef, mediaSessionPauseRef, mediaSessionPlayRef, mediaSessionPrevRef, onRemoteCycleLoopMode, onRemoteExportCommand, onRemotePlayerChromeVisibilityModeCycle, onRemotePlayerChromeVisibilityModeSet, onRemoteTransitionSeek, setShowTransparentWindowBorder, taskbarHasTrackRef, taskbarPlayerStateRef, onLike]);

    // Kept as a hook shell so callers keep a stable return shape while the stage bridge is gone.
    return useStableActionSurface({});
};
