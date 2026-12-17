// src/player/useQueue.ts
//
// The queue: which songs are in it, which one plays, and which one comes next.
//
// This is the whole of "playback routing" left in a player with one source. It reads and writes the
// existing playback store instead of keeping a second copy of the queue, so the panels that already
// render the queue keep working while the old controllers are removed.

import { useCallback, useMemo, useRef, useState } from 'react';
import type { SongResult } from '../types';
import { usePlaybackStore } from '../stores/usePlaybackStore';
import { setQueueSource } from '../stores/usePlaybackStore';
import { useAudioSettingsStore } from '../stores/useAudioSettingsStore';
import { makeSongCurrent } from '../components/app/playback/currentSong';
import { isLocalPlaybackSong } from '../utils/appPlaybackGuards';
import {
    currentIndex,
    identityOrder,
    isShuffleMode,
    reorderForQueue,
    reshuffleAround,
    stepBackwardManual,
    stepForwardManual,
    stepForwardMode,
    type PlayCursor,
    type PlayMode,
} from './sequencing';

export type QueueController = {
    queue: SongResult[];
    playingIndex: number | null;
    mode: PlayMode;
    /** Replaces the queue and starts the song at `index` (or `song`'s own position). */
    play: (song: SongResult, queue?: SongResult[]) => void;
    /** Appends without interrupting what plays. Songs that cannot play from disk are dropped. */
    enqueue: (songs: SongResult[], options?: { next?: boolean }) => void;
    /** The next press: always walks the order, whatever the mode says about finishing songs. */
    next: () => SongResult | null;
    /** The song a "next" press would start, without moving the cursor or the current song. */
    peekNext: () => SongResult | null;
    /**
     * Steps the cursor on the way a finished song does, reporting what the queue decided: the song to
     * start (which may be the same one under the single-song modes), or `ended` when nothing follows.
     */
    advance: () => { song: SongResult | null; ended: boolean };
    previous: () => SongResult | null;
    remove: (songKey: string) => void;
    move: (from: number, to: number) => void;
    clear: () => void;
    /** Switching modes keeps the queue array untouched, and the playing song in place. */
    setMode: (mode: PlayMode) => void;
    /** Nothing follows any more: empties the queue so a mode that drew it goes dark. */
    finish: () => void;
};

const keyOf = (song: SongResult): string => (
    isLocalPlaybackSong(song) ? `local:${song.localRef.songId}` : String(song.id)
);

export const useQueue = (): QueueController => {
    const queue = usePlaybackStore(state => state.playQueue);
    const currentSong = usePlaybackStore(state => state.currentSong);
    const setPlayQueue = usePlaybackStore(state => state.setPlayQueue);

    const [mode, setModeState] = useState<PlayMode>(() => (
        useAudioSettingsStore.getState().playMode
    ));
    const cursorRef = useRef<PlayCursor>({ order: [], position: 0 });

    const playingIndex = useMemo(() => {
        if (!currentSong) return null;
        const key = keyOf(currentSong);
        const at = queue.findIndex(song => keyOf(song) === key);
        return at >= 0 ? at : null;
    }, [queue, currentSong]);

    const syncCursor = useCallback((nextQueue: SongResult[], playing: number | null, shuffle: boolean) => {
        cursorRef.current = reorderForQueue(cursorRef.current, nextQueue.length, playing, shuffle);
    }, []);

    /**
     * Re-aim the cursor after the queue array changed shape (add, remove, drag).
     *
     * The playing index passed to `syncCursor` has to be the one in the *new* array: `playingIndex`
     * comes from the store and still describes the old array, so after a drag it can point at a
     * different song — and then "next" walks off the wrong place, which is what a listener sees as
     * "I dragged a song and it played the one I did not expect".
     */
    const syncCursorToQueue = useCallback((nextQueue: SongResult[], fallback: number | null = null) => {
        const key = currentSong ? keyOf(currentSong) : null;
        const at = key ? nextQueue.findIndex(song => keyOf(song) === key) : -1;
        // Removing the song that is playing leaves no key to find: stay where it was in the list
        // rather than jumping to the top, so "next" still walks forward from the same place.
        syncCursor(nextQueue, at >= 0 ? at : fallback, isShuffleMode(mode));
    }, [currentSong, mode, syncCursor]);

    const play = useCallback((song: SongResult, nextQueue?: SongResult[]) => {
        if (!isLocalPlaybackSong(song)) return;
        const target = nextQueue ?? queue;
        const at = target.findIndex(entry => keyOf(entry) === keyOf(song));
        const withSong = at >= 0 ? target : [...target, song];
        // A queue handed in here is one the listener chose, so whatever mode drew the previous one
        // stops owning the queue. Without this the old source stayed attached and the save gate in
        // `usePlayerCore` treated every later song as part of a machine draw: the restored song
        // froze at the last one played before the mode.
        if (nextQueue) setQueueSource(null);
        setPlayQueue(withSong);
        makeSongCurrent(song);
        cursorRef.current = isShuffleMode(mode)
            ? reshuffleAround(withSong.length, at >= 0 ? at : withSong.length - 1)
            : { order: identityOrder(withSong.length), position: Math.max(0, at) };
    }, [mode, queue, setPlayQueue]);

    const enqueue = useCallback((songs: SongResult[], options?: { next?: boolean }) => {
        const playable = songs.filter(isLocalPlaybackSong);
        if (playable.length === 0) return;
        const nextQueue = options?.next && playingIndex !== null
            ? [...queue.slice(0, playingIndex + 1), ...playable, ...queue.slice(playingIndex + 1)]
            : [...queue, ...playable];
        setPlayQueue(nextQueue);
        syncCursorToQueue(nextQueue);
    }, [playingIndex, queue, setPlayQueue, syncCursorToQueue]);

    const moveTo = useCallback((result: ReturnType<typeof stepForwardManual>): SongResult | null => {
        cursorRef.current = result.cursor;
        const at = currentIndex(result.cursor);
        return at === null ? null : queue[at] ?? null;
    }, [queue]);

    const advance = useCallback(() => {
        if (cursorRef.current.order.length !== queue.length) {
            syncCursor(queue, playingIndex, isShuffleMode(mode));
        }
        const result = stepForwardMode(cursorRef.current, mode);
        cursorRef.current = result.cursor;
        if (result.ended) return { song: null, ended: true };
        const at = currentIndex(result.cursor);
        const song = at === null ? null : queue[at] ?? null;
        if (song) makeSongCurrent(song);
        return { song, ended: false };
    }, [mode, playingIndex, queue, syncCursor]);

    const next = useCallback(() => {
        if (cursorRef.current.order.length !== queue.length) {
            syncCursor(queue, playingIndex, isShuffleMode(mode));
        }
        const song = moveTo(stepForwardManual(cursorRef.current, mode));
        if (song) makeSongCurrent(song);
        return song;
    }, [mode, moveTo, playingIndex, queue, syncCursor]);

    const peekNext = useCallback(() => {
        const cursor = cursorRef.current.order.length !== queue.length
            ? reorderForQueue(cursorRef.current, queue.length, playingIndex, isShuffleMode(mode))
            : cursorRef.current;
        const result = stepForwardManual(cursor, mode);
        if (result.ended) return null;
        const at = currentIndex(result.cursor);
        return at === null ? null : queue[at] ?? null;
    }, [mode, playingIndex, queue]);

    const previous = useCallback(() => {
        if (cursorRef.current.order.length !== queue.length) {
            syncCursor(queue, playingIndex, isShuffleMode(mode));
        }
        const song = moveTo(stepBackwardManual(cursorRef.current, mode));
        if (song) makeSongCurrent(song);
        return song;
    }, [mode, moveTo, playingIndex, queue, syncCursor]);

    const finish = useCallback(() => {
        // The queue ran out with a stopping mode: empty it, so the mode that drew it goes dark and
        // the next launch restores nothing.
        setPlayQueue([]);
        setQueueSource(null);
        makeSongCurrent(null);
    }, [setPlayQueue]);

    const remove = useCallback((songKey: string) => {
        const nextQueue = queue.filter(song => keyOf(song) !== songKey);
        setPlayQueue(nextQueue);
        syncCursorToQueue(nextQueue, playingIndex);
    }, [playingIndex, queue, setPlayQueue, syncCursorToQueue]);

    const move = useCallback((from: number, to: number) => {
        if (from === to || from < 0 || to < 0 || from >= queue.length || to >= queue.length) return;
        const nextQueue = [...queue];
        const [moved] = nextQueue.splice(from, 1);
        nextQueue.splice(to, 0, moved);
        setPlayQueue(nextQueue);
        syncCursorToQueue(nextQueue);
    }, [queue, setPlayQueue, syncCursorToQueue]);

    const clear = useCallback(() => {
        setPlayQueue([]);
        cursorRef.current = { order: [], position: 0 };
    }, [setPlayQueue]);

    const setMode = useCallback((nextMode: PlayMode) => {
        setModeState(nextMode);
        // The queue array is left exactly as it is: only the order it is walked in changes, and the
        // song that plays keeps playing.
        const anchor = playingIndex ?? 0;
        cursorRef.current = isShuffleMode(nextMode)
            ? reshuffleAround(queue.length, playingIndex)
            : { order: identityOrder(queue.length), position: Math.max(0, anchor) };
    }, [playingIndex, queue.length]);

    return {
        queue,
        playingIndex,
        mode,
        play,
        enqueue,
        next,
        peekNext,
        advance,
        previous,
        remove,
        move,
        clear,
        setMode,
        finish,
    };
};
