import type React from 'react';
import type { SongRating } from '../../../services/ratingNames';
import type { MotionValue } from 'framer-motion';
import type FloatingPlayerControls from '../../FloatingPlayerControls';
import type DevDebugOverlay from '../../DevDebugOverlay';
import type MemoryMonitorWindow from '../../debug/MemoryMonitorWindow';
import type { PlayMode } from '../../../player/sequencing';
import type { PlayerState } from '../../../types';
import type { LocalSong, SongResult, LyricData } from '../../../types';
import type { AudioQualityInfo } from '../../../utils/audioQuality';
import { resolvePlaybackNeighbors } from '../../../utils/playbackNeighbors';
import { joinPlaybackSongTitle } from '../../../utils/playbackSongMeta';
import { getPlaybackSongKey } from '../../../utils/appPlaybackGuards';
import { getSongAlbumLabel, getSongArtistLabel } from '../../../services/songFacts';
import { setIsDevDebugOverlayVisible, setIsMemoryMonitorVisible } from '../../../stores/useAppChromeStore';
import type { SlotContextFromApp } from '../../FloatingPlayerControls';
import type { PlayerControlSlots, PlayerControlTitleSlots } from '../../../types/playerControlSlots';

// src/components/app/overlays/buildAppOverlaysModel.ts

type FloatingControlsProps = React.ComponentProps<typeof FloatingPlayerControls>;
type DebugOverlayProps = React.ComponentProps<typeof DevDebugOverlay>;
type MemoryMonitorProps = React.ComponentProps<typeof MemoryMonitorWindow>;

export type AppOverlaysModel = {
    debugOverlay?: DebugOverlayProps | null;
    memoryMonitor?: MemoryMonitorProps | null;
    floatingControls?: FloatingControlsProps | null;
};

// What the model needs that this file can read for itself: store state, the per-frame motion
// signals, and its own translated labels. Keeping these out of the caller's argument list is the
// whole point of useAppOverlaysModel below - App.tsx had to name all 25 of them.
type AppOverlaysAmbient = {

    currentView: FloatingControlsProps['currentView'];
    isDaylight: boolean;
    isDevDebugOverlayVisible: boolean;
    isMemoryMonitorVisible: boolean;
    memoryMonitorShortcutLabel: string;
    currentTime: MotionValue<number>;
    lyricCurrentTime: MotionValue<number>;
    currentSong: SongResult | null;
    currentQuality: AudioQualityInfo | null;
    playerState: PlayerState;
    duration: number;
    audioSrc: string | null;
    lyrics: LyricData | null;
    activePlaybackContext: 'main' | 'stage';
    isPlayerChromeHidden: boolean;
    noTrackText: string;
    playQueue: SongResult[];
    isFmMode: boolean;
    prevTrackLabel: string;
    nextTrackLabel: string;
    /**
     * now playing 卡片（playing-toast 样式）的封面。
     *
     * 混音期间必须和上面的 `currentSong` 描述同一首歌，所以调用方传的是冻结画面里的那张，不是实时的。
     * 也不要在这儿补 `cachedCoverUrl` 兜底：混音中冻结封面为 null 是「这首歌本来就没有封面」的合法
     * 取值，退回实时缓存等于把下一首的封面贴到上一首的标题下面。
     */
    coverUrl: string | null;
    playerControlSlots: PlayerControlSlots;
    playerControlTitleSlots: PlayerControlTitleSlots;
    playerControlSlotContext: SlotContextFromApp;
    onCommitPlayerBottomBarOffset: (offsetPx: number) => void;
};

// What only the caller can supply: controller callbacks and values App.tsx computes.
export type AppOverlaysDeps = {
    theme: any;
    devDebugSnapshot: any;
    effectiveLoopMode: 'off' | 'all' | 'one';
    playMode: PlayMode;
    canToggleCurrentPlayback: boolean;
    isNowPlayingControlDisabled: boolean;
    togglePlay: FloatingControlsProps['onTogglePlay'];
    toggleLoop: FloatingControlsProps['onToggleLoop'];
    navigateFromPlayerCapsule: () => void;
    shouldHidePlayerProgressBar: boolean;
    onSeekMainAudio: (time: number) => void;
    handlePrevTrack: () => void;
    handleNextTrack: () => void;
    handleLike: () => void;
    isDisplaySongLiked: boolean;
    /** 显示中那首歌的评级（null = 未评级）：槽位上那颗心画的就是它。 */
    displaySongRating: SongRating | null;
    invokeCommandById: (commandId: string) => void;
    canInvokeCommandById: (commandId: string) => boolean;
    localSongs: LocalSong[];
    /** 自动切歌预览（下一首）；isNextUp 时整卡展示它 */
    stageNextUp: { title: string; artist: string | null; coverUrl: string | null; album?: string | null } | null;
    /** 预览态：接下来播放标签 + 挂起 auto 隐藏计时。这里只算混音；普通曲末的倒计时由 AppOverlays 从 trackEndCountdownStore 补上 */
    stageIsNextUp: boolean;
    /** 胶囊音量条读的那份音量（0..1）与静音开关，和面板里那条滑杆同源。 */
    volume: number;
    isMuted: boolean;
    /** 拖动中只预听：App 里那条 rAF 节流的路，不逐帧写设置。 */
    previewVolume: (volume: number) => void;
    /** 松手 / 键盘调整：写回设置。 */
    setVolume: (volume: number) => void;
    toggleMute: () => void;
};

type BuildAppOverlaysModelParams = AppOverlaysAmbient & AppOverlaysDeps;

// Builds the full overlay model, including detail overlays and floating playback controls.
export const buildAppOverlaysModel = ({
    currentView,
    theme,
    isDaylight,
    isDevDebugOverlayVisible,
    isMemoryMonitorVisible,
    memoryMonitorShortcutLabel,
    devDebugSnapshot,
    currentTime,
    lyricCurrentTime,
    currentSong,
    currentQuality,
    playerState,
    duration,
    volume,
    isMuted,
    previewVolume,
    setVolume,
    toggleMute,
    effectiveLoopMode,
    playMode,
    audioSrc,
    canToggleCurrentPlayback,
    isNowPlayingControlDisabled,
    lyrics,
    togglePlay,
    toggleLoop,
    navigateFromPlayerCapsule,
    isPlayerChromeHidden,
    shouldHidePlayerProgressBar,
    onSeekMainAudio,
    noTrackText,
    playQueue,
    handlePrevTrack,
    handleNextTrack,
    prevTrackLabel,
    nextTrackLabel,
    coverUrl,
    stageNextUp,
    stageIsNextUp,
    playerControlSlots,
    playerControlTitleSlots,
    playerControlSlotContext,
    onCommitPlayerBottomBarOffset,
}: BuildAppOverlaysModelParams): AppOverlaysModel => {
    return {
        // Not gated on the view, and that was a real hole: the app cold-starts on the home page,
        // so after a restart the chord opened nothing until something had been played - which
        // reads exactly like the switch in Settings having lost its setting. This overlay is the
        // only console the packaged build has, and the pages it could not be opened from are the
        // ones where a problem stops you ever reaching the player.
        debugOverlay: isDevDebugOverlayVisible && devDebugSnapshot
            ? {
                snapshot: devDebugSnapshot,
                currentTime,
                lyricCurrentTime,
                isDaylight,
                onClose: () => setIsDevDebugOverlayVisible(false),
            }
            : null,
        // Independent of the log window on purpose: they answer different questions and are read side
        // by side. Closing either one stops neither the console buffer nor the sampling behind it.
        memoryMonitor: isMemoryMonitorVisible
            ? {
                isDaylight,
                shortcutLabel: memoryMonitorShortcutLabel,
                onClose: () => setIsMemoryMonitorVisible(false),
            }
            : null,
        floatingControls: currentSong
            ? {
                currentSong,
                currentQuality,
                playerState,
                currentTime,
                lyricCurrentTime,
                duration,
                loopMode: effectiveLoopMode,
                playMode,
                currentView,
                audioSrc,
                canTogglePlay: canToggleCurrentPlayback,
                controlsDisabled: isNowPlayingControlDisabled,
                lyrics,
                onSeek: (time) => {
                    if (isNowPlayingControlDisabled) {
                        return;
                    }

                    onSeekMainAudio(time);
                },
                onTogglePlay: togglePlay,
                onToggleLoop: toggleLoop,
                onNavigateToPlayer: navigateFromPlayerCapsule,
                noTrackText,
                primaryColor: 'var(--text-primary)',
                secondaryColor: 'var(--text-secondary)',
                theme,
                isDaylight,
                // 胶囊的封面和卡片吃同一份：混音中冻结成 null 是「这首歌本来就没有封面」，
                // 不要在这儿补 cachedCoverUrl 兜底（胶囊会自己画音符）。
                coverUrl,
                // 胶囊上的音量条：和面板里那条滑杆共用同一份音量与同一组回调。
                volume,
                isMuted,
                onVolumePreview: previewVolume,
                onVolumeChange: setVolume,
                onToggleMute: toggleMute,
                isHidden: currentView === 'player' && isPlayerChromeHidden,
                hideControlBar: shouldHidePlayerProgressBar,
                slots: playerControlSlots,
                titleSlots: playerControlTitleSlots,
                slotContext: playerControlSlotContext,
                onCommitBottomBarOffset: onCommitPlayerBottomBarOffset,
                // 紧凑档要画的那一行字：胶囊自己画歌名/歌手/封面，不再借那张卡片。
                // currentSong 在上面的守卫里已经收窄成非空，这里不再判。
                songLine: {
                    title: currentSong.name || '',
                    artist: getSongArtistLabel(currentSong) || null,
                    album: getSongAlbumLabel(currentSong) || null,
                },
                // 下一首预告：曲末倒计时或 automix 交接时，胶囊把标题换成下一首并挂「接下来播放」。
                nextUp: stageNextUp,
                isNextUp: stageIsNextUp,
                trackNavigation: ((): FloatingControlsProps['trackNavigation'] => {
                    const neighbors = resolvePlaybackNeighbors({
                        playQueue,
                        currentSong,
                        loopMode: effectiveLoopMode,
                        withMetadata: true,
                    });
                    const formatNeighborTitle = (neighbor: typeof neighbors.prev) => (
                        neighbor.title ? joinPlaybackSongTitle(neighbor.title, neighbor.artist) || null : null
                    );

                    return {
                        currentTrackKey: getPlaybackSongKey(currentSong),
                        onPrev: handlePrevTrack,
                        onNext: handleNextTrack,
                        canPrev: neighbors.prev.canGo && !isNowPlayingControlDisabled,
                        canNext: neighbors.next.canGo && !isNowPlayingControlDisabled,
                        prevTitle: formatNeighborTitle(neighbors.prev),
                        nextTitle: formatNeighborTitle(neighbors.next),
                        prevSubtitle: neighbors.prev.comment,
                        nextSubtitle: neighbors.next.comment,
                        atQueueStart: neighbors.atStart,
                        atQueueEnd: neighbors.atEnd,
                        prevLabel: prevTrackLabel,
                        nextLabel: nextTrackLabel,
                    };
                })(),
            }
            : null,
    };
};
