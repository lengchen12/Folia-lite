import type { SongResult } from '../../types';
import { getLocalSong, saveLocalSong } from '../db';
import { isLocalPlaybackSong } from '../../utils/appPlaybackGuards';
import { applyUploadedLocalLyrics } from '../../utils/lyrics/localLyricsUpload';

// src/services/lyrics/generatedLyrics.ts
// 把「机器生成的一份歌词文本」存进曲库，供逐字歌词（M3-04）与听写草稿（M3-23）共用。
//
// 为什么不落到用户目录：Folia 没有「写歌词侧车文件」的通道（electron/preload.cjs 只有读取），
// 而 AGENTS.md 禁止改用户文件。生成的 `.fia` 文本进 local_music 的 localLyricsContent
// （localLyricsOrigin='upload'），播放链本来就按内容嗅探 `.fia`（LocalFileLyricAdapter），
// 所以不需要文件名/扩展名也能读回来。导出成真文件仍然走原来的歌词导出对话框。
//
// 失败一律是不写：库里原来那份歌词还在，播放不受影响。

/** The file name the generated document would have if it were exported: the panel hands it to the player. */
export const generatedLyricsFileName = (song: SongResult): string => {
    const base = song.name.trim().replace(/[\\/:*?"<>|]/g, '_') || 'lyrics';
    return `${base}.fia`;
};

/**
 * Stores generated `.fia` text on the song's library record (localLyricsContent), which is the only
 * lyric store Folia owns. Returns false when the song is not local (nothing to write into).
 */
export const saveGeneratedLyrics = async (song: SongResult, fia: string): Promise<boolean> => {
    if (!isLocalPlaybackSong(song)) return false;
    const localSong = await getLocalSong(song.localRef.songId);
    if (!localSong) return false;
    await saveLocalSong(applyUploadedLocalLyrics(localSong, {
        content: fia,
        isTranslation: false,
        fileName: generatedLyricsFileName(song),
    }));
    return true;
};
