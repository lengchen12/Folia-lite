/**
 * Where a row's audio file stands. Missing means "not found this round", not "removed": the row,
 * its id and every reference to it (playlists, ratings, play history, lyric caches) stay.
 *
 * This is the line between the two removal layers: the scan only marks a row `missing`, and the
 * explicit "remove from library" action deletes the row (see `services/localMusicService.ts`).
 */
export type LocalSongAvailability = 'present' | 'missing';

export interface LocalSongAvailabilityFlags {
    /**
     * 文件这一轮在不在。缺省等价于 `present`：老记录没有这个字段，不迁移。
     *
     * 这是「暂时缺席」与「真的移除」的分界：扫描找不到文件只把这一行标成 `missing`，
     * 歌单成员、评分、播放历史都留着；「从曲库移除」才删行（见 localMusicService）。
     */
    availability?: LocalSongAvailability;
    /** 第一次发现文件不在的时间（只在 `missing` 时有意义）。 */
    missingDetectedAt?: number;
    /** 这次 `missing` 是用户主动隐藏的，不是扫描发现的缺席：文件回来也不自动显示。 */
    hiddenByUser?: boolean;
}
