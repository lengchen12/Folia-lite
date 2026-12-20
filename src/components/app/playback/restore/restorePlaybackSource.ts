import i18n from '../../../../i18n/config';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { getCachedCoverUrl } from '../../../../services/coverCache';
import { getLocalSongs } from '../../../../services/db';
import { applyLocalLibraryEntityDisplay, buildUnifiedLocalSong } from '../../../../services/playbackAdapters';
import { getLocalLibraryCatalogSnapshot } from '../../../../services/localLibraryEntityRepository';
import { withLocalAlbumCovers } from '../../../../library/core/collection/cover/localAlbumCovers.service';
import { localCollectionCovers } from '../../../../library/core/collection/cover/localCollectionCovers.service';
import { notifyPlaybackFailed } from '../../../../services/hostExtensionHooks';
import { wholeQueueWritesSoFar } from '../../../../services/wholeQueueWrites';
import type { ThemeCacheSongKey } from '../../../../services/themeCache';
import type { LyricData, LocalSong, SongResult, StatusMessage } from '../../../../types';
import {
    getPlaybackSongKey,
    isLocalPlaybackSong,
    replacePlaybackSongInQueue,
    replacePlaybackSongWhereQueued,
} from '../../../../utils/appPlaybackGuards';
import { getLocalCoverAssetUrl } from '../../../../services/localCoverAssetUrl';
import { resolveLocalSongLyrics } from '../../../../utils/lyrics/localSongLyrics';
import { useStatusMessageStore, setStatusMessage as setStatusMsg } from '../../../../stores/useStatusMessageStore';
import { setActiveLocalLyricsSource, setAudioSrc, setCachedCoverUrl, usePlaybackStore } from '../../../../stores/usePlaybackStore';
import { askedSongKeyRef, replaceShownSong } from '../currentSong';
import { loadLocalSongAudio, loadLocalSongHifiSource } from '../source/songAudioSource';
import { useLyricSettingsStore } from '../../../../stores/useLyricSettingsStore';
import { useHifiSettingsStore } from '../../../../stores/useHifiSettingsStore';
import { beginHifiTrack, hifiRouteFor, releaseUnclaimedHifiTrack, whenHifiRuntimeKnown } from '../../../../services/hifi/hifiPlayback';
import type { PlaybackRoute } from '../../../../types/hifi';

// src/components/app/playback/restore/restorePlaybackSource.ts
// Rehydrates playable audio and lyrics for a remembered song without reusing stale blob URLs.
//
// The restore is for the song that is asked for when it starts: its caller makes it current first
// and takes `startRestore()` at that moment. After each wait it asks that answer and looks at the key
// again: when a song was asked for in the meantime (another one, or this same one by a play), it stops
// and answers 'stale', so that nothing of the remembered song (its address, lyrics, cover, the
// last-playback record, a message) lands on what plays now, and no blob URL in use is revoked.

type SetState<T> = Dispatch<SetStateAction<T>>;

// 'restored': the song plays from a fresh source. 'failed': it could not be restored (what went
// wrong is said). 'stale': overtaken.
export type RestorePlaybackSourceOutcome = 'restored' | 'failed' | 'stale';

type RestorePlaybackSourceParams = {
    blobUrlRef: MutableRefObject<string | null>;
    /** Kept for the callers' shape; a file on disk has no quality choice. */
    audioQuality?: unknown;
    userId?: unknown;
    /** Kept for the callers' shape; nothing is fetched over the network any more. */
    currentOnlineAudioUrlFetchedAtRef?: MutableRefObject<number | null>;
    setPlayQueue?: SetState<SongResult[]>;
    setLyrics: (nextLyrics: LyricData | null) => void;
    restoreCachedThemeForSong?: (songId: ThemeCacheSongKey | SongResult, options?: {
        allowLastUsedFallback?: boolean;
        preserveCurrentOnMiss?: boolean;
    }) => Promise<unknown>;
    persistLastPlaybackCache?: (song: SongResult | null, queue: SongResult[]) => Promise<void>;
    queue?: SongResult[];
    /** What `startRestore()` gave the caller when it made the song current. */
    stillWanted: () => boolean;
    /** Kept for the callers' shape; all sources are files on disk now. */
    hasFallbackSource?: boolean;
    /**
     * The caller's `wholeQueueWritesSoFar()` when it started the restore. Given, and a whole-queue write
     * (a mod's replaceQueue, its undo) came since, the queue written and saved is the store's as it is
     * now with the restored song swapped in where it holds it, never put in front, instead of `queue`.
     */
    queueWritesAtStart?: number;
    /**
     * The time to resume at that the caller left (the window hand-off's position). On the web route
     * <audio>'s loadedmetadata spends it; a local song restored on the HiFi route starts there and
     * spends it here. Not given: it starts at its beginning.
     */
    pendingResumeTimeRef?: MutableRefObject<number | null>;
};

// null on the HiFi route, which makes no blob URL: the one that was there is revoked all the same.
const replaceBlobUrl = (
    blobUrlRef: MutableRefObject<string | null>,
    nextBlobUrl: string | null,
) => {
    if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
    }
    blobUrlRef.current = nextBlobUrl;
};

/**
 * The engine a restored local song plays on. A restore runs at launch, often before the mpv runtime
 * was first asked about: with HiFi on, that answer is waited for, or the song would go to the web
 * engine for want of it. With HiFi off nothing is waited for: the route is web whatever it says.
 */
const restoredSongRoute = async (kind: 'local', songKey: string): Promise<PlaybackRoute> => {
    if (useHifiSettingsStore.getState().enabled) await whenHifiRuntimeKnown();
    return hifiRouteFor(kind, songKey);
};

/** The time a HiFi restore starts at: what the caller left to resume at, spent here. */
const takeResumeTime = (pendingResumeTimeRef: MutableRefObject<number | null> | undefined): number => {
    const startSec = pendingResumeTimeRef?.current ?? 0;
    if (pendingResumeTimeRef) pendingResumeTimeRef.current = null;
    return startSec;
};

/*
 * A HiFi restore that does not take over a running mpv is not loaded yet: until the first play (or a seek,
 * or an intent to play left by the caller, which the HiFi bridge acts on), mpv does not open the output
 * device, so a session restored paused does not hold an exclusive DAC.
 */
const deferredHifiLoad = (overtaken: () => boolean) => ({
    deferLoad: true,
    stillWanted: () => !overtaken(),
});

// A failed restore shows its one message, with no countdown and no buttons. It never takes the place
// of a toast that stays (a newer play's retry or countdown, which the store cannot tell apart from
// this song while that play loads). Answers whether the message shows: one kept off the screen this
// way is not told to the extensions either.
const showRestoreMessage = (message: StatusMessage): boolean => {
    if (useStatusMessageStore.getState().message?.persistent) return false;
    setStatusMsg(message);
    return true;
};

/**
 * The restore itself (see restorePlaybackSourceForSong). A window that took nothing over from mpv and
 * whose restore fails or is overtaken leaves the track an earlier window left playing to nobody:
 * restorePlaybackSourceForSong stops it then.
 */
const restoreSourceForSong = async (
    song: SongResult,
    {
        blobUrlRef,
        setLyrics,
        restoreCachedThemeForSong,
        persistLastPlaybackCache,
        queue,
        stillWanted,
        queueWritesAtStart,
        pendingResumeTimeRef,
    }: RestorePlaybackSourceParams,
): Promise<RestorePlaybackSourceOutcome> => {
    let restoredSongKey = getPlaybackSongKey(song);
    const overtaken = () => !stillWanted() || askedSongKeyRef.current !== restoredSongKey;
    // The queue to write (`write`, null for nothing) and to save once the restored song is in it: `own`,
    // or after a whole-queue write since the caller started, the store's queue of now (see queueWritesAtStart).
    const queueAfterRestore = (restoredSong: SongResult, own: () => SongResult[]): { write: SongResult[] | null; save: SongResult[] } => {
        if (queueWritesAtStart === undefined || wholeQueueWritesSoFar() === queueWritesAtStart) {
            const given = own();
            return { write: given, save: given };
        }
        const live = usePlaybackStore.getState().playQueue;
        const swapped = replacePlaybackSongWhereQueued(live, restoredSong);
        return { write: swapped, save: swapped ?? live };
    };

    await restoreCachedThemeForSong?.(song, {
        allowLastUsedFallback: true,
        preserveCurrentOnMiss: false,
    });

    const legacyLocalData = (song as SongResult & { localData?: LocalSong }).localData;
    if (!isLocalPlaybackSong(song) && !legacyLocalData?.id) {
        console.warn('[restorePlaybackSourceForSong] Only files on disk can be restored');
        return 'failed';
    }

    const localSongId = isLocalPlaybackSong(song) ? song.localRef.songId : legacyLocalData?.id;
    let songToRestore: LocalSong | undefined;
    // A local file that cannot be restored has no case of its own: told to the extensions with none,
    // and only where the listener sees the message.
    const tellLocalFailure = (textKey: 'status.localSongNotInLibrary' | 'status.localFileReauthorize') => {
        if (showRestoreMessage({ type: 'info', text: i18n.t(textKey) })) {
            notifyPlaybackFailed({ song, reason: null, phase: 'restore', willAutoSkip: false });
        }
    };
    const songs = await getLocalSongs();
    if (overtaken()) return 'stale';

    if (localSongId) {
        songToRestore = songs.find(candidate => candidate.id === localSongId);
    }

    if (!songToRestore) {
        songToRestore = songs.find(candidate =>
            (candidate.title || candidate.fileName) === song.name &&
            Math.abs(candidate.duration - song.durationMs) < 1000,
        );
    }

    if (!songToRestore) {
        console.warn('[restorePlaybackSourceForSong] Could not find local song in library');
        tellLocalFailure('status.localSongNotInLibrary');
        return 'failed';
    }

    // Asked before the file is read: on the HiFi route mpv reads the file itself, and no blob URL is made.
    const onHifi = await restoredSongRoute('local', `local:${songToRestore.id}`) === 'hifi';
    if (overtaken()) return 'stale';
    const audio = onHifi ? await loadLocalSongHifiSource(songToRestore) : await loadLocalSongAudio(songToRestore);
    if (overtaken()) {
        // Never played: nothing holds this URL.
        if (audio && 'blobUrl' in audio) URL.revokeObjectURL(audio.blobUrl);
        return 'stale';
    }
    if (!audio) {
        console.warn('[restorePlaybackSourceForSong] Local song file not accessible - needs resync');
        tellLocalFailure('status.localFileReauthorize');
        return 'failed';
    }

    // null on the HiFi route.
    const blobUrl = 'blobUrl' in audio ? audio.blobUrl : null;
    songToRestore = audio.localSong;
    const localCoverUrl = getLocalCoverAssetUrl(songToRestore.localCoverAssetId, 1024);
    // With the custom album covers read: a song without a cover of its own shows the one its album lends it (#1507).
    const [catalog] = await Promise.all([getLocalLibraryCatalogSnapshot(), localCollectionCovers.hydrate()]);
    if (overtaken()) {
        if (blobUrl) URL.revokeObjectURL(blobUrl);
        return 'stale';
    }
    const restoredSong = applyLocalLibraryEntityDisplay(buildUnifiedLocalSong({
        localSong: songToRestore,
        matchedSong: null,
        coverUrl: localCoverUrl,
        preferOnlineMetadata: false,
    }), withLocalAlbumCovers(catalog, songs));
    replaceShownSong(song, restoredSong);
    // A file found again under another id: the key has followed the rebuilt song.
    restoredSongKey = getPlaybackSongKey(restoredSong);
    replaceBlobUrl(blobUrlRef, blobUrl);
    if ('file' in audio) {
        // Taken over where mpv still plays it (a rebuilt window), else held at the resume time and loaded on the first play.
        void beginHifiTrack({
            song: restoredSong,
            source: { kind: 'local', localSong: songToRestore, file: audio.file },
            startSec: takeResumeTime(pendingResumeTimeRef),
            adoptRunning: true,
            ...deferredHifiLoad(overtaken),
        });
    } else {
        setAudioSrc(audio.blobUrl);
    }

    const resolvedLyrics = await resolveLocalSongLyrics(
        songToRestore,
        useLyricSettingsStore.getState().localLyricsPriority,
    );
    if (overtaken()) return 'stale';
    setLyrics(resolvedLyrics.lyrics);
    setActiveLocalLyricsSource(resolvedLyrics.source);

    const cacheKey = `cover_local_${songToRestore.id}`;
    const cachedCoverUrl = await getCachedCoverUrl(cacheKey);
    if (overtaken()) return 'stale';
    if (cachedCoverUrl) setCachedCoverUrl(cachedCoverUrl);
    else if (localCoverUrl) setCachedCoverUrl(localCoverUrl);
    else setCachedCoverUrl(null);
    const restoredQueue = queueAfterRestore(restoredSong, () => replacePlaybackSongInQueue(queue || [restoredSong], restoredSong));
    void persistLastPlaybackCache?.(restoredSong, restoredQueue.save);
    return 'restored';
};

export const restorePlaybackSourceForSong = async (
    song: SongResult,
    params: RestorePlaybackSourceParams,
): Promise<RestorePlaybackSourceOutcome> => {
    let outcome: RestorePlaybackSourceOutcome | 'threw' = 'threw';
    try {
        outcome = await restoreSourceForSong(song, params);
        return outcome;
    } finally {
        // A restore that landed on the web route has set its address, and the route guard has stopped
        // mpv then; this covers the restores that set none.
        if (outcome !== 'restored') releaseUnclaimedHifiTrack(`restore ${outcome}`);
    }
};
