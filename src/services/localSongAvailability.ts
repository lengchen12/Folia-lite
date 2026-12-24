import type { LocalSong } from '../types';

/**
 * 「这首还有没有对应的文件」的单一判断点。
 *
 * 老记录没有 `availability` 字段，等价于 `present`；不要把 `undefined` 当成第三种状态。
 * 曲库视图、播放、入队、统计都只该看见 `present` 的歌；扫描、歌单修补、备份这些需要
 * 「行还在但文件不在」的场景要用 `getLocalSongs({ includeMissing: true })` 或直接读
 * `readLocalLibrary()`。
 */
export const isLocalSongMissing = (song: LocalSong): boolean => song.availability === 'missing' || Boolean(song.mergedIntoId);

/** 合并后留下的隐藏行。它不再代表一首可播放/可恢复的歌。 */
export const isLocalSongMerged = (song: LocalSong): boolean => Boolean(song.mergedIntoId);

export const isLocalSongAvailable = (song: LocalSong): boolean => !isLocalSongMissing(song) && !song.mergedIntoId;

export const filterAvailableLocalSongs = (songs: readonly LocalSong[]): LocalSong[] =>
    songs.filter(isLocalSongAvailable);

/**
 * 用户自己点了「隐藏」的行。扫描器标的 `missing` 没有这个字段，所以它是区分
 * 「用户隐藏」与「文件暂时不在」的唯一依据——两者都是 `availability === 'missing'`，
 * 都会被 `getLocalSongs()` 滤掉。
 */
export const isLocalSongHiddenByUser = (song: LocalSong): boolean => song.hiddenByUser === true && !song.mergedIntoId;

/**
 * 把一份完整曲库行（`readLocalLibrary()` / `getLocalSongs({ includeMissing: true })`）拆成
 * 曲库看得见的那份和用户手动隐藏的 id。隐藏 id 的集合与隐藏管理页同源（只认 `hiddenByUser`），
 * 歌单头的「另有 N 首已隐藏」就该只数这些。
 */
export const splitLocalLibraryRows = (songs: readonly LocalSong[]): {
    songs: LocalSong[];
    hiddenSongIds: string[];
} => ({
    songs: filterAvailableLocalSongs(songs),
    hiddenSongIds: songs.filter(isLocalSongHiddenByUser).map(song => song.id),
});

/** 扫描发现文件回来、或用户取消隐藏时，把可用性字段清干净。 */
export const clearLocalSongMissingState = (song: LocalSong): void => {
    // 合并后的隐藏行永远不能因为“文件还在”而被扫描恢复成可见行。
    if (song.mergedIntoId) return;
    delete song.availability;
    delete song.missingDetectedAt;
    delete song.hiddenByUser;
};

/** 把一行标成 `missing`：保留行与全部数据，只改变它在曲库里的可见性。 */
export const markLocalSongMissing = (
    song: LocalSong,
    options: { hiddenByUser: boolean; now?: number },
): LocalSong => ({
    ...song,
    availability: 'missing',
    missingDetectedAt: song.missingDetectedAt ?? (options.now ?? Date.now()),
    ...(options.hiddenByUser ? { hiddenByUser: true } : {}),
});
