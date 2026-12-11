// src/library/core/collection/hiddenPlaylistMembers.ts
//
// 歌单头「另有 N 首已隐藏」只数用户自己隐藏的歌。
//
// 不在曲库可见快照里的成员有两种：用户点了「隐藏」的（`LocalSong.hiddenByUser`），和扫描器发现文件
// 找不到、标成 `missing` 的（拔盘、挪走一首歌）。隐藏管理页只列前者，所以两者不能在同一个差里数：
// 否则拔掉一首歌，歌单头说「另有 1 首已隐藏」，进隐藏管理却看不到它。

/**
 * 歌单里用户手动隐藏的成员数。
 *
 * @param songIds 歌单登记的全部 id（含用户隐藏与文件缺失的成员）
 * @param hiddenSongIds 用户手动隐藏的 id；来自 `splitLocalLibraryRows()`（services/localSongAvailability）
 */
export const countHiddenPlaylistMembers = (
    songIds: readonly string[],
    hiddenSongIds: ReadonlySet<string>,
): number => {
    let count = 0;
    for (const songId of songIds) {
        if (hiddenSongIds.has(songId)) count += 1;
    }
    return count;
};
