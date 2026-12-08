import { applyMatchedMetadata } from './localLibraryCatalogService';

// src/services/localSongMatchSelectionService.ts
// 离线版只剩一件事：把某首歌标记（或取消标记）为纯音乐。
// 纯音乐标记复用已有的「在线判定为纯音乐」：播放时歌词为空、isPureMusic、导出跳过、自动匹配跳过都现成。

/**
 * 只改纯音乐标记，元数据、封面与其他歌词选择都不动。
 *
 * lyricsSource 钉在 online，否则按优先级会改用本地 / 内嵌歌词；hasManualLyricSelection 防止旧记录
 * 刷新逻辑重新匹配。取消标记则回到自动：下次播放照常找本地歌词。
 */
export const setLocalSongPureMusicMark = async (songId: string, marked: boolean): Promise<void> => {
    const songPatch = marked
        ? {
            markedPureMusic: true,
            matchedIsPureMusic: true,
            matchedLyrics: undefined,
            matchedLyricsSongId: undefined,
            matchedLyricsSource: undefined,
            matchedLyricsProviderPlatform: undefined,
            lyricsSource: 'online' as const,
            hasManualLyricSelection: true,
        }
        : {
            markedPureMusic: undefined,
            matchedIsPureMusic: undefined,
            lyricsSource: undefined,
            hasManualLyricSelection: false,
        };
    await applyMatchedMetadata(songId, {}, { songPatch });
};
