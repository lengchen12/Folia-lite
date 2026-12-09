import { getLocalSong } from '../db';
import { publishLyricsStatus, useLyricsStatusStore } from '../../stores/useLyricsStatusStore';
import { resolveLocalSongLyrics } from '../../utils/lyrics/localSongLyrics';

// src/services/lyrics/lyricsStatusRefresh.ts
// 「我刚把这首歌的歌词换掉了」之后，让悬浮播放器上的角标立刻改口。
//
// 角标只在播放核解析完一首歌时发布（`usePlayerCore`），写入歌词不经过那条路——于是刚覆盖完
// 的歌要等下一首才变。这里提供一个只对「当前正在播的那首」生效的刷新：别的歌不解析，避免
// 批量写入时把整库重算一遍。

/** Re-resolve the playing song's sheet when `songId` is the one the badge is showing. */
export const refreshLyricsStatusIfPlaying = async (songId: string): Promise<void> => {
    const playing = useLyricsStatusStore.getState().songId;
    if (playing !== songId) return;
    const song = await getLocalSong(songId);
    if (!song) return;
    try {
        const resolved = await resolveLocalSongLyrics(song, 'local');
        publishLyricsStatus(songId, resolved.status);
    } catch (error) {
        if (import.meta.env.DEV) console.warn('[Lyrics] could not refresh the status badge', error);
    }
};
