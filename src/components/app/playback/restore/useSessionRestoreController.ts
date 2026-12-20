import { useEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { getFromCache, getLocalSongs } from '../../../../services/db';
import { getLocalLibraryCatalogSnapshot } from '../../../../services/localLibraryEntityRepository';
import { buildLocalPlaybackSong } from '../../../../services/playbackAdapters';
import { withLocalAlbumCovers } from '../../../../library/core/collection/cover/localAlbumCovers.service';
import { localCollectionCovers } from '../../../../library/core/collection/cover/localCollectionCovers.service';
import { getLocalLibraryIndex } from '../../../../utils/localLibraryIndex';
import { reportYieldedQueue, wholeQueueWritesSoFar } from '../../../../services/wholeQueueWrites';
import type { ThemeCacheSongKey } from '../../../../services/themeCache';
import { restorePlaybackSourceForSong, type RestorePlaybackSourceOutcome } from './restorePlaybackSource';
import { getPlaybackSongKey, normalizePlaybackSongSource } from '../../../../utils/appPlaybackGuards';
import type { LyricData, SongResult } from '../../../../types';
import type { MediaId } from '../../../../types/onlineMusic';
import { setPlayQueue, usePlaybackStore } from '../../../../stores/usePlaybackStore';
import { askedSongKeyRef, keepSongsOfProvidersStanding, makeSongCurrent, providerDropsSoFar, replaceShownSong, startRestore } from '../currentSong';
import { useAudioSettingsStore } from '../../../../stores/useAudioSettingsStore';
import { isRestoredSongPlayable } from '../playableSong';
import { releaseUnclaimedHifiTrack } from '../../../../services/hifi/hifiPlayback';
import { startMachineQueue } from '../../../../player/startQueue';
import { markStartupRestoreQueueDecided, markStartupRestoreSettled } from '../../../../services/startup/startupReadiness';

// src/components/app/playback/restore/useSessionRestoreController.ts

type SetState<T> = Dispatch<SetStateAction<T>>;

type UseSessionRestoreControllerParams = {
    userId?: MediaId;
    blobUrlRef: MutableRefObject<string | null>;
    currentOnlineAudioUrlFetchedAtRef: MutableRefObject<number | null>;
    setLyrics: (nextLyrics: LyricData | null) => void;
    restoreCachedThemeForSong: (songId: ThemeCacheSongKey | SongResult, options?: {
        allowLastUsedFallback?: boolean;
        preserveCurrentOnMiss?: boolean;
    }) => Promise<'legacy' | 'dual' | 'fallback-dual' | 'restored' | 'none'>;
    persistLastPlaybackCache: (song: SongResult | null, queue: SongResult[]) => Promise<void>;
    loadLocalSongs: () => Promise<void>;
    loadLocalPlaylists: () => Promise<void>;
    canRestoreSession?: boolean;
    /** 窗口交接收到的会话还在检查（'checking'）：此时不是「跳过恢复」，别提前打恢复落定。 */
    restorePending?: boolean;
    /**
     * The autoplay intent the audio bridge spends when a source lands. Restore normally leaves it
     * alone so the session comes back paused; the lab switch below is the only thing that arms it.
     */
    shouldAutoPlayRef: MutableRefObject<boolean>;
};

// Restores the main playback session without pushing more boot logic into App.tsx.
export function useSessionRestoreController({
    userId,
    blobUrlRef,
    currentOnlineAudioUrlFetchedAtRef,
    setLyrics,
    restoreCachedThemeForSong,
    persistLastPlaybackCache,
    loadLocalSongs,
    loadLocalPlaylists,
    canRestoreSession = true,
    restorePending = false,
    shouldAutoPlayRef,
}: UseSessionRestoreControllerParams) {
    const audioQuality = useAudioSettingsStore(state => state.audioQuality);

    const hasInitializedRef = useRef(false);
    const hasLoadedLocalLibraryRef = useRef(false);
    // The whole-queue writes when the App first rendered, before the commit in which it hands mods
    // replaceQueue (useFoliumHostActions). Not read when the restore starts: on the desktop that waits for
    // the window handoff check, and a mod's replacement meanwhile would then be written over.
    const queueWritesAtMountRef = useRef(wholeQueueWritesSoFar());

    useEffect(() => {
        if (hasLoadedLocalLibraryRef.current) {
            return;
        }

        hasLoadedLocalLibraryRef.current = true;
        void loadLocalSongs();
        void loadLocalPlaylists();
    }, [loadLocalPlaylists, loadLocalSongs]);

    useEffect(() => {
        if (!canRestoreSession) {
            // 交接还在检查时不算跳过；检查完不需要恢复（或已由交接恢复）才发「已落定」。
            if (!restorePending) {
                markStartupRestoreQueueDecided(usePlaybackStore.getState().playQueue.length > 0);
                markStartupRestoreSettled('skipped');
            }
            return;
        }

        if (hasInitializedRef.current) {
            return;
        }
        hasInitializedRef.current = true;

        const restoreSession = async () => {
            let queueDecisionSent = false;
            const emitQueueDecided = () => {
                if (queueDecisionSent) return;
                queueDecisionSent = true;
                markStartupRestoreQueueDecided(usePlaybackStore.getState().playQueue.length > 0);
            };
            let restoreOutcome = 'none';
            // A mod may replace the whole queue while the session is read (from its `activate`): its queue
            // then stands over the remembered one, and is what gets saved and fetched around. The song
            // itself is restored all the same.
            const writesAtStart = queueWritesAtMountRef.current;
            // Re-based once the remembered queue is put on the wall below: from then on, a write means a
            // mod (or the listener) replaced it, which is what this comparison is for.
            let baselineWrites = writesAtStart;
            const rewritten = () => wholeQueueWritesSoFar() !== baselineWrites;
            // Whether the remembered song went to restorePlaybackSourceForSong, which settles what an
            // earlier window left playing in mpv itself (it takes it over, or stops it).
            let handedToSourceRestore = false;
            // A sign-out of a platform while the session is read takes its songs out of what is restored, as it
            // took them out of the store's queue (see keepSongsOfProvidersStanding); the remembered song one of
            // them, there is nothing to restore. Asked before the rebuilt snapshot is saved, and again before
            // the song is made current, so that every wait before it is covered.
            const providerDropsAtStart = providerDropsSoFar();
            const signedOut = (song: SongResult) => keepSongsOfProvidersStanding([song], providerDropsAtStart).length === 0;
            try {
                let lastSong = await getFromCache<SongResult>('last_song');
                let lastQueue = await getFromCache<SongResult[]>('last_queue');

                if (lastSong) lastSong = normalizePlaybackSongSource(lastSong);
                if (lastQueue) lastQueue = lastQueue.map(normalizePlaybackSongSource);

                if (!lastSong) {
                    restoreOutcome = 'no-song';
                    // Nothing to resume: the listener may have asked for a queue to be built on
                    // launch. It is a machine queue, so it is not written back (see below).
                    const startupMode = useAudioSettingsStore.getState().startupQueueMode;
                    if (startupMode === 'off') return;
                    const drawn = await startMachineQueue(startupMode);
                    if (!drawn.started) console.log('[Session] Nothing to draw at launch:', drawn.reason);
                    return;
                }

                // Leave unsupported sessions cached for a build that registers their provider.
                if (!isRestoredSongPlayable(lastSong)) {
                    restoreOutcome = 'unsupported';
                    return;
                }
                lastQueue = lastQueue?.filter(song => isRestoredSongPlayable(song)) ?? null;

                // 快照先上屏，再去读曲库。屏幕上等的是「现在放的是哪首」——胶囊、它的封面、媒体键、
                // 主题、歌词——而下面读的是整张表（记录里带歌词），冷启动要一秒以上，dev 里更长。
                // 这也是 currentSong.ts 定下的规矩：恢复在第一次等待之前就让那首成为当前曲，读完再用
                // replaceShownSong 换成记录本身，界面不重挂（key 没变）。已经有人点了歌，就让给它。
                if (askedSongKeyRef.current !== null) {
                    restoreOutcome = 'asked';
                    return;
                }
                const shownSnapshot = lastSong;
                // 队列也一起先摆上去：墙和队列面板画的都是它，而它一样只在等这次读表。歌与队都是快照，
                // 读完表之后下面的 setPlayQueue(rememberedQueue) 会用记录换掉同一批 key。
                const seededQueue = lastQueue && lastQueue.length > 0 ? lastQueue : [lastSong];
                makeSongCurrent(shownSnapshot);
                setPlayQueue(seededQueue);
                baselineWrites = wholeQueueWritesSoFar();
                const stillWanted = startRestore();

                const containsLocalSnapshot = [lastSong, ...(lastQueue || [])].some(song => (
                    Boolean((song as any).isLocal)
                    || Boolean((song as any).localRef?.songId)
                    || Boolean((song as any).localData?.id)
                ));
                if (containsLocalSnapshot) {
                    // The custom album covers are read first: the songs without a cover of their own are built with
                    // the one their album lends them (#1507) at once, not with the automatic one and then again.
                    const [localSongs, snapshot] = await Promise.all([
                        getLocalSongs(),
                        getLocalLibraryCatalogSnapshot(),
                        localCollectionCovers.hydrate(),
                    ]);
                    if (!stillWanted()) {
                        restoreOutcome = 'stale';
                        return;
                    }
                    const catalog = withLocalAlbumCovers(snapshot, localSongs);
                    const songsById = new Map(localSongs.map(song => [song.id, song]));
                    // Indexed once for the whole queue, not once per song.
                    const catalogIndex = getLocalLibraryIndex(catalog.entities, catalog.assignments);
                    const rebuild = (cached: SongResult): SongResult | null => {
                        const songId = (cached as any).localRef?.songId || (cached as any).localData?.id;
                        if (!songId) return cached;
                        const localSong = songsById.get(songId);
                        if (!localSong) return null;
                        return buildLocalPlaybackSong(localSong, catalog, catalogIndex);
                    };
                    const rebuiltSong = rebuild(lastSong);
                    const rebuiltQueue = (lastQueue || []).map(rebuild).filter((song): song is SongResult => Boolean(song));
                    // 记录没了（这首歌在两个会话之间被删）：卡上刚画出来的是快照，得把它撤掉，否则会
                    // 留下一张点不开的卡。
                    if (!rebuiltSong || signedOut(rebuiltSong)) {
                        restoreOutcome = 'missing';
                        replaceShownSong(shownSnapshot, null);
                        return;
                    }
                    // 同一首，换成了记录本身：界面接着画，不重挂（key 没变）。
                    replaceShownSong(shownSnapshot, rebuiltSong);
                    lastSong = rebuiltSong;
                    lastQueue = rebuiltQueue;
                    lastQueue = keepSongsOfProvidersStanding(lastQueue, providerDropsAtStart);
                    const lastSongKey = getPlaybackSongKey(lastSong);
                    if (!lastQueue.some(song => getPlaybackSongKey(song) === lastSongKey)) {
                        lastQueue.unshift(lastSong);
                    }
                    await persistLastPlaybackCache(lastSong, rewritten() ? usePlaybackStore.getState().playQueue : lastQueue);
                }

                // 读表期间有人点了歌：这份快照已经过期，别再改它。
                if (!stillWanted()) {
                    restoreOutcome = 'stale';
                    return;
                }
                if (signedOut(lastSong)) {
                    restoreOutcome = 'signed-out';
                    replaceShownSong(shownSnapshot, null);
                    return;
                }
                lastQueue = lastQueue && keepSongsOfProvidersStanding(lastQueue, providerDropsAtStart);

                // A song asked for while the remembered one was being read stands: the restore gives up.
                if (!stillWanted()) {
                    restoreOutcome = 'stale';
                    return;
                }

                // The active platform stays as it was: the song plays through its own platform, and the queue may
                // hold songs of several.
                console.log('[Session] Restoring last song:', lastSong.name);
                const rememberedQueue = lastQueue && lastQueue.length > 0 ? lastQueue : [lastSong];
                if (rewritten()) {
                    // Saved again now that a song is current: the replacement's own save found none, so it kept nothing.
                    void persistLastPlaybackCache(lastSong, usePlaybackStore.getState().playQueue);
                    // The remembered queue is the listener's: the replacement's undo puts it back.
                    reportYieldedQueue({ queue: rememberedQueue, song: lastSong });
                } else {
                    setPlayQueue(rememberedQueue);
                }
                emitQueueDecided();

                // Read at restore time rather than subscribed: this effect runs once, and the
                // switch only ever has to answer for this one launch.
                const autoPlayOnLaunch = useAudioSettingsStore.getState().autoPlayOnLaunch;
                if (autoPlayOnLaunch) {
                    // Arm before the source lands. The bridge's autoplay effect fires on the commit
                    // that gives the deck its src, and it spends this flag there; setting it after
                    // would miss that run and leave the deck buffered in silence.
                    shouldAutoPlayRef.current = true;
                }

                let outcome: RestorePlaybackSourceOutcome = 'failed';
                handedToSourceRestore = true;
                try {
                    outcome = await restorePlaybackSourceForSong(lastSong, {
                        audioQuality,
                        userId,
                        blobUrlRef,
                        currentOnlineAudioUrlFetchedAtRef,
                        setLyrics,
                        restoreCachedThemeForSong,
                        persistLastPlaybackCache,
                        queue: lastQueue || [lastSong],
                        stillWanted,
                        queueWritesAtStart: baselineWrites,
                    });
                } catch (error) {
                    console.warn('Failed to restore audio/lyrics for last session', error);
                }

                // A song was asked for meanwhile, another one or this same one: the intent to play
                // and what is fetched next are that play's.
                if (outcome === 'stale' || !stillWanted() || askedSongKeyRef.current !== getPlaybackSongKey(lastSong)) {
                    restoreOutcome = 'stale';
                    return;
                }
                if (outcome === 'failed') {
                    // No source ever landed (the restore failed, or threw), so the intent was never
                    // spent. Left standing it would fire on whatever the listener plays next, which
                    // they did not ask for.
                    shouldAutoPlayRef.current = false;
                }
                restoreOutcome = outcome;

            } catch (error) {
                restoreOutcome = 'failed';
                console.error('Session restore failed', error);
            } finally {
                emitQueueDecided();
                markStartupRestoreSettled(restoreOutcome);
                // Nothing to restore (no song remembered, a song already asked for, the file gone from the
                // library, a Stage session): a track an earlier window left playing in mpv is nobody's now.
                if (!handedToSourceRestore) releaseUnclaimedHifiTrack('nothing to restore');
            }
        };

        void restoreSession();
    }, [canRestoreSession, restorePending]);
}
