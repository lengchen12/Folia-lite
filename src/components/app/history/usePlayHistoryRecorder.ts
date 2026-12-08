import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { SongResult } from '../../../types';
import { getPlaybackSongKey } from '../../../utils/appPlaybackGuards';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { getObservedMedia, type ObservedMedia } from '../../../services/hifi/hifiMediaShim';
import {
    PLAY_THRESHOLD_MS,
    currentListen,
    localHistorySongIdOf,
    noteHeard,
    noteListenEnd,
    noteListenStart,
    noteSeek,
} from '../../../services/history/playTracker';

// src/components/app/history/usePlayHistoryRecorder.ts
// The one place that knows how much of a song really sounded, on either playback route: the
// element's own position on the Web route, the HiFi media shim's on mpv. Everything the history
// is made of hangs off it (`services/history/playTracker.ts`), rather than a second reader of the
// same element - two readers would disagree by a frame and disagree about what a listen is.
//
// M3-02e: this hook used to write a second, 30-day record into localStorage as well. The tables
// outlive it, the explore wall now reads them, and the old record is only ever read once to carry
// its day counts over (`services/history/historyBackfill.ts`), so the double write is gone.

/** A step of the playing position larger than this is a seek, not sound. */
const MAX_STEP_SECONDS = 2;
/** The length taken for a song whose own is not known. */
export const USUAL_SONG_SECONDS = 4 * 60;
// A position this close to the top, after the song had already been heard, is the song being
// played again - not the same listen carrying on.
const RESTART_SECONDS = 1;

type UsePlayHistoryRecorderParams = {
    audioRef: RefObject<HTMLAudioElement | null>;
    currentSong: SongResult | null;
    /** Changes when automix hands playback to the other deck, so the listener follows it. */
    activeDeck: string;
};

/**
 * Follows the position of whatever is sounding and hands every step that was really heard, in
 * seconds, to `onSound`. Paused time and seeks add nothing. Returns what stops the following.
 */
export const whenHeard = (
    audio: ObservedMedia,
    onSound: (stepSeconds: number) => void,
): (() => void) => {
    let last = audio.currentTime || 0;
    function handleTimeUpdate() {
        const now = audio.currentTime || 0;
        const step = now - last;
        last = now;
        // A position that stands still, runs backwards or jumps is not sound: the first two are a
        // pause or a rewind, the last a seek.
        if (audio.paused || step <= 0 || step > MAX_STEP_SECONDS) return;
        onSound(step);
    }
    audio.addEventListener('timeupdate', handleTimeUpdate);
    return () => audio.removeEventListener('timeupdate', handleTimeUpdate);
};

// The length of the song in seconds: that of what is sounding where the element knows it, else
// what the catalogue says, else the usual one. Never less than twice what makes a song played: a
// listening is not due before the song is played, nor at every step for a length that is wrong.
const lengthOf = (audio: ObservedMedia, song: SongResult | null): number => {
    const sounding = audio.duration;
    const catalogued = Number(song?.durationMs) / 1000;
    const length = Number.isFinite(sounding) && sounding > 0 ? sounding
        : Number.isFinite(catalogued) && catalogued > 0 ? catalogued : USUAL_SONG_SECONDS;
    return Math.max(length, 2 * (PLAY_THRESHOLD_MS / 1000));
};

export const usePlayHistoryRecorder = ({ audioRef, currentSong, activeDeck }: UsePlayHistoryRecorderParams): void => {
    // The song as it is when it has been heard: its details may be filled in while it plays, and
    // each time the app holds another object for the same song.
    const song = useRef(currentSong);
    song.current = currentSong;
    const songKey = currentSong ? getPlaybackSongKey(currentSong) : null;
    // On the HiFi route the song sounds through mpv, and its position is the HiFi media shim's.
    const playbackRoute = usePlaybackStore(state => state.playbackRoute);
    // The song the history is counting, so a change of song ends that listen here rather than in the
    // tracker: this hook is what knows a song ended and what came after it.
    const lastHistorySongId = useRef<string | null>(null);

    useEffect(() => {
        const audio = getObservedMedia(audioRef.current);
        if (!audio || !songKey) return undefined;
        // The history follows the song, not the deck or the route: both change mid-song without the
        // listen being over, and `noteListenStart` continues the one already counted for this song.
        const songId = localHistorySongIdOf(song.current);
        if (songId !== null) {
            if (lastHistorySongId.current !== null && lastHistorySongId.current !== songId) {
                void noteListenEnd(audio.ended ? 'ended' : 'replaced');
            }
            lastHistorySongId.current = songId;
        }
        // It starts counting at the first sound, not when the song was loaded: a song queued and left
        // paused has not been listened to, and its `startedAt` must be the moment it began.
        const sounded = (step: number): void => {
            if (currentListen() === null) {
                noteListenStart(song.current, lengthOf(audio, song.current) * 1000, Date.now() - Math.round(step * 1000));
            }
            noteHeard(step);
        };
        // Playing the same song a second time is a second listen: the element is loaded with its
        // file again, and that is what tells the two apart from one listen still running.
        const endIfWatching = (): void => {
            if (currentListen() === null) return;
            // The song keeps its name here: what ended is the listening, not the song, and the
            // effect still has to end the next one under the same id when the song really changes.
            void noteListenEnd('replaced');
        };
        const onSeeked = (): void => {
            noteSeek();
            // Dragging back to the top of a song already heard is the same thing as starting it
            // again, and `whenHeard` would otherwise keep adding to the listen it belongs to.
            const open = currentListen();
            if (open !== null && open.heardMs >= PLAY_THRESHOLD_MS && (audio.currentTime || 0) <= RESTART_SECONDS) {
                endIfWatching();
            }
        };
        const onEnded = (): void => {
            void noteListenEnd('ended');
            lastHistorySongId.current = null;
        };
        // Electron closes the window without running effect cleanups, so a listen in progress is
        // written from the page's own last moment.
        const onLeaving = (): void => {
            void noteListenEnd('quit');
        };
        audio.addEventListener('seeked', onSeeked);
        audio.addEventListener('loadstart', endIfWatching);
        audio.addEventListener('ended', onEnded);
        // The page's own last moment exists only where there is a page; the hook is also rendered
        // in tests that have no document.
        const leaving = typeof window !== 'undefined';
        if (leaving) window.addEventListener('pagehide', onLeaving);
        const stopHeard = whenHeard(audio, sounded);
        return () => {
            stopHeard();
            audio.removeEventListener('seeked', onSeeked);
            audio.removeEventListener('loadstart', endIfWatching);
            audio.removeEventListener('ended', onEnded);
            if (leaving) window.removeEventListener('pagehide', onLeaving);
            // A cleanup is not the song ending: the effect is torn down for another deck or another
            // route too, and the listen it was counting is still the same one. It stays open for the
            // effect that follows - `noteHeard` keeps adding to it, and the end is written by the
            // element's own `ended`/`loadstart` or by the page's last moment.
            if (audio.ended) {
                void noteListenEnd('ended');
                lastHistorySongId.current = null;
            }
        };
        // `activeDeck`: `audioRef` names another element after an automix swap; `playbackRoute`: the
        // HiFi media shim stands in for the deck.
    }, [audioRef, activeDeck, playbackRoute, songKey]);
};
