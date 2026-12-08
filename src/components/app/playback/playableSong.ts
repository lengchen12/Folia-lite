import type { SongResult } from '../../../types';
import { isLocalPlaybackSong } from '../../../utils/appPlaybackGuards';
// src/components/app/playback/playableSong.ts
// The two "can this track be played" checks. They stay two functions because callers reach for them
// by name; in this build both answer yes for a file on disk and no for anything else.

/** The queue's check, for stepping past tracks that cannot play. */
export const isQueueSongPlayable = (song: SongResult): boolean => isLocalPlaybackSong(song);

/** The session restore's check, for what is kept of the stored last song and queue. */
export const isRestoredSongPlayable = (song: SongResult): boolean => isLocalPlaybackSong(song);
