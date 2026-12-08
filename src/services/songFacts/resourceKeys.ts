// src/services/songFacts/resourceKeys.ts
//
// The keys derived files are cached under. With one source left there is no per-platform variant to
// carry: the key is the kind plus the playback key, which is what a local song has always produced.

import type { SongResult } from '../../types';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';

export type SongResourceKind = 'audio' | 'lyric' | 'cover' | 'replayGain';

export const getSongResourceCacheKey = (kind: SongResourceKind, song: SongResult): string => (
    `${kind}_${getPlaybackSongKey(song)}`
);

/** Keys written by builds that still cached platform songs. Nothing reads them any more. */
export const getLegacySongResourceCacheKeys = (
    _kind: SongResourceKind,
    _song: SongResult,
): string[] => [];
