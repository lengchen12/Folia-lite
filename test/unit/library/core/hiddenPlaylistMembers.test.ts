import { describe, expect, it } from 'vitest';
import type { LocalSong } from '@/types';
import { countHiddenPlaylistMembers } from '@/library/core/collection/hiddenPlaylistMembers';
import { splitLocalLibraryRows } from '@/services/localSongAvailability';

// test/unit/library/core/hiddenPlaylistMembers.test.ts
//
// 「另有 N 首已隐藏」只数用户自己点了隐藏的成员。不在可见快照里的还有一类：扫描器发现文件找不到、
// 标成 missing 的歌（拔盘 / 挪走）。隐藏管理页看不到它们，所以它们不该进这个数。

const song = (id: string, patch: Partial<LocalSong> = {}): LocalSong => ({
    id,
    title: `Title ${id}`,
    folderName: 'Music',
    fileName: `${id}.mp3`,
    addedAt: 1,
    ...patch,
} as LocalSong);

/** 曲库里正常可见的一行。 */
const visibleSong = (id: string) => song(id);

/** 用户点了「隐藏」：markLocalSongMissing(song, { hiddenByUser: true })。 */
const hiddenByUserSong = (id: string) => song(id, { availability: 'missing', missingDetectedAt: 2, hiddenByUser: true });

/** 扫描器标的文件缺失：没有 hiddenByUser。 */
const missingSong = (id: string) => song(id, { availability: 'missing', missingDetectedAt: 3 });

/** 与 GridViewOverlayHost 同一条路：整表行 → 隐藏 id → 与歌单 id 求交。 */
const countFor = (rows: LocalSong[], playlistSongIds: string[]): number => {
    const { hiddenSongIds } = splitLocalLibraryRows(rows);
    return countHiddenPlaylistMembers(playlistSongIds, new Set(hiddenSongIds));
};

describe('countHiddenPlaylistMembers', () => {
    it('keeps user-hidden members apart from missing ones when both are missing from the library', () => {
        const rows = [visibleSong('a'), hiddenByUserSong('b'), missingSong('c')];

        expect(countFor(rows, ['a', 'b', 'c'])).toBe(1);
    });

    it('does not count a member whose file is merely missing', () => {
        const rows = [visibleSong('a'), missingSong('c')];

        expect(countFor(rows, ['a', 'c'])).toBe(0);
    });

    it('counts only the hidden ones when hidden and missing members overlap in one playlist', () => {
        const rows = [
            visibleSong('a'),
            hiddenByUserSong('b'),
            missingSong('c'),
            hiddenByUserSong('d'),
            missingSong('e'),
        ];

        expect(countFor(rows, ['a', 'b', 'c', 'd', 'e'])).toBe(2);
    });

    it('counts nothing when every member is visible', () => {
        expect(countFor([visibleSong('a'), visibleSong('b')], ['a', 'b'])).toBe(0);
    });

    it('ignores hidden songs that are not in this playlist', () => {
        const rows = [visibleSong('a'), hiddenByUserSong('elsewhere')];

        expect(countFor(rows, ['a'])).toBe(0);
    });

    it('splits the library rows the way the visible snapshot is built', () => {
        const split = splitLocalLibraryRows([visibleSong('a'), hiddenByUserSong('b'), missingSong('c')]);

        // 可见快照与 getLocalSongs() 一致：missing 的行（含用户隐藏的）都不在里面。
        expect(split.songs.map(item => item.id)).toEqual(['a']);
        // 隐藏 id 只认 hiddenByUser；扫描器标的 missing 不在里面。
        expect(split.hiddenSongIds).toEqual(['b']);
    });
});
