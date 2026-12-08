import { removeFromCache, saveToCache } from '../../../services/db';
import type { SongResult, UnifiedSong } from '../../../types';
import { normalizePlaybackSongSource } from '../../../utils/appPlaybackGuards';

// src/components/app/playback/persistPlaybackCache.ts

const sanitizePlaybackSong = (song: SongResult): SongResult => {
    const unified = normalizePlaybackSongSource(song) as UnifiedSong & { localData?: { id?: string } };
    const localSongId = unified.localRef?.songId || unified.localData?.id;
    if (!localSongId) return unified;
    const { localData: _legacyLocalData, ...snapshot } = unified;
    return { ...snapshot, isLocal: true, localRef: { songId: localSongId } } as UnifiedSong;
};

// Persists local playback as a lightweight songId reference.
export const persistPlaybackCache = async (song: SongResult | null, queue: SongResult[]) => {
    if (!song) {
        return;
    }

    const sanitizedSong = sanitizePlaybackSong(song);
    const sanitizedQueue = queue.map(sanitizePlaybackSong);
    await Promise.all([
        saveToCache('last_song', sanitizedSong),
        saveToCache('last_queue', sanitizedQueue),
    ]);
};

/**
 * The queue worth remembering beside this song. A queue the listener built is saved whole; a queue
 * a mode drew is forgotten on exit by design, so what is saved for it is the song alone — enough for
 * the next launch to show the right card and a queue of one, instead of resurrecting a draw that
 * was never meant to outlive the session. The song itself is always saved: a cold start should show
 * what was playing, whichever queue it came out of.
 */
export const rememberedQueue = (
    song: SongResult,
    queue: SongResult[],
    ownsQueue: boolean,
): SongResult[] => (ownsQueue ? queue : [song]);

// Forgets the saved song and queue, so the next launch restores nothing: the player was emptied.
export const forgetPlaybackCache = async () => {
    await Promise.all([
        removeFromCache('last_song'),
        removeFromCache('last_queue'),
    ]);
};
