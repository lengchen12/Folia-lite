import type { HifiTrackSource } from '../../../../services/hifi/hifiPlayback';
import { ensureLocalSongCoverAsset, getAudioFromLocalSong, getFileFromLocalSong } from '../../../../services/localMusicService';
import { getLocalSong } from '../../../../services/db';
import { getPlaybackRepresentationForRevision } from '../../../../services/playbackRecovery/representationRegistry';
import { buildLocalSourceRevision } from '../../../../services/playbackRecovery/sourceRevision';
import type { LocalSong, SongResult } from '../../../../types';
import { isLocalPlaybackSong } from '../../../../utils/appPlaybackGuards';

// src/components/app/playback/source/songAudioSource.ts
//
// How a song gets the address its audio plays from, and what comes with that address.
// This build plays files on disk only, so there is one kind. Every route that starts or restores
// playback calls in here; what a route does around the address (queue, player state, status
// message, lyrics, theme, its checks whether it was overtaken) stays in the route.

/**
 * A local file: its audio behind a fresh blob URL, and its library record with the cover asset
 * made if it had none. null when the file cannot be read.
 * The caller owns `blobUrl`: it plays it, or hands it to `retireBlobUrl`.
 */
export const loadLocalSongAudio = async (localSong: LocalSong) => {
    const blobUrl = await getAudioFromLocalSong(localSong);
    if (!blobUrl) return null;
    const preparedSong = await ensureLocalSongCoverAsset(localSong);
    return {
        blobUrl,
        localSong: preparedSong,
        /**
         * The copy that took the place of this file's audio earlier in this session (a transcode of
         * a format the browser cannot play), if it was made from the file as it is now.
         */
        recoveredCopy: (songKey: string) => (
            getPlaybackRepresentationForRevision(songKey, buildLocalSourceRevision(preparedSong))
        ),
    };
};

/**
 * A local file for the HiFi route: the file itself, which mpv reads through the main process (it
 * cannot open a blob URL, so none is made), and its library record with the cover asset made if it
 * had none. null when the file cannot be read.
 */
export const loadLocalSongHifiSource = async (localSong: LocalSong) => {
    const file = await getFileFromLocalSong(localSong);
    if (!file) return null;
    const preparedSong = await ensureLocalSongCoverAsset(localSong);
    return { file, localSong: preparedSong };
};

/**
 * The HiFi source of a song waiting in the queue, for mpv to queue behind the song playing so that
 * it follows without a gap. null for a song whose file cannot be read.
 */
export const loadQueuedSongHifiSource = async (song: SongResult): Promise<HifiTrackSource | null> => {
    if (!isLocalPlaybackSong(song)) return null;
    const localSong = await getLocalSong(song.localRef.songId);
    const file = localSong ? await getFileFromLocalSong(localSong) : null;
    return localSong && file ? { kind: 'local', localSong, file } : null;
};
