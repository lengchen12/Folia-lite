// src/services/songFacts/availability.ts
//
// Nothing in a local library is "unavailable" the way a platform's song is: a file either exists on
// disk or the row would not be there at all. `video` still marks a file whose audio came out of a
// video, because rows label that.

import type { SongResult, UnifiedSong } from '../../types';

export type SongAvailability = { state: 'playable' | 'unavailable' | 'unknown'; label?: string };
export type SongReplacement = { song: UnifiedSong; kind: 'same-song' | 'similar' } | null;

export const isSongUnavailable = (_song: SongResult | null | undefined): boolean => false;

// The tag a row shows beside a song's name. Local files are always playable, so the only tag left is
// the one saying the audio came from a video.
export const getSongTag = (song: SongResult, labels: { unavailable: string; video: string }): string => (
    song.isVideo ? labels.video : ''
);

export const askPlayedSong = (_song: SongResult): Promise<SongReplacement> => Promise.resolve(null);
