
/** 「上一首」是否沿用「过 3 秒回本曲开头」的老手感（默认关，见设置项 prev_restarts_track）。 */
const readPrevRestartsTrack = (): boolean => usePlayerChromeSettingsStore.getState().prevRestartsTrack;

/** How many songs in a row may fail to open before the player stops instead of skipping on. */
const MAX_FAILED_SKIPS = 3;
// src/player/usePlayerCore.ts
//
// The player, in one place: what plays, what plays next, and what the screen knows about the song
// that is playing (its lyrics, its cover, its theme).
//
// This replaces the two controllers that used to run playback - `usePlaybackQueueController` and
// `useLibraryPlaybackController` - which were written when a song could come from nine online
// services, a NAS, or an external player, and so spent most of their length routing between them.
// With those gone, one source is left and the routing is gone with it.

import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import type { LyricData, LocalSong, SongResult } from '../types';
import { PlayerState } from '../types';
import { getLocalSong, saveLocalSong } from '../services/db';
import { ensureLocalSongCoverAsset, LOCAL_MUSIC_UPDATED_EVENT } from '../services/localMusicService';
import { bindLyricsRefreshOnLibraryUpdate } from './lyricsRefreshOnLibraryUpdate';
import { getPreferredLocalSongCoverUrl } from '../services/localCoverAssetUrl';
import { buildLocalQueue } from '../services/playbackAdapters';
import { rememberedQueue } from '../components/app/playback/persistPlaybackCache';
import { applyQueueAddBehavior } from '../utils/queueAddBehavior';
import { resolveLocalSongLyrics } from '../utils/lyrics/localSongLyrics';
import { clearLyricsStatus, publishLyricsStatus } from '../stores/useLyricsStatusStore';
import { applyUploadedLocalLyrics } from '../utils/lyrics/localLyricsUpload';
import { shouldRestartTrackOnPrev } from '../utils/prevTrackRestart';
import { setLocalSongPureMusicMark } from '../services/localSongMatchSelectionService';
import { usePlaybackStore } from '../stores/usePlaybackStore';
import { setStatusMessage } from '../stores/useStatusMessageStore';
import { useSettingsModalStore } from '../stores/useSettingsModalStore';
import { setPlayerCommands } from './playerCommands';
import { useAudioSettingsStore } from '../stores/useAudioSettingsStore';
import { getPlaybackSongKey, isLocalPlaybackSong } from '../utils/appPlaybackGuards';
import { useHifiSettingsStore } from '../stores/useHifiSettingsStore';
import { allowOneShotHifiAttempt, beginHifiTrack, consumeOneShotHifiAttempt, hifiEngineReadyForAttempt, hifiRouteDecisionFor, hifiRouteFor, hifiTransport, releaseUnclaimedHifiTrack, whenHifiRuntimeKnown } from '../services/hifi/hifiPlayback';
import { isHifiRoute } from '../services/hifi/hifiRouteGuard';
import { hifiPlaybackClock, useHifiTrackStore } from '../services/hifi/hifiTrackStore';
import { seekHifiRoute } from '../components/hifi/hifiRouteTransport';
import { loadLocalSongHifiSource } from '../components/app/playback/source/songAudioSource';
import { useTranslation } from 'react-i18next';
import type { PlaybackNavigationOptions } from '../types/appPlayback';
import { useQueue } from './useQueue';
import { loopOfPlayMode, nextPlayMode, type PlayMode } from './sequencing';
import { useLocalAudio } from './useLocalAudio';
import { useLocalLibrary } from './useLocalLibrary';
import { useLocalAlbumCoverSync } from '../hooks/useLocalAlbumCoverSync';
import { getLocalLibraryCatalogSnapshot } from '../services/localLibraryEntityRepository';
import { withLocalAlbumCovers } from '../library/core/collection/cover/localAlbumCovers.service';
import { localCollectionCovers } from '../library/core/collection/cover/localCollectionCovers.service';
import { cancelPrefetchedSongSource, prefetchSongSource, prefetchedSongSourceId } from './songSourcePrefetch';
import type { LoopMode } from './sequencing';
import { usePlayerChromeSettingsStore } from '../stores/usePlayerChromeSettingsStore';

export type { LoopMode };

export type PlayerCoreParams = {
    audioRef: RefObject<HTMLAudioElement | null>;
    /** The app's blob URL slot, which other bridges (recovery, automix) also read. */
    blobUrlRef?: RefObject<string | null>;
    /** The same autoplay intent the HiFi bridge watches: a song the player starts is a song to play. */
    shouldAutoPlayRef?: RefObject<boolean>;
    setLyrics: (lyrics: LyricData | null) => void;
    setIsLyricsLoading: (loading: boolean) => void;
    /** Moves to the player view when a song starts from somewhere else. */
    navigateToPlaybackView?: (options?: { userInitiated?: boolean }) => void;
    persistLastPlaybackCache: (song: SongResult | null, queue: SongResult[]) => void;
    restoreCachedThemeForSong: (song: SongResult) => void;
};

/** TEMP-DIAG (remove with the drift watcher): names what a start asked for and what came back. */
const traceHifi = (stage: string, detail: Record<string, unknown>) => {
    console.info(`[diag] ${stage}`, detail);
};

export const usePlayerCore = (params: PlayerCoreParams) => {
    const { t } = useTranslation();
    const {
        audioRef, blobUrlRef, shouldAutoPlayRef, setLyrics, setIsLyricsLoading,
        navigateToPlaybackView, persistLastPlaybackCache, restoreCachedThemeForSong,
    } = params;

    const library = useLocalLibrary();
    // Keeps the album cover lent to local songs without one of their own up to date in the shown song and queue.
    useLocalAlbumCoverSync(library.localSongs);
    const queue = useQueue();
    const setCachedCoverUrl = usePlaybackStore(state => state.setCachedCoverUrl);
    const setDuration = usePlaybackStore(state => state.setDuration);
    const setCurrentLineIndex = usePlaybackStore(state => state.setCurrentLineIndex);
    const setActiveLocalLyricsSource = usePlaybackStore(state => state.setActiveLocalLyricsSource);
    const currentSong = usePlaybackStore(state => state.currentSong);
    const shownSongRef = useRef<SongResult | null>(currentSong);
    shownSongRef.current = currentSong;

    // The last song that reported its own end, and when. One finished song must move the queue on
    // once: two listeners on the same `ended` used to step twice and skip a track.
    const lastEndRef = useRef<{ key: string; at: number } | null>(null);

    // Songs skipped in a row because they would not open; a playable one puts it back to zero.
    const failedSkipsRef = useRef(0);

    const queueRef = useRef(queue);
    queueRef.current = queue;

    const audio = useLocalAudio({ audioRef, blobUrlRef });
    const playerState = usePlaybackStore(state => state.playerState);

    // 预取「下一首」的源：当前歌在放时，用空闲时间把下一首的曲库记录、文件句柄、blob URL 与封面
    // 备好，换歌时 `playSong` 直接取用。目标是队列按「下一首」算出的那一首（不动游标）；
    // 队列变了、目标变了、切到 HiFi 或卸载都会丢弃旧预取并回收 URL。
    const peekNextSong = queue.peekNext;
    useEffect(() => {
        if (!currentSong || playerState !== PlayerState.PLAYING) return undefined;
        const nextSong = peekNextSong();
        if (!nextSong || !isLocalPlaybackSong(nextSong)) {
            cancelPrefetchedSongSource();
            return undefined;
        }
        if (prefetchedSongSourceId() !== nextSong.localRef.songId) cancelPrefetchedSongSource();
        let idleId: number | null = null;
        let timer: number | null = null;
        const start = () => prefetchSongSource(nextSong);
        if (typeof window.requestIdleCallback === 'function') {
            idleId = window.requestIdleCallback(start, { timeout: 800 });
        } else {
            timer = window.setTimeout(start, 300);
        }
        return () => {
            if (idleId !== null) window.cancelIdleCallback(idleId);
            if (timer !== null) window.clearTimeout(timer);
        };
    }, [currentSong, playerState, peekNextSong]);

    // 曲库重新读过（歌被移除、记录变了）时，旧记录的预取不再可信。
    const prefetchLibraryRef = useRef(library.localSongs);
    useEffect(() => {
        if (prefetchLibraryRef.current === library.localSongs) return;
        prefetchLibraryRef.current = library.localSongs;
        cancelPrefetchedSongSource();
    }, [library.localSongs]);

    useEffect(() => () => cancelPrefetchedSongSource(), []);

    /**
     * Starts a song on the route it would take: through mpv when HiFi is on and usable, through the
     * element otherwise. Every way a song can start - the library, the queue, the transport, the end
     * of the previous song, automix - goes through here, so no path can start the sound on one engine
     * while the screen talks to the other.
     */
    /** Set once `startSongOnItsRoute` exists, so the format hint can retry the very same start. */
    const startSongRef = useRef<((song: SongResult, resumeAt?: number) => Promise<void>) | null>(null);

    /**
     * Which start is the current one. Starts overlap — a queue is drawn while the previous song is
     * still opening its file — and the HiFi path reads the file for a few hundred milliseconds before
     * it hands anything to mpv. Without this, the older start can finish loading last, so mpv plays
     * the song the screen already left while the title, cover and visualizer show the newer one.
     */
    const startAttemptRef = useRef(0);

    /**
     * TEMP-DIAG (remove once the HiFi sound and the screen agree): the engine and the queue are two
     * sources of truth and nothing compares them. Record every start and every second they disagree,
     * so a report of "the sound is a different song" comes with both sides named.
     */
    const traceHifiDrift = useRef<string | null>(null);
    const hifiDriftRetry = useRef<{ side: string; count: number; at: number }>({ side: '', count: 0, at: 0 });
    useEffect(() => {
        const timer = window.setInterval(() => {
            const playback = usePlaybackStore.getState();
            const track = useHifiTrackStore.getState().current;
            const song = playback.currentSong;
            if (!song || !track) return;
            const key = getPlaybackSongKey(song);
            if (track.songKey === key) {
                traceHifiDrift.current = null;
                return;
            }
            const side = `${key}|${track.songKey}`;
            if (traceHifiDrift.current !== side) {
                traceHifiDrift.current = side;
                console.info('[diag] hifi track disagrees with the queue', {
                    queueKey: key,
                    queueSong: song.name,
                    hifiKey: track.songKey,
                    hifiSong: track.song.name,
                    route: playback.playbackRoute,
                    loadState: useHifiTrackStore.getState().loadState,
                });
            }
            // The engine kept an older file while the queue moved on — mpv does that when its output
            // device refuses the new file (AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED and friends), and the load
            // itself still reports ok. Load the song the screen is asking for once more; reloading is
            // what clears it in practice. Twice per divergence at most, so a broken device cannot loop.
            const retry = hifiDriftRetry.current;
            if (retry.side !== side) {
                hifiDriftRetry.current = { side, count: 0, at: 0 };
                return;
            }
            if (retry.count >= 2 || Date.now() - retry.at < 6000) return;
            hifiDriftRetry.current = { side, count: retry.count + 1, at: Date.now() };
            traceHifi('reloading after the engine kept an older track', { queueKey: key, hifiKey: track.songKey, attempt: retry.count + 1 });
            void startSongRef.current?.(song);
        }, 1000);
        return () => window.clearInterval(timer);
    }, []);

    /**
     * The file is one only mpv can decode and the song was routed to the element anyway. Say so,
     * and offer the two things the listener can actually do: play it on the HiFi engine once, or
     * turn HiFi on for good. Nothing here writes the setting for them.
     */
    const offerHifiForFormat = useCallback((song: SongResult) => {
        const songKey = getPlaybackSongKey(song);
        const canAttempt = hifiEngineReadyForAttempt();
        setStatusMessage({
            type: 'info',
            text: t('hifi.notice.formatNeedsHifi'),
            note: canAttempt ? t('hifi.notice.formatNeedsHifiNote') : t('hifi.notice.formatNeedsHifiNoRuntime'),
            nonce: Date.now(),
            durationMs: 15000,
            actionLabel: canAttempt ? t('hifi.notice.formatNeedsHifiPlay') : undefined,
            onAction: canAttempt ? () => {
                allowOneShotHifiAttempt(songKey);
                void startSongRef.current?.(song);
            } : undefined,
            cancelLabel: t('hifi.notice.formatNeedsHifiSettings'),
            onCancel: () => useSettingsModalStore.getState().openSettings('options', 'engine'),
        });
    }, [t]);

    /**
     * A song that could not start moves the queue on **and starts what it moved to**.
     *
     * The old code only called `queue.next()`, which rewrites the title and nothing else: the
     * listener saw the next song's name while the sound stayed on the one before it, or silence.
     * A queue where every file is unreadable must not walk itself to the end either, so the skip
     * gives up after a few in a row and stops the player where it is.
     */
    const skipUnplayable = useCallback(() => {
        if (failedSkipsRef.current >= MAX_FAILED_SKIPS) {
            failedSkipsRef.current = 0;
            audio.stop();
            setStatusMessage({
                type: 'error',
                text: t('status.playbackFailedTooMany') || '',
                nonce: Date.now(),
                durationMs: 3000,
            });
            return;
        }
        failedSkipsRef.current += 1;
        const nextSong = queueRef.current.next();
        if (!nextSong) {
            failedSkipsRef.current = 0;
            return;
        }
        void startSongRef.current?.(nextSong);
    }, [audio, t]);

    const startSongOnItsRoute = useCallback(async (song: SongResult, resumeAt = 0) => {
        if (!isLocalPlaybackSong(song)) return;

        // The newest start wins; anything still loading when a newer one begins stops here.
        const attempt = startAttemptRef.current + 1;
        startAttemptRef.current = attempt;
        const superseded = () => attempt !== startAttemptRef.current;

        const songKey = getPlaybackSongKey(song);
        const decision = hifiRouteDecisionFor('local', songKey);
        // A song the listener asked to play on HiFi once has to reach the engine even though the
        // setting is off, so wait for the runtime in that case too.
        if (useHifiSettingsStore.getState().enabled || decision.reason === 'hifi') await whenHifiRuntimeKnown();
        if (superseded()) return;
        if (hifiRouteFor('local', songKey) === 'hifi') {
            // HiFi 路线不经过 `playSong`，网页引擎的预取用不上。
            cancelPrefetchedSongSource();
            const localSong = await getLocalSong(song.localRef.songId);
            const source = localSong ? await loadLocalSongHifiSource(localSong) : null;
            if (superseded()) return;
            if (!source) {
                // Nothing to feed the engine: it would keep playing whatever it had, so the sound ends up
                // being a different song than the screen. Say it instead of leaving the old track running.
                traceHifi('source missing', { songKey, song: song.name });
                setStatusMessage({ type: 'error', text: t('status.playbackFailed') || '', nonce: Date.now(), durationMs: 2500 });
                return;
            }
            // Two engines on one sound device fight over it; the element lets go before mpv takes it.
            audio.stop();
            // The bridge plays what it loads only while this intent is set, so a song started here
            // starts there too instead of arriving paused at 0:00.
            if (shouldAutoPlayRef) shouldAutoPlayRef.current = true;
            consumeOneShotHifiAttempt(songKey);
            const outcome = await beginHifiTrack({
                song,
                source: { kind: 'local', localSong: source.localSong, file: source.file },
                startSec: resumeAt,
            });
            traceHifi('load finished', {
                songKey,
                song: song.name,
                outcome,
                engineSong: useHifiTrackStore.getState().current?.songKey ?? null,
                loadState: useHifiTrackStore.getState().loadState,
            });
            if (outcome === 'failed') {
                setStatusMessage({ type: 'error', text: t('status.playbackFailed') || '', nonce: Date.now(), durationMs: 2500 });
            }
            return;
        }

        const started = await audio.playSong(song, { resumeAt });
        // A newer start took over while this one was reading its file: report nothing.
        if (superseded()) return;
        if (started === 'needs-hifi') {
            offerHifiForFormat(song);
            return;
        }
        // `superseded` means a later start took the element while this one was reading: the song is
        // playing (or about to), so moving the queue on would skip it.
        if (started === 'failed') {
            setStatusMessage({ type: 'error', text: t('status.playbackFailed') || '', nonce: Date.now(), durationMs: 2000 });
            skipUnplayable();
            return;
        }
        failedSkipsRef.current = 0;
    }, [audio, offerHifiForFormat, shouldAutoPlayRef, skipUnplayable, t]);

    startSongRef.current = startSongOnItsRoute;

    /** Loads one song's lyrics into the store, replacing whatever the last song's were. */
    const loadLyricsFor = useCallback(async (song: SongResult | null) => {
        if (!song || !isLocalPlaybackSong(song)) {
            setLyrics(null);
            clearLyricsStatus();
            return;
        }
        const localSong = await getLocalSong(song.localRef.songId);
        if (!localSong || shownSongRef.current !== song) return;

        setIsLyricsLoading(true);
        try {
            const resolved = await resolveLocalSongLyrics(localSong, 'local');
            if (shownSongRef.current !== song) return;
            setLyrics(resolved.lyrics);
            publishLyricsStatus(localSong.id, resolved.status);
            setActiveLocalLyricsSource(resolved.source);
            setCurrentLineIndex(-1);
        } finally {
            setIsLyricsLoading(false);
        }
    }, [setActiveLocalLyricsSource, setCurrentLineIndex, setIsLyricsLoading, setLyrics]);

    // A lyrics workspace write updates local_music but leaves `currentSong` untouched; refresh
    // the on-screen sheet so the player does not keep showing the previous lyrics until next track.
    useEffect(() => bindLyricsRefreshOnLibraryUpdate(
        LOCAL_MUSIC_UPDATED_EVENT,
        () => shownSongRef.current,
        song => loadLyricsFor(song),
    ), [loadLyricsFor]);

    /**
     * Everything the screen follows a song change with. Covers, lyrics and the theme are all read
     * from the library record, so this is one pass rather than one per consumer.
     */
    useEffect(() => {
        if (!currentSong) {
            setCachedCoverUrl(null);
            setLyrics(null);
            return;
        }
        if (!isLocalPlaybackSong(currentSong)) return;

        let cancelled = false;
        // 经由函数读取：TS 会把 `cancelled` 收窄成 false，但清理函数会在任意 await 期间把它置真。
        const isCancelled = () => cancelled;
        void (async () => {
            const localSong = await getLocalSong(currentSong.localRef.songId);
            if (isCancelled() || !localSong) return;
            setCachedCoverUrl(getPreferredLocalSongCoverUrl(localSong));
        })();

        void loadLyricsFor(currentSong);
        restoreCachedThemeForSong(currentSong);
        setDuration(currentSong.durationMs ? currentSong.durationMs / 1000 : 0);
        // The song is always worth restoring; the queue only when it is the listener's own. A queue
        // a mode drew is forgotten on exit by design, so what gets written for it is the song alone
        // — see `rememberedQueue`.
        persistLastPlaybackCache(
            currentSong,
            rememberedQueue(
                currentSong,
                queueRef.current.queue,
                usePlaybackStore.getState().queueSource === null,
            ),
        );

        return () => { cancelled = true; };
    }, [currentSong, loadLyricsFor, persistLastPlaybackCache, restoreCachedThemeForSong, setCachedCoverUrl, setDuration, setLyrics]);

    /** Starts a song, and the queue it belongs to when one is given. */
    const playSong = useCallback((
        song: SongResult,
        nextQueue?: SongResult[],
        options?: PlaybackNavigationOptions,
    ) => {
        setCurrentLineIndex(-1);
        queue.play(song, nextQueue);
        const rawResumeAt = options?.startAtSec;
        const resumeAt = typeof rawResumeAt === 'number' && Number.isFinite(rawResumeAt)
            ? Math.max(0, rawResumeAt)
            : 0;
        void startSongOnItsRoute(song, resumeAt);
        if (options?.shouldNavigateToPlayer !== false) navigateToPlaybackView?.({ userInitiated: true });
    }, [navigateToPlaybackView, queue, setCurrentLineIndex, startSongOnItsRoute]);

    /**
     * Advances the queue. The options are the ones callers already pass: `fromSong` and
     * `isAutomixAdvance` describe a blend that started the next track early, and `allowStopOnMissing`
     * let a failing track end playback rather than skip. With one source left, they all mean the same
     * thing, so they are accepted and ignored rather than threaded through every call site.
     */
    const handleNextTrack = useCallback(async (options?: {
        shouldNavigateToPlayer?: boolean;
        allowStopOnMissing?: boolean;
        fromSong?: SongResult;
        isAutomixAdvance?: boolean;
        playedToEnd?: boolean;
    }) => {
        // The queue only moves the pointer; whatever it points at has to be started here, or the
        // sound stays on the song the queue just left behind.
        if (options?.playedToEnd) {
            const finished = usePlaybackStore.getState().currentSong;
            const key = finished ? getPlaybackSongKey(finished) : '';
            const last = lastEndRef.current;
            if (last !== null && last.key === key && performance.now() - last.at < 1000) return;
            lastEndRef.current = { key, at: performance.now() };
        }

        const step = queue.advance();
        if (step.song) {
            await startSongOnItsRoute(step.song);
        } else if (step.ended && options?.playedToEnd) {
            // Nothing follows: the player goes dark rather than holding the last frame of a song that
            // already ended, and the queue is emptied so a mode that drew it does not come back.
            queue.finish();
            audio.stop();
            setLyrics(null);
        }
        if (options?.shouldNavigateToPlayer !== false) navigateToPlaybackView?.({ userInitiated: true });
    }, [audio, navigateToPlaybackView, queue, setLyrics, startSongOnItsRoute]);

    const handlePrevTrack = useCallback(() => {
        // 默认「上一首」就是上一首；只有在队列里没有上一首时，才退回本曲开头。
        // （想要「过 3 秒返回本曲开头」的老手感，设置项 prev_restarts_track 会打开它。）
        const restartsTrack = readPrevRestartsTrack();
        const playback = usePlaybackStore.getState();
        const currentKey = playback.currentSong ? getPlaybackSongKey(playback.currentSong) : null;
        const currentIndex = currentKey ? playback.playQueue.findIndex(song => getPlaybackSongKey(song) === currentKey) : -1;
        const hasPrevious = currentIndex > 0;
        const position = isHifiRoute() ? hifiPlaybackClock.read() : (audioRef.current?.currentTime ?? 0);
        if (shouldRestartTrackOnPrev(position, restartsTrack, hasPrevious)) {
            if (isHifiRoute()) seekHifiRoute(0, { resume: true });
            else audio.seek(0);
            return;
        }
        const before = usePlaybackStore.getState().currentSong;
        queue.previous();
        const after = usePlaybackStore.getState().currentSong;
        if (after && (!before || getPlaybackSongKey(after) !== getPlaybackSongKey(before))) {
            void startSongOnItsRoute(after);
        }
    }, [audio, audioRef, queue, startSongOnItsRoute]);

    /** The file would not play: move on rather than leave the player sitting on a dead track. */
    const skipAfterPlaybackFailure = useCallback(() => {
        setStatusMessage({ type: 'error', text: t('status.playbackFailed') || '', nonce: Date.now(), durationMs: 2000 });
        queue.next();
    }, [queue, t]);

    const clearQueue = useCallback(() => {
        queue.clear();
        audio.stop();
        setLyrics(null);
    }, [audio, queue, setLyrics]);

    const handleLocalQueueAdd = useCallback(async (localSong: LocalSong) => {
        const [prepared, snapshot] = await Promise.all([
            ensureLocalSongCoverAsset(localSong),
            getLocalLibraryCatalogSnapshot(),
            localCollectionCovers.hydrate(),
        ]);
        const catalog = withLocalAlbumCovers(snapshot, library.localSongs);
        const [song] = buildLocalQueue([prepared], undefined, catalog);

        const live = usePlaybackStore.getState();
        const baseQueue = live.playQueue.length > 0 ? live.playQueue : (live.currentSong ? [live.currentSong] : []);
        const behavior = useAudioSettingsStore.getState().queueAddBehavior;
        const { nextQueue, changed } = applyQueueAddBehavior({
            queue: baseQueue,
            songs: [song],
            currentSong: live.currentSong,
            behavior,
        });
        if (!changed) return;

        usePlaybackStore.getState().setPlayQueue(nextQueue);
        persistLastPlaybackCache(live.currentSong, nextQueue);
        setStatusMessage({
            type: 'success',
            text: behavior === 'next' ? (t('status.insertedToNext') || '') : (t('status.queueUpdated') || ''),
            nonce: Date.now(),
            durationMs: 1200,
        });
    }, [library.localSongs, persistLastPlaybackCache, t]);

    /** The lyrics as the record holds them, without changing what is shown. */
    const loadCurrentSongLyricPreview = useCallback(async (): Promise<LyricData | null> => {
        const song = shownSongRef.current;
        if (!song || !isLocalPlaybackSong(song)) return null;
        const localSong = await getLocalSong(song.localRef.songId);
        if (!localSong) return null;
        const resolved = await resolveLocalSongLyrics(localSong, 'local');
        return resolved.lyrics;
    }, []);

    const handleUpdateLocalLyrics = useCallback(async (content: string, isTranslation: boolean, fileName?: string): Promise<boolean> => {
        const song = shownSongRef.current;
        if (!song || !isLocalPlaybackSong(song)) return false;
        const localSong = await getLocalSong(song.localRef.songId);
        if (!localSong) return false;

        const updated = applyUploadedLocalLyrics(localSong, { content, isTranslation, fileName });
        try {
            await saveLocalSong(updated);
            await library.loadLocalSongs();
            if (shownSongRef.current === song) await loadLyricsFor(song);
            setStatusMessage({
                type: 'success',
                text: isTranslation ? 'Translation lyrics updated' : 'Lyrics updated',
                nonce: Date.now(),
                durationMs: 1500,
            });
            return true;
        } catch (error) {
            console.error('[Player] failed to save local lyrics', error);
            setStatusMessage({ type: 'error', text: 'Failed to save lyrics', nonce: Date.now(), durationMs: 1800 });
            return false;
        }
    }, [library, loadLyricsFor]);

    /**
     * Which of the two local origins the lyrics come from. There is no third: the online catalogue
     * this used to offer is gone with the rest of the online services.
     */
    const handleChangeLyricsSource = useCallback(async (source: 'local' | 'embedded') => {
        const song = shownSongRef.current;
        if (!song || !isLocalPlaybackSong(song)) return;
        const localSong = await getLocalSong(song.localRef.songId);
        if (!localSong) return;

        try {
            await saveLocalSong({ ...localSong, lyricsSource: source });
            await library.loadLocalSongs();
            if (shownSongRef.current === song) await loadLyricsFor(song);
            setStatusMessage({ type: 'success', text: t('status.lyricsSourceSwitched'), nonce: Date.now(), durationMs: 1400 });
        } catch (error) {
            console.error('[Player] failed to save lyrics source', error);
            setStatusMessage({ type: 'error', text: 'Failed to save lyrics source', nonce: Date.now(), durationMs: 1800 });
        }
    }, [library, loadLyricsFor, t]);

    /** The command palette: the instrumental mark of the song playing, switched. */
    const handleToggleCurrentSongPureMusicMark = useCallback(async (): Promise<boolean> => {
        const song = shownSongRef.current;
        if (!song || !isLocalPlaybackSong(song)) return false;
        const localSong = await getLocalSong(song.localRef.songId);
        if (!localSong) return false;

        const marked = !localSong.markedPureMusic;
        try {
            await setLocalSongPureMusicMark(localSong.id, marked);
            await library.onRefreshLocalSongs();
            setStatusMessage({
                type: 'success',
                text: t(marked ? 'status.markedPureMusic' : 'status.unmarkedPureMusic'),
                nonce: Date.now(),
                durationMs: 1400,
            });
            return true;
        } catch (error) {
            console.error('[Player] failed to toggle the instrumental mark', error);
            setStatusMessage({ type: 'error', text: t('localMusic.pureMusicMarkFailed'), nonce: Date.now(), durationMs: 1800 });
            return false;
        }
    }, [library, t]);

    /** Play/pause on whichever engine owns the sound right now. */
    const togglePlay = useCallback(() => {
        // The HiFi engine owns the sound on that route and keeps the deck's src empty on purpose.
        // This check has to come before the "load the pending song" branch below, or pausing on
        // HiFi would look like "nothing is loaded" and restart the song from the top.
        if (isHifiRoute() && useHifiTrackStore.getState().current) {
            if (hifiTransport.isPaused()) void hifiTransport.resume();
            else void hifiTransport.pause();
            return;
        }
        // A queue can exist without a loaded deck (a machine queue built at launch with autoplay
        // off). Pressing play then has to load the song first, or the click would do nothing.
        const pending = usePlaybackStore.getState().currentSong;
        const element = audioRef.current;
        if (pending && isLocalPlaybackSong(pending) && !element?.getAttribute('src')) {
            void startSongOnItsRoute(pending);
            return;
        }
        audio.toggle();
    }, [audio, audioRef, startSongOnItsRoute]);

    const seek = useCallback((seconds: number) => {
        if (seekHifiRoute(seconds, { resume: true })) return;
        audio.seek(seconds);
    }, [audio]);

    const stop = useCallback(() => {
        // A stopped player must not leave mpv holding the device.
        if (isHifiRoute()) releaseUnclaimedHifiTrack('playback stopped');
        audio.stop();
    }, [audio]);

    /**
     * The transport's mode button: list loop → list play → shuffle → one loop → one play, then
     * back. The store owns the choice (it is persisted, and the HiFi path reads its repeat
     * projection); the queue only rebuilds the order it walks.
     */
    const cyclePlayMode = useCallback((): PlayMode => {
        const next = nextPlayMode(useAudioSettingsStore.getState().playMode);
        useAudioSettingsStore.getState().handleSetPlayMode(next);
        return next;
    }, []);

    const setPlayMode = useCallback((mode: PlayMode) => {
        useAudioSettingsStore.getState().handleSetPlayMode(mode);
    }, []);

    // The store is the source of truth: the remote window and the command palette can change the
    // mode without going through this hook, so the cursor follows it.
    const storedPlayMode = useAudioSettingsStore(state => state.playMode);
    useEffect(() => {
        if (storedPlayMode !== queue.mode) queue.setMode(storedPlayMode);
    }, [queue, storedPlayMode]);

    // Lets a surface start a queue or move the transport without being handed the controller.
    useEffect(() => {
        setPlayerCommands({
            playSong: (song, nextQueue) => playSong(song, nextQueue, { shouldNavigateToPlayer: false }),
            enqueue: (songs, options) => {
                queue.enqueue(songs, options);
            },
            next: () => {
                void handleNextTrack({ shouldNavigateToPlayer: false });
            },
            previous: () => {
                handlePrevTrack();
            },
            toggle: () => {
                togglePlay();
            },
            clear: () => {
                clearQueue();
            },
        });
        return () => setPlayerCommands(null);
    }, [clearQueue, handleNextTrack, handlePrevTrack, playSong, queue, togglePlay]);

    return useMemo(() => ({
        ...library,
        playSong,
        handleNextTrack,
        handlePrevTrack,
        skipAfterPlaybackFailure,
        clearQueue,
        handleLocalQueueAdd,
        loadCurrentSongLyricPreview,
        handleUpdateLocalLyrics,
        handleChangeLyricsSource,
        handleToggleCurrentSongPureMusicMark,
        // Transport
        togglePlay,
        seek,
        stop,
        cyclePlayMode,
        // Queue
        playQueue: queue.queue,
        playMode: queue.mode,
        queueLoopMode: loopOfPlayMode(queue.mode),
        playQueueSong: queue.play,
        enqueueSongs: queue.enqueue,
        removeQueueSong: queue.remove,
        moveQueueSong: queue.move,
        setPlayMode,
    }), [
        clearQueue, cyclePlayMode, handleChangeLyricsSource, handleLocalQueueAdd,
        handleNextTrack, handlePrevTrack, handleToggleCurrentSongPureMusicMark,
        handleUpdateLocalLyrics, library, loadCurrentSongLyricPreview, playSong, queue,
        seek, setPlayMode, skipAfterPlaybackFailure, stop, togglePlay,
    ]);
};

export type PlayerCore = ReturnType<typeof usePlayerCore>;
