// src/player/useLocalAudio.ts
//
// The audio element, and the one way a song reaches it: read the file off disk, hand the element a
// blob URL, play it. Everything else (queue, lyrics, theme) listens to what this hook reports.
//
// Playback position is written to `motionSignals.currentTime`, never to React state: it changes
// every frame while the visualizers and subtitles read it.

import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { PlayerState, type SongResult } from '../types';
import { getLocalSong } from '../services/db';
import { classifyAudioFile } from '../services/formatSupport';
import { currentTime as currentTimeSignal } from '../stores/motionSignals';
import { usePlaybackStore } from '../stores/usePlaybackStore';
import { isLocalPlaybackSong } from '../utils/appPlaybackGuards';
import { loadLocalSongAudio } from '../components/app/playback/source/songAudioSource';
import { makeSongCurrent } from '../components/app/playback/currentSong';

/**
 * How a start attempt ended. `superseded` is not a failure: a later start took the element while
 * this one was still reading its file, so the caller must not treat the song as unplayable.
 */
export type PlayStartResult = 'ok' | 'superseded' | 'failed' | 'needs-hifi';

export type LocalAudioController = {
    /** Loads the song's file and starts it, reporting why it did not start when it did not. */
    playSong: (song: SongResult, options?: { resumeAt?: number }) => Promise<PlayStartResult>;
    toggle: () => void;
    seek: (seconds: number) => void;
    setVolume: (volume: number) => void;
    stop: () => void;
};

type UseLocalAudioParams = {
    audioRef: RefObject<HTMLAudioElement | null>;
    /** The URL the element is playing from, for the bridges (recovery, automix) that also read it. */
    blobUrlRef?: RefObject<string | null>;
    onNotice?: (message: string) => void;
};

/**
 * Waits until React has written `src` on the deck for this URL. The deck attribute is rendered
 * from `audioSrc`, so publishing the source is enough - but the commit lands a frame or two later,
 * and starting playback before it would play whatever the element still had loaded. Returns false
 * when no commit arrives (a deck React is not rendering, e.g. a detached element), and the caller
 * falls back to writing the attribute itself.
 */
export const whenDeckCarriesSource = async (element: HTMLAudioElement, url: string): Promise<boolean> => {
    // Timers, not `requestAnimationFrame`: a minimised or occluded window pauses rAF, and waiting on
    // a frame that never comes would hang `playSong` with no audio and no error.
    const deadline = Date.now() + 600;
    while (Date.now() < deadline) {
        if (element.getAttribute('src') === url || element.currentSrc === url) return true;
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
    }
    if (element.getAttribute('src') === url || element.currentSrc === url) return true;
    element.src = url;
    return false;
};

/**
 * 开始播放，并确认元素真的在走。
 *
 * React 是 deck 的 `src` 属性的拥有者：`setAudioSrc()` 之后它会再 `setAttribute('src', <同一个 URL>)`
 * 一次，Chromium 因此重新选源，把已经在走的元素静默重置成 `paused`（`play()` 早已 resolve，
 * 所以不会 reject）。所以在头几帧里盯着 `paused`，被重置就再按一次。
 */
export const playDeckUntilRunning = async (element: HTMLAudioElement): Promise<void> => {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
            await element.play();
            lastError = null;
        } catch (caught) {
            lastError = caught;
            continue;
        }
        for (let tick = 0; tick < 3; tick += 1) {
            await new Promise<void>((resolve) => setTimeout(resolve, 16));
            if (element.paused) break;
            if (tick === 2) return;
        }
    }
    if (lastError) {
        throw lastError instanceof Error
            ? lastError
            : new Error(typeof lastError === 'string' ? lastError : 'Playback failed');
    }
    throw new DOMException('The deck was reset before playback started.', 'AbortError');
};

export const useLocalAudio = ({ audioRef, blobUrlRef: sharedBlobUrlRef, onNotice }: UseLocalAudioParams): LocalAudioController => {
    const setPlayerState = usePlaybackStore(state => state.setPlayerState);
    const setDuration = usePlaybackStore(state => state.setDuration);
    const ownBlobUrlRef = useRef<string | null>(null);
    // The app keeps its own slot for the URL; when it passes one, this hook owns the value in it.
    const blobUrlRef = sharedBlobUrlRef ?? ownBlobUrlRef;
    const loadIdRef = useRef(0);

    const retireBlobUrl = useCallback(() => {
        if (blobUrlRef.current) {
            URL.revokeObjectURL(blobUrlRef.current);
            blobUrlRef.current = null;
        }
    }, [blobUrlRef]);

    useEffect(() => retireBlobUrl, [retireBlobUrl]);

    const playSong = useCallback(async (song: SongResult, options?: { resumeAt?: number }): Promise<PlayStartResult> => {
        const element = audioRef.current;
        if (!element) return 'failed';
        if (!isLocalPlaybackSong(song)) {
            onNotice?.('Only files on disk can be played.');
            return 'failed';
        }

        const loadId = loadIdRef.current + 1;
        loadIdRef.current = loadId;

        const localSong = await getLocalSong(song.localRef.songId);
        // 读一首歌的记录期间，`stop()` 或下一次 `playSong` 可能已经接手：这时这一趟的结论
        // （「文件不在了」「是 HiFi 格式」「读不出来」）说的都是上一首歌，报出去就是错怪。
        if (loadIdRef.current !== loadId) return 'superseded';
        if (!localSong) {
            onNotice?.('That file is no longer in the library.');
            return 'failed';
        }
        // The element only decodes the formats Chromium ships. Handing it an APE or a DSF would end
        // in a codec error the listener cannot act on, so say what is really wrong instead.
        if (classifyAudioFile(localSong.fileName) === 'hifi-only') return 'needs-hifi';

        const loaded = await loadLocalSongAudio(localSong);
        // A later start (or `stop`) took the element while this one was reading; it is not this
        // song's fault, and its blob URL must go.
        if (loadIdRef.current !== loadId) {
            if (loaded) URL.revokeObjectURL(loaded.blobUrl);
            return 'superseded';
        }
        if (!loaded) {
            onNotice?.('That file could not be read. It may have moved.');
            return 'failed';
        }

        retireBlobUrl();
        blobUrlRef.current = loaded.blobUrl;
        makeSongCurrent(song);
        // The deck's `src` attribute belongs to React (see renderAudioDeck: it renders
        // `automix.deckSrc(deck)`, which is this very `audioSrc`). Writing the attribute here as
        // well makes Chromium run the resource-selection algorithm a second time, which aborts the
        // `play()` below with "interrupted by a new load request" and left every song on the Web
        // engine failing the moment the stem mixer forced the route over. Publish the source and let
        // the commit write it; only fall back to writing it ourselves if no commit arrives.
        usePlaybackStore.getState().setAudioSrc(loaded.blobUrl);
        await whenDeckCarriesSource(element, loaded.blobUrl);
        element.currentTime = Math.max(0, options?.resumeAt ?? 0);
        try {
            await playDeckUntilRunning(element);
            setPlayerState(PlayerState.PLAYING);
            return 'ok';
        } catch (error) {
            // 被后来的开始/停止打断时 `play()` 会以 AbortError 拒绝，这不是「系统拒绝播放」。
            if (loadIdRef.current !== loadId) return 'superseded';
            // 同一个源被重新选择一次（React 提交 `src`、恢复流程、设备重开）也会用 AbortError
            // 打断在途的 play()。源还在元素上就再按一次，别把一首好歌判成播不了然后跳下一首。
            if ((error as { name?: string } | null)?.name === 'AbortError') {
                try {
                    await element.play();
                    setPlayerState(PlayerState.PLAYING);
                    return 'ok';
                } catch {
                    // Fall through to the honest failure below.
                }
            }
            setPlayerState(PlayerState.PAUSED);
            onNotice?.('The system refused to start playback.');
            return 'failed';
        }
    }, [audioRef, blobUrlRef, onNotice, retireBlobUrl, setPlayerState]);

    const toggle = useCallback(() => {
        const element = audioRef.current;
        if (!element) return;
        if (element.paused) {
            void element.play().then(() => setPlayerState(PlayerState.PLAYING)).catch(() => undefined);
        } else {
            element.pause();
            setPlayerState(PlayerState.PAUSED);
        }
    }, [audioRef, setPlayerState]);

    const seek = useCallback((seconds: number) => {
        const element = audioRef.current;
        if (!element) return;
        const next = Math.min(Math.max(0, seconds), Number.isFinite(element.duration) ? element.duration : seconds);
        element.currentTime = next;
        currentTimeSignal.set(next);
    }, [audioRef]);

    const setVolume = useCallback((volume: number) => {
        const element = audioRef.current;
        if (!element) return;
        element.volume = Math.min(1, Math.max(0, volume));
    }, [audioRef]);

    const stop = useCallback(() => {
        // 让在途的 `playSong` 作废：它读完文件时会发现代际变了，于是只回收自己的 blob URL，
        // 不会把 src 设回来、把歌又播起来。少了这一行，`stop()` 之后几百毫秒歌声会自己回来。
        loadIdRef.current += 1;
        const element = audioRef.current;
        if (element) {
            element.pause();
            element.removeAttribute('src');
            element.load();
        }
        retireBlobUrl();
        usePlaybackStore.getState().setAudioSrc(null);
        setPlayerState(PlayerState.IDLE);
    }, [audioRef, retireBlobUrl, setPlayerState]);

    // Element events: position into the motion signal, duration/state into the store. A song that
    // reaches its end is the app's business, not this hook's: `App.tsx` listens for `ended` and moves
    // the queue on, so there is exactly one way forward from a finished song.
    useEffect(() => {
        const element = audioRef.current;
        if (!element) return undefined;

        const onTimeUpdate = () => currentTimeSignal.set(element.currentTime);
        const onLoaded = () => setDuration(Number.isFinite(element.duration) ? element.duration : 0);
        const onPlay = () => setPlayerState(PlayerState.PLAYING);
        const onPause = () => setPlayerState(PlayerState.PAUSED);

        element.addEventListener('timeupdate', onTimeUpdate);
        element.addEventListener('loadedmetadata', onLoaded);
        element.addEventListener('play', onPlay);
        element.addEventListener('pause', onPause);
        return () => {
            element.removeEventListener('timeupdate', onTimeUpdate);
            element.removeEventListener('loadedmetadata', onLoaded);
            element.removeEventListener('play', onPlay);
            element.removeEventListener('pause', onPause);
        };
    }, [audioRef, setDuration, setPlayerState]);

    return { playSong, toggle, seek, setVolume, stop };
};
