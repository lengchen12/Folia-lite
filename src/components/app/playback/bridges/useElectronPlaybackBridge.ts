import { useRemoteSeekRevision } from '../../../remote/useRemoteSeekRevision';
import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import type { RefObject } from 'react';
import type {
    PlayerChromeVisibilityMode,
    RemoteControlCommand,
    RemoteControlSnapshot,
    RemoteControlStemMixerState,
    RemoteControlVisualizerState,
} from '../../../../types/remoteControl';
import type { PlayMode } from '../../../../player/sequencing';
import type { VideoExportState } from '../../../../types/videoExport';
import { buildPlaybackSyncBridgeModel, buildRemoteControlSnapshotFromPlaybackSyncBridge, buildRemoteVocalState, buildTaskbarControlsFromPlaybackSyncBridge } from '../../../../utils/playbackSyncBridge';
import { getPlaybackSongKey, getPlaybackSourceRef } from '../../../../utils/appPlaybackGuards';
import { createRemoteTrackTransitionFeed, type RemoteTrackTransitionFeed } from './remoteTrackTransitionFeed';
import { buildRemoteQueueItems, isRemoteQueueCommand } from './remoteQueueFeed';
import { runTransportButtonAction } from './useTransportCommandRefs';
import i18n from '../../../../i18n/config';
import { useStableActionSurface } from '../../../../hooks/useStableCallbacks';
import { useLanRemoteCoverResponder } from '../../../../hooks/useLanRemoteCoverResponder';
import { useLanRemoteQueryResponder } from '../../../../hooks/useLanRemoteQueryResponder';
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
import type { LocalPlaylist, LocalSong, SongResult } from '../../../../types';
import type { Theme } from '../../../../types';
import type { LocalLibraryDisplayCatalog } from '../../../../services/playbackAdapters';
import { buildLocalQueue } from '../../../../services/playbackAdapters';
import { addSongIdsToLocalPlaylist, buildCanonicalLocalSongIdIndex } from '../../../../services/localPlaylistService';
import { appendToPlayQueue, playSongNow } from '../../../../player/playerCommands';
import { useStemMixerStore } from '../../../../stores/useStemMixerStore';
import { STEM_MIXER_PRESETS } from '../../../../stores/useStemMixerStore';
import { useAudioSettingsStore } from '../../../../stores/useAudioSettingsStore';
import {
    AUDIO_EQUALIZER_CUSTOM_SLOT_IDS,
    getAudioEqualizerCustomSlotIndex,
    isAudioEqualizerCustomSlotId,
    type AudioEqualizerModeId,
} from '../../../../utils/audioEqualizer';
import { AUDIO_SOUND_PRESET_IDS } from '../../../../utils/audioPresets';
import { useHifiSettingsStore } from '../../../../stores/useHifiSettingsStore';
import { useAutomixSettingsStore } from '../../../../stores/useAutomixSettingsStore';
import { useVisualizerSettingsStore } from '../../../../stores/useVisualizerSettingsStore';
import { stemMixerVocalBlock } from '../../../../services/stemMixer/stemMixerAvailability';
import { setStemMixerEnabledWithRoute, setStemMixerVocalMode } from '../../../hifi/toggleStemMixerWithRoute';
import { BUILTIN_VISUALIZER_BACKGROUND_MODES, BUILTIN_VISUALIZER_MODES } from '../../../../types/visualizerModes';
import { getVisualizerModeLabel } from '../../../../components/visualizer/registry';
import { getVisualizerBackgroundModeLabel } from '../../../../components/visualizer/backgrounds/registry';
import {
    buildLanRemotePlaylistSummaries,
    isWritableLanRemotePlaylist,
    resolveLanRemotePlaylistSongs,
} from '../../../../utils/lanRemoteLibrary';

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
    localSongs?: readonly LocalSong[];
    localPlaylists?: readonly LocalPlaylist[];
    localLibraryCatalog?: LocalLibraryDisplayCatalog;
    onLocalPlaylistsChanged?: () => void | Promise<void>;
    theme?: Theme;
};

const EMPTY_LOCAL_SONGS: readonly LocalSong[] = [];
const EMPTY_LOCAL_PLAYLISTS: readonly LocalPlaylist[] = [];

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
    localSongs = EMPTY_LOCAL_SONGS,
    localPlaylists = EMPTY_LOCAL_PLAYLISTS,
    localLibraryCatalog,
    onLocalPlaylistsChanged,
    theme,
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
    const remoteLibraryRef = useRef({
        songs: localSongs,
        playlists: localPlaylists,
        catalog: localLibraryCatalog,
        onPlaylistsChanged: onLocalPlaylistsChanged,
    });
    remoteLibraryRef.current = {
        songs: localSongs,
        playlists: localPlaylists,
        catalog: localLibraryCatalog,
        onPlaylistsChanged: onLocalPlaylistsChanged,
    };
    useLanRemoteCoverResponder({ songs: localSongs, catalog: localLibraryCatalog });
    useLanRemoteQueryResponder({ songs: localSongs, playlists: localPlaylists, catalog: localLibraryCatalog });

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
        const visualizerSettings = useVisualizerSettingsStore.getState();
        const visualizer: RemoteControlVisualizerState = {
            mode: visualizerSettings.visualizerMode,
            backgroundMode: visualizerSettings.visualizerBackgroundMode,
            modes: BUILTIN_VISUALIZER_MODES.map(mode => ({
                id: mode,
                label: getVisualizerModeLabel(mode, key => i18n.t(key)),
            })),
            backgrounds: BUILTIN_VISUALIZER_BACKGROUND_MODES.map(mode => ({
                id: mode,
                label: getVisualizerBackgroundModeLabel(mode, key => i18n.t(key)),
            })),
        };
        const stemMixer = useStemMixerStore.getState();
        const stemEnabled = stemMixer.stemMixerEnabled;
        const vocalMode = stemEnabled ? stemMixer.stemMixerVocalMode : 'original';
        const externalRoute = usePlaybackStore.getState().playbackRoute === 'external';
        // HiFi 路线不是禁用原因：手机点「伴奏」会自动切 Web，快照只报真实阻塞与当前路线。
        const vocalBlock = stemMixerVocalBlock({ external: externalRoute });
        const vocal = buildRemoteVocalState({
            active: stemEnabled && vocalBlock === null,
            block: vocalBlock,
            gains: stemMixer.stemMixerGains,
            phase: stemMixer.stemMixerStatus.phase,
            route: playbackRoute === 'hifi' ? 'hifi' : 'web',
            mode: vocalMode,
        });
        const audioSettings = useAudioSettingsStore.getState();
        const equalizerGains = [...audioSettings.audioEqualizerSettings.gains];
        const equalizerAvailable = playbackRoute === 'web';
        const equalizer = {
            // 手机调音页不设独立开关：Web 输出下原始/伴奏/清唱都可直接调均衡器，HiFi 输出下禁用。
            enabled: equalizerAvailable,
            available: equalizerAvailable,
            gains: equalizerGains,
            preset: audioSettings.audioEqualizerSettings.preset,
            presets: [...AUDIO_SOUND_PRESET_IDS, ...AUDIO_EQUALIZER_CUSTOM_SLOT_IDS],
        };
        const stemPreset = (Object.keys(STEM_MIXER_PRESETS) as Array<keyof typeof STEM_MIXER_PRESETS>).find(preset => (
            STEM_MIXER_PRESETS[preset].every((gain, index) => gain === stemMixer.stemMixerGains[index])
        )) ?? 'custom';
        const stemMixerState: RemoteControlStemMixerState = {
            enabled: stemEnabled && playbackRoute === 'web' && vocalBlock === null,
            available: vocalBlock === null,
            gains: [...stemMixer.stemMixerGains],
            preset: stemPreset,
            presets: ['reset', 'karaoke', 'vocals'],
            blockedReason: vocalBlock,
            phase: stemMixer.stemMixerStatus.phase,
            route: playbackRoute === 'hifi' ? 'hifi' : 'web',
        };
        const remoteTheme = {
            isDaylight,
            backgroundColor: theme?.backgroundColor ?? (isDaylight ? '#f5f5f4' : '#09090b'),
            primaryColor: theme?.primaryColor ?? (isDaylight ? '#1c1917' : '#f4f4f5'),
            accentColor: theme?.accentColor ?? (isDaylight ? '#ea580c' : '#f4f4f5'),
            secondaryColor: theme?.secondaryColor ?? (isDaylight ? '#44403c' : '#71717a'),
        };
        const { playlists } = remoteLibraryRef.current;
        const snapshot = buildRemoteControlSnapshotFromPlaybackSyncBridge(
            buildPlaybackSyncBridgeModelFromCurrentState(),
            {
                includeLyrics: options.includeLyrics,
                lyrics,
                playerChromeVisibilityMode,
                subtitleContentMode,
                trackTransition: remoteTrackTransitionFeedRef.current?.read() ?? null,
                playlists: buildLanRemotePlaylistSummaries(playlists),
                visualizer,
                vocal,
                theme: remoteTheme,
                equalizer,
                stemMixer: stemMixerState,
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
    }, [cachedCoverUrl, coverUrl, currentSong, duration, effectiveLoopMode, exportState, isDaylight, isPlayerChromeHidden, playerChromeVisibilityMode, lyrics, lyricTimelineOffsetMs, mainWindowClickThroughEnabled, playbackRoute, playbackSyncBridgeStatus, playQueue, playerState, showTransparentWindowBorder, subtitleContentMode, transparentPlayerBackground, isLiked, theme]);

    useEffect(() => {
        if (!window.electron?.onRemoteControlCommand) {
            return;
        }

        const runCommand = (command: RemoteControlCommand) => {
            // The queue's rows are handled by useRemoteQueueCommands.
            if (isRemoteQueueCommand(command)) {
                return;
            }

            if (command.type === 'song-play') {
                const { songs, catalog } = remoteLibraryRef.current;
                const song = songs.find(item => item.id === command.songId);
                if (!song) return;
                const queue = buildLocalQueue([song], undefined, catalog);
                if (queue.length === 0) return;
                const mode = command.mode ?? 'queue';
                const accepted = mode === 'now'
                    ? playSongNow(queue[0], queue)
                    : appendToPlayQueue(queue, mode === 'next' ? { next: true } : undefined);
                if (!accepted) {
                    console.warn('[LanRemote] song-play was rejected by the player', { songId: command.songId, mode });
                }
                return;
            }

            if (command.type === 'playlist-play') {
                const { songs, playlists, catalog } = remoteLibraryRef.current;
                const playlist = playlists.find(item => item.id === command.playlistId && !item.hidden);
                if (!playlist) return;
                const playlistSongs = resolveLanRemotePlaylistSongs(playlist, songs);
                const queue = buildLocalQueue(playlistSongs, undefined, catalog);
                if (queue.length === 0) return;
                const accepted = command.mode === 'now'
                    ? playSongNow(queue[0], queue)
                    : appendToPlayQueue(queue);
                if (!accepted) {
                    console.warn('[LanRemote] playlist-play was rejected by the player', { playlistId: command.playlistId, mode: command.mode });
                }
                return;
            }

            if (command.type === 'playlist-add-songs') {
                const { songs, playlists, onPlaylistsChanged } = remoteLibraryRef.current;
                const playlist = playlists.find(item => item.id === command.playlistId && !item.hidden);
                if (!playlist || !isWritableLanRemotePlaylist(playlist)) return;
                const canonicalIds = buildCanonicalLocalSongIdIndex([...songs]);
                const songById = new Map(songs.map(item => [item.id, item]));
                const ids = command.songIds
                    .map(id => songById.get(id))
                    .filter((song): song is LocalSong => Boolean(song))
                    .map(song => canonicalIds.get(song.id) ?? song.id);
                if (ids.length === 0) return;
                void addSongIdsToLocalPlaylist(command.playlistId, ids).then(() => (
                    onPlaylistsChanged?.()
                )).catch((error: unknown) => {
                    console.warn('[LanRemote] Failed to add songs to playlist', error);
                });
                return;
            }

            if (command.type === 'visualizer-set') {
                if ((BUILTIN_VISUALIZER_MODES as readonly string[]).includes(command.mode)) {
                    useVisualizerSettingsStore.getState().handleSetVisualizerMode(
                        command.mode,
                        { notify: false },
                    );
                }
                return;
            }

            if (command.type === 'visualizer-background-set') {
                if ((BUILTIN_VISUALIZER_BACKGROUND_MODES as readonly string[]).includes(command.mode)) {
                    useVisualizerSettingsStore.getState().handleSetVisualizerBackgroundMode(
                        command.mode,
                    );
                }
                return;
            }

            if (command.type === 'vocal-set') {
                const result = setStemMixerVocalMode(command.on ? 'original' : 'accompaniment', {
                    external: usePlaybackStore.getState().playbackRoute === 'external',
                });
                if (result === 'swap-failed') {
                    console.warn('[lan-remote] vocal switch failed to move the song between engines');
                }
                return;
            }

            if (command.type === 'vocal-mode-set') {
                if (command.mode !== 'original' && command.mode !== 'accompaniment' && command.mode !== 'vocals') return;
                const result = setStemMixerVocalMode(command.mode, {
                    external: usePlaybackStore.getState().playbackRoute === 'external',
                });
                if (result === 'swap-failed') {
                    console.warn('[lan-remote] vocal mode failed to move the song between engines');
                }
                return;
            }

            if (command.type === 'equalizer-set') {
                const store = useAudioSettingsStore.getState();
                if (typeof command.preset === 'string' && (
                    (AUDIO_SOUND_PRESET_IDS as readonly string[]).includes(command.preset)
                    || (AUDIO_EQUALIZER_CUSTOM_SLOT_IDS as readonly string[]).includes(command.preset)
                )) {
                    store.handleApplyAudioSoundPreset(command.preset as AudioEqualizerModeId);
                }
                if (Array.isArray(command.gains) && command.gains.length === 10 && command.gains.every(gain => typeof gain === 'number' && Number.isFinite(gain))) {
                    const current = useAudioSettingsStore.getState();
                    const settings = current.audioEqualizerSettings;
                    const slotId = isAudioEqualizerCustomSlotId(settings.preset)
                        ? settings.preset
                        : isAudioEqualizerCustomSlotId(command.preset)
                            ? command.preset
                            : 'custom1';
                    const slotIndex = getAudioEqualizerCustomSlotIndex(slotId);
                    const gains = command.gains.map(gain => Math.max(-12, Math.min(12, gain)));
                    const customSlots = settings.customSlots.map((slot, index) => (
                        index === slotIndex ? { ...slot, gains: [...gains] } : slot
                    ));
                    current.handleSetAudioEqualizerSettings({
                        ...settings,
                        preset: slotId,
                        gains,
                        customSlots,
                    });
                }
                if (typeof command.enabled === 'boolean') {
                    store.handleSetAudioEqualizerEnabled(command.enabled);
                } else if (command.preset !== undefined || command.gains !== undefined) {
                    if (usePlaybackStore.getState().playbackRoute === 'web') {
                        store.handleSetAudioEqualizerEnabled(true);
                    }
                }
                return;
            }

            if (command.type === 'stem-mixer-set') {
                const store = useStemMixerStore.getState();
                if (typeof command.preset === 'string' && command.preset in STEM_MIXER_PRESETS) {
                    store.handleApplyStemMixerPreset(command.preset as keyof typeof STEM_MIXER_PRESETS);
                }
                if (Array.isArray(command.gains) && command.gains.length === 4 && command.gains.every(gain => typeof gain === 'number' && Number.isFinite(gain))) {
                    const stems = ['drums', 'bass', 'other', 'vocals'] as const;
                    command.gains.forEach((gain, index) => store.handleSetStemMixerGain(stems[index], gain));
                    store.handleCommitStemMixerGains();
                }
                if (typeof command.enabled === 'boolean') {
                    const external = usePlaybackStore.getState().playbackRoute === 'external';
                    const result = command.enabled && external
                        ? 'blocked' as const
                        : setStemMixerEnabledWithRoute(command.enabled);
                    if (result === 'swap-failed') {
                        console.warn('[lan-remote] stem mixer switch failed to move the song between engines');
                    }
                }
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
