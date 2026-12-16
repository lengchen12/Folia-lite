import type { LocalSong } from '../types';

// src/services/localSongSummary.ts
// 歌词正文是重载荷：首屏列表只拿剥掉正文的摘要（local_music_summaries 表里存的就是这份副本），
// 正文按曲用 readLocalSong / getLocalSong 读。任何「把摘要当整行写回」都会把正文擦掉而标志位还留着，
// 兜底在 localSongRepository.preserveStoredLyricPayloads。

export const stripSongPayloads = (song: LocalSong): LocalSong => {
    const light = { ...song };
    delete light.localLyricsContent;
    delete light.localSidecarLyricsContent;
    delete light.localTranslationLyricsContent;
    delete light.embeddedLyricsContent;
    delete light.embeddedTranslationLyricsContent;
    // 旧版嵌在行里的封面 Blob 同样不该进摘要（后台迁移从 local_music 原行读它）。
    delete (light as LocalSong & { embeddedCover?: unknown }).embeddedCover;
    return light;
};
