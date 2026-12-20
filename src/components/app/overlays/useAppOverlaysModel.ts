import { useCallback, useMemo } from 'react';
import { currentTime, lyricCurrentTime } from '../../../stores/motionSignals';
import { useAppViewStore } from '../../../stores/useAppViewStore';
import { useAppChromeStore } from '../../../stores/useAppChromeStore';
import { useThemeSettingsStore } from '../../../stores/useThemeSettingsStore';
import { usePlayerChromeSettingsStore } from '../../../stores/usePlayerChromeSettingsStore';
import { useTranslation } from 'react-i18next';
import {
    selectDisplayCoverUrl,
    selectDisplayDuration,
    selectDisplayLyrics,
    selectDisplayPlayerState,
    selectDisplaySong,
    usePlaybackStore,
} from '../../../stores/usePlaybackStore';
import { canOpenPlaylistPickerFor, openAddSongsToPlaylist } from '../../../stores/useAddToPlaylistStore';
import { setStatusMessage } from '../../../stores/useStatusMessageStore';
import { recordManualEvidence } from '../../../services/taste/affinityStore';
import { isLocalPlaybackSong } from '../../../utils/appPlaybackGuards';
import { resolveLikeAvailability } from '../../../utils/playerLikeAvailability';
import { canShuffleQueue } from '../../../utils/playbackNeighbors';
import { buildAppOverlaysModel, type AppOverlaysDeps, type AppOverlaysModel } from './buildAppOverlaysModel';
import { audioQualityInfoOf, type AudioQualityInfo } from '../../../utils/audioQuality';

// src/components/app/overlays/useAppOverlaysModel.ts

const MEMORY_MONITOR_SHORTCUT_LABEL = 'Alt+Shift+M';

/**
 * The overlay model with everything this file can reach on its own already filled in.
 *
 * Store reads, the two motion signals and the translated labels used to be 25 entries in
 * App.tsx's argument list plus 25 more in its dependency array - and adding one overlay field meant
 * editing App.tsx, the params type and the mapping below. Now a store-backed field is this file
 * alone.
 */
export const useAppOverlaysModel = (deps: AppOverlaysDeps): AppOverlaysModel => {
    const { t } = useTranslation();
    const currentView = useAppViewStore(state => state.view);
    const isPlayerChromeHidden = useAppChromeStore(state => state.isPlayerChromeHidden);
    const isDevDebugOverlayVisible = useAppChromeStore(state => state.isDevDebugOverlayVisible);
    const isMemoryMonitorVisible = useAppChromeStore(state => state.isMemoryMonitorVisible);
    const isDaylight = useThemeSettingsStore(state => state.isDaylight);
    const playerControlSlots = usePlayerChromeSettingsStore(state => state.playerControlSlots);
    const playerControlTitleSlots = usePlayerChromeSettingsStore(state => state.playerControlTitleSlots);
    const handleSetPlayerBottomBarOffset = usePlayerChromeSettingsStore(state => state.handleSetPlayerBottomBarOffset);
    const audioSrc = usePlaybackStore(state => state.audioSrc);
    const playQueue = usePlaybackStore(state => state.playQueue);
    const isFmMode = usePlaybackStore(state => state.isFmMode);
    const activePlaybackContext = usePlaybackStore(state => state.activePlaybackContext);
    // The held picture, not the live one: a blend keeps song, lyrics, duration and cover describing
    // the same track for its whole length. See the note on `coverUrl` above.
    const displaySong = usePlaybackStore(selectDisplaySong);
    const displayLyrics = usePlaybackStore(selectDisplayLyrics);
    const displayCoverUrl = usePlaybackStore(selectDisplayCoverUrl);
    const displayDuration = usePlaybackStore(selectDisplayDuration);
    const displayPlayerState = usePlaybackStore(selectDisplayPlayerState);
    const localSongs = deps.localSongs;
    const currentQuality = useMemo<AudioQualityInfo | null>(() => {
        if (!displaySong || !isLocalPlaybackSong(displaySong)) return null;
        const local = localSongs.find(song => song.id === displaySong.localRef.songId);
        return local ? audioQualityInfoOf(local) : null;
    }, [displaySong, localSongs]);

    // 点赞 / 点踩：喜爱度引擎（M3-13 S5）本来只有播放面板参数页那一个入口，
    // 现在胶囊槽位也能直接投一票。引擎按本地行的 songId 记账，所以没有本地行就禁用。
    const canVoteTaste = Boolean(displaySong && isLocalPlaybackSong(displaySong) && displaySong.localRef.songId);
    const handleTasteVote = useCallback((vote: 'like' | 'dislike') => {
        if (!displaySong || !isLocalPlaybackSong(displaySong)) {
            return;
        }
        const songId = displaySong.localRef.songId;
        void recordManualEvidence(songId, vote === 'like' ? 'manual-like' : 'manual-dislike').then((result) => {
            if (result.ok) {
                setStatusMessage({
                    type: 'success',
                    text: t(vote === 'like' ? 'options.tasteVotedLike' : 'options.tasteVotedDislike'),
                    nonce: Date.now(),
                    durationMs: 1400,
                });
                return;
            }
            const key = result.reason === 'quota'
                ? 'options.tasteQuotaExhausted'
                : result.reason === 'disabled'
                    ? 'options.tasteDisabled'
                    : 'options.tasteWriteFailed';
            setStatusMessage({ type: 'error', text: t(key), nonce: Date.now(), durationMs: 2400 });
        });
    }, [displaySong, t]);

    // 「歌曲信息」槽位：任何场景都能点。先落到播放页（导航层管历史），再打开面板的封面页。
    // App 那条「不在播放页就把面板收起来」的规则在视图切换后的同一轮渲染里看到的是 player，不会把面板关上。
    // 取成局部量：exhaustive-deps 只认得裸标识符，写成 deps.x 会被判成「缺 deps」。
    const navigateFromPlayerCapsule = deps.navigateFromPlayerCapsule;
    const openSongInfo = useCallback(() => {
        navigateFromPlayerCapsule();
        const store = useAppViewStore.getState();
        store.setPanelTab('cover');
        store.setIsPanelOpen(true);
    }, [navigateFromPlayerCapsule]);

    const playerControlSlotContext = useMemo(() => ({
        canShuffle: canShuffleQueue(playQueue.length),
        onLike: deps.handleLike,
        isLiked: deps.isDisplaySongLiked,
        songRating: deps.displaySongRating,
        likeDisabled: resolveLikeAvailability(displaySong, deps.isNowPlayingControlDisabled).disabled,
        onTasteVote: handleTasteVote,
        canVoteTaste,
        canAddToPlaylist: Boolean(displaySong && canOpenPlaylistPickerFor(displaySong)),
        openSongInfo,
        onAddToPlaylist: () => {
            if (displaySong) openAddSongsToPlaylist([displaySong]);
        },
        invokeCommandById: deps.invokeCommandById,
        canInvokeCommandById: deps.canInvokeCommandById,
    }), [
        // activePlaybackContext / isFmMode 之前挂在这里，是它们还参与 this memo 的时候留下的；
        // 在线层删掉以后这段只读 deps.* 与 displaySong、playQueue.length。
        deps.canInvokeCommandById,
        deps.handleLike,
        deps.invokeCommandById,
        deps.isDisplaySongLiked,
        deps.displaySongRating,
        deps.isNowPlayingControlDisabled,
        displaySong,
        handleTasteVote,
        openSongInfo,
        canVoteTaste,
        playQueue.length,
    ]);

    return useMemo(() => buildAppOverlaysModel({
        ...deps,
        currentView,
        isDaylight,
        isDevDebugOverlayVisible,
        isMemoryMonitorVisible,
        memoryMonitorShortcutLabel: MEMORY_MONITOR_SHORTCUT_LABEL,
        currentTime,
        lyricCurrentTime,
        currentSong: displaySong,
        currentQuality,
        playerState: displayPlayerState,
        duration: displayDuration,
        audioSrc,
        lyrics: displayLyrics,
        activePlaybackContext,
        isPlayerChromeHidden,
        playQueue,
        isFmMode,
        coverUrl: displayCoverUrl,
        noTrackText: t('ui.noTrack'),
        prevTrackLabel: t('ui.previousTrack'),
        nextTrackLabel: t('ui.nextTrack'),
        playerControlSlots,
        playerControlTitleSlots,
        playerControlSlotContext,
        onCommitPlayerBottomBarOffset: handleSetPlayerBottomBarOffset,
        // Spread rather than `deps`: the caller passes an object literal, so depending on the object
        // itself would rebuild this on every render and defeat the memo entirely. The key set is
        // fixed by the call site, so the array keeps a constant length.
    }), [
        // eslint-disable-next-line react-hooks/exhaustive-deps -- 依赖键集合由调用点固定，展开比逐项列出更不容易漏
        ...Object.values(deps),
        currentView,
        isDaylight,
        isDevDebugOverlayVisible,
        isMemoryMonitorVisible,
        displaySong,
        currentQuality,
        displayPlayerState,
        displayDuration,
        audioSrc,
        displayLyrics,
        activePlaybackContext,
        isPlayerChromeHidden,
        playQueue,
        isFmMode,
        displayCoverUrl,
        playerControlSlots,
        playerControlTitleSlots,
        playerControlSlotContext,
        handleSetPlayerBottomBarOffset,
        t,
    ]);
};
