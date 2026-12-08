// src/player/playerCommands.ts
// The player is a single instance owned by App (usePlayerCore), but buttons that draw a queue or move
// the transport live far below it. Rather than pass callbacks down through every surface, the core
// registers itself here once, and the drawing code calls it. Queue contents, the loop mode and the
// shuffle flag stay readable and writable through the playback store; what is here is the handful of
// actions that need the real controller: start a queue, step the transport, and play/pause.

import type { SongResult } from '../types';

export type PlayerCommands = {
    playSong: (song: SongResult, queue?: SongResult[]) => void;
    /** Appends without interrupting what plays (songs that cannot play from disk are dropped). */
    enqueue: (songs: SongResult[], options?: { next?: boolean }) => void;
    next: () => void;
    previous: () => void;
    toggle: () => void;
    clear: () => void;
};

let commands: PlayerCommands | null = null;

export const setPlayerCommands = (next: PlayerCommands | null): void => {
    commands = next;
};

/** Starts a queue through the real player. No-op (returns false) before the core has mounted. */
export const playSongNow = (song: SongResult, queue?: SongResult[]): boolean => {
    if (!commands) return false;
    commands.playSong(song, queue);
    return true;
};

/** Appends songs to the queue without interrupting what is playing. */
export const appendToPlayQueue = (songs: SongResult[], options?: { next?: boolean }): boolean => {
    if (!commands) return false;
    commands.enqueue(songs, options);
    return true;
};

/** Advances the queue the way the next button does, starting whatever it lands on. */
export const goToNextSong = (): boolean => {
    if (!commands) return false;
    commands.next();
    return true;
};

/** Steps back: past the third second this means "back to the start of this one". */
export const goToPreviousSong = (): boolean => {
    if (!commands) return false;
    commands.previous();
    return true;
};

/** Empties the queue and stops the sound, the same way the queue panel's clear button does. */
export const clearPlaybackQueue = (): boolean => {
    if (!commands) return false;
    commands.clear();
    return true;
};

/** Play/pause on whichever engine owns the sound, loading a pending song first if needed. */
export const togglePlayback = (): boolean => {
    if (!commands) return false;
    commands.toggle();
    return true;
};
