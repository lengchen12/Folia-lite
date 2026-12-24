import type { SongResult } from '../types';
import { isLocalPlaybackSong } from '../utils/appPlaybackGuards';

// The player only re-resolves lyrics when the displayed song changes. Lyrics written from the
// workspace/library update flow change the DB record while leaving `currentSong` untouched, so the
// player kept displaying the previous sheet until the next track. Bind the local-library update
// event to a lyric refresh for the song that is actually on screen.
export const bindLyricsRefreshOnLibraryUpdate = (
    eventName: string,
    getShownSong: () => SongResult | null,
    refresh: (song: SongResult) => void | Promise<void>,
): (() => void) => {
    const onLibraryUpdated = () => {
        const song = getShownSong();
        if (!song || !isLocalPlaybackSong(song)) return;
        void refresh(song);
    };
    window.addEventListener(eventName, onLibraryUpdated);
    return () => window.removeEventListener(eventName, onLibraryUpdated);
};
