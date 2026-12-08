// src/utils/lyrics/localSongLyricInventory.ts
// 一首歌「同时存在哪些歌词来源」的**纯**判断，不读库、不解析。
//
// 为什么需要它：播放槽位（`localLyricsContent`）一次只能装一份歌词，而用户上传 / 工作台写库
// 会占住这个槽位。外挂文件仍然躺在音频旁边，所以扫描把它另外记进 `localSidecarLyricsContent`
// 镜像。歌词工作台第一步、元数据工作台的状态灯都用这里的判断，就不会再出现「上传之后外挂/
// 内嵌的灯一起灭掉」。
//
// 语义与优先级：
// - `sidecar` = 音频旁边那份外挂歌词文件（`.lrc`/`.vtt`/…）存在。镜像优先，老记录（没有镜像
//   字段）回落到 `localLyricsOrigin === 'sidecar'` 的播放槽位。
// - `system`  = 曲库/工作台写回的那份（`localLyricsOrigin === 'upload'`）。`origin` 缺失的老
//   记录只能按「槽位里有正文」算成 system，和元数据工作台的老口径一致。
// - `embedded` = 音频标签里的内嵌歌词。
// 三者互不排斥；播放用哪一份仍由 `selectLocalSongLyricsSource` 决定（upload > sidecar > embedded）。

import type { LocalSong } from '../../types';

export type LocalSongLyricInventoryKey = 'sidecar' | 'system' | 'embedded';

export type LocalSongLyricsFormat = NonNullable<LocalSong['localSidecarLyricsFormat']>;

export interface LocalSongLyricInventoryEntry {
    /** 存着的正文；首屏摘要行没有正文，这里可能是 undefined（标志位仍然算「有」）。 */
    content?: string;
    format?: LocalSongLyricsFormat;
    /** 只有播放槽位确实属于这份来源时才有译文正文。 */
    translation?: string;
}

export type LocalSongLyricInventory = Partial<Record<LocalSongLyricInventoryKey, LocalSongLyricInventoryEntry>>;

const hasText = (value: string | undefined): value is string => Boolean(value && value.trim());

/** 这首歌库里存着的外挂歌词（镜像优先，老记录回落到 sidecar 来源的槽位）。 */
const readSidecarLyrics = (song: LocalSong): LocalSongLyricInventoryEntry | undefined => {
    const playbackIsSidecar = song.localLyricsOrigin === 'sidecar';
    const content = song.localSidecarLyricsContent
        ?? (playbackIsSidecar ? song.localLyricsContent : undefined);
    const format = song.localSidecarLyricsFormat
        ?? (song.localSidecarLyricsContent === undefined && playbackIsSidecar ? song.localLyricsFormat : undefined);
    const present = song.hasLocalSidecarLyrics
        || song.localSidecarLyricsContent !== undefined
        || playbackIsSidecar;
    if (!present) return undefined;
    return {
        content,
        format,
        translation: playbackIsSidecar ? song.localTranslationLyricsContent : undefined,
    };
};

/** 曲库/工作台写回的那份歌词。`origin` 缺失的老记录按「槽位里有正文」认。 */
const readSystemLyrics = (song: LocalSong): LocalSongLyricInventoryEntry | undefined => {
    const legacyUnattributed = song.localLyricsOrigin === undefined && (song.hasLocalLyrics || hasText(song.localLyricsContent));
    const present = song.localLyricsOrigin === 'upload' || legacyUnattributed;
    if (!present) return undefined;
    return {
        content: song.localLyricsContent,
        format: song.localLyricsFormat,
        translation: song.localTranslationLyricsContent,
    };
};

/** 音频标签里的内嵌歌词。 */
const readEmbeddedLyrics = (song: LocalSong): LocalSongLyricInventoryEntry | undefined => {
    if (!song.hasEmbeddedLyrics && song.embeddedLyricsContent === undefined) return undefined;
    return {
        content: song.embeddedLyricsContent,
        translation: song.embeddedTranslationLyricsContent,
    };
};

export const readLocalSongLyricInventory = (song: LocalSong): LocalSongLyricInventory => {
    const inventory: LocalSongLyricInventory = {};
    const sidecar = readSidecarLyrics(song);
    if (sidecar) inventory.sidecar = sidecar;
    const system = readSystemLyrics(song);
    if (system) inventory.system = system;
    const embedded = readEmbeddedLyrics(song);
    if (embedded) inventory.embedded = embedded;
    return inventory;
};
