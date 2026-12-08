import type { LocalSong } from '../../types';
import { resolveExplicitFileTimedLyricFormat } from './formatDetection';

// src/utils/lyrics/localLyricsUpload.ts
// Builds the local-song record written when a user uploads a lyric file from the panel.

export interface LocalLyricsUpload {
    content: string;
    isTranslation: boolean;
    fileName?: string;
}

export const applyUploadedLocalLyrics = (localSong: LocalSong, upload: LocalLyricsUpload): LocalSong => {
    const updatedLocalSong = { ...localSong };
    if (upload.isTranslation) {
        updatedLocalSong.hasLocalTranslationLyrics = true;
        updatedLocalSong.localTranslationLyricsContent = upload.content;
        updatedLocalSong.localTranslationLyricsOrigin = 'upload';
    } else {
        // 上传只换播放槽位。外挂文件还躺在音频旁边，扫描时已经把它记进镜像；给老记录
        // （没有镜像字段、上传前也没重扫过）补一次镜像，否则「上传」会把外挂身份永久抹掉，
        // 歌词工作台第一步就只剩「系统」亮。
        if (
            localSong.localLyricsOrigin === 'sidecar'
            && localSong.localLyricsContent !== undefined
            && localSong.localSidecarLyricsContent === undefined
        ) {
            updatedLocalSong.hasLocalSidecarLyrics = true;
            updatedLocalSong.localSidecarLyricsContent = localSong.localLyricsContent;
            updatedLocalSong.localSidecarLyricsFormat = localSong.localLyricsFormat;
        }
        updatedLocalSong.hasLocalLyrics = true;
        updatedLocalSong.localLyricsContent = upload.content;
        updatedLocalSong.localLyricsFormat = resolveExplicitFileTimedLyricFormat(upload.fileName);
        updatedLocalSong.localLyricsOrigin = 'upload';
        // 写库时刻：元数据工作台据此判断「之后内嵌/外挂又变过，逐字稿可能过期」。
        updatedLocalSong.localLyricsIngestedAt = Date.now();
    }

    // Uploading a file is an explicit request to play that file. A record still pinned to 'online'
    // or 'embedded' by an earlier source switch would keep rendering the previous lyrics, so the
    // upload would look like it did nothing.
    if (updatedLocalSong.hasLocalLyrics) {
        updatedLocalSong.lyricsSource = 'local';
    }

    return updatedLocalSong;
};
