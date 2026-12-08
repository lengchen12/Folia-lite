// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalPlaylist, LocalSong } from '@/types';

// src/services/localFavorites.ts 的行为契约：
// 它是一份模块级快照 + window 事件，给列表、悬浮队列、播放器三处共用。
// 三件容易写坏的事：没有收藏歌单时不要顺手建一个；同一张唱片的两份记录（旧 id 与新 id）
// 都要显示成已喜爱；切换是先点亮再写盘，写盘失败要退回去。
const mocks = vi.hoisted(() => ({
    getLocalSongs: vi.fn(),
    getLocalPlaylists: vi.fn(),
    addSongIdsToLocalPlaylist: vi.fn(),
    removeSongsFromLocalPlaylist: vi.fn(),
    getFavoriteLocalPlaylist: vi.fn(),
    buildCanonicalLocalSongIdIndex: vi.fn(),
}));

vi.mock('@/services/db', () => ({ getLocalSongs: mocks.getLocalSongs }));
vi.mock('@/services/taste/affinityStore', () => ({
    recordRatingChange: () => Promise.resolve({ ok: true }),
}));
vi.mock('@/services/localPlaylistService', () => ({
    getLocalPlaylists: mocks.getLocalPlaylists,
    buildCanonicalLocalSongIdIndex: mocks.buildCanonicalLocalSongIdIndex,
    addSongIdsToLocalPlaylist: mocks.addSongIdsToLocalPlaylist,
    removeSongsFromLocalPlaylist: mocks.removeSongsFromLocalPlaylist,
    getFavoriteLocalPlaylist: mocks.getFavoriteLocalPlaylist,
}));

const song = (id: string) => ({ id, title: `title-${id}`, filePath: `/music/${id}.mp3`, folderName: 'f' } as unknown as LocalSong);
const favoritePlaylist = (songIds: string[]): LocalPlaylist =>
    ({ id: 'favorite', name: 'Favorites', kind: 'favorite', songIds } as unknown as LocalPlaylist);

const loadService = async () => {
    vi.resetModules();
    return import('@/services/localFavorites');
};

describe('the favorites snapshot', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getLocalSongs.mockResolvedValue([]);
        mocks.getLocalPlaylists.mockResolvedValue([]);
        mocks.buildCanonicalLocalSongIdIndex.mockReturnValue(new Map());
        mocks.addSongIdsToLocalPlaylist.mockResolvedValue(null);
        mocks.removeSongsFromLocalPlaylist.mockResolvedValue(null);
        mocks.getFavoriteLocalPlaylist.mockResolvedValue(favoritePlaylist([]));
    });

    it('starts out believing nothing is liked, without reading anything', async () => {
        const favorites = await loadService();
        expect(favorites.readLocalFavorites().liked.size).toBe(0);
        expect(favorites.readLocalFavorites().songs.size).toBe(0);
        expect(mocks.getLocalSongs).not.toHaveBeenCalled();
    });

    it('keeps the library, and likes nothing, when there is no favorite playlist yet', async () => {
        mocks.getLocalSongs.mockResolvedValue([song('a'), song('b')]);

        const favorites = await loadService();
        await favorites.refreshLocalFavorites();

        expect([...favorites.readLocalFavorites().liked]).toEqual([]);
        expect([...favorites.readLocalFavorites().songs.keys()]).toEqual(['a', 'b']);
        // 只是看一眼红心不该建出「我喜欢」：没有任何写盘。
        expect(mocks.addSongIdsToLocalPlaylist).not.toHaveBeenCalled();
    });

    it('likes both records of the same song, canonical id and the one in the list', async () => {
        mocks.getLocalSongs.mockResolvedValue([song('old-a'), song('new-a')]);
        mocks.getLocalPlaylists.mockResolvedValue([favoritePlaylist(['new-a'])]);
        mocks.buildCanonicalLocalSongIdIndex.mockReturnValue(new Map([['old-a', 'new-a'], ['new-a', 'new-a']]));

        const favorites = await loadService();
        await favorites.refreshLocalFavorites();

        expect(favorites.readLocalFavorites().liked.has('new-a')).toBe(true);
        expect(favorites.readLocalFavorites().liked.has('old-a')).toBe(true);
    });

    it('reads the library only once when two callers ask at the same time', async () => {
        mocks.getLocalSongs.mockResolvedValue([song('a')]);

        const favorites = await loadService();
        const first = favorites.refreshLocalFavorites();
        const second = favorites.refreshLocalFavorites();
        await Promise.all([first, second]);

        expect(first).toBe(second);
        expect(mocks.getLocalSongs).toHaveBeenCalledTimes(1);
        // 一次 refresh 会读一次歌单；启动时那次归一（normalizeSongRatings）自己再读一次，属预期。
        expect(mocks.getLocalPlaylists.mock.calls.length).toBeLessThanOrEqual(2);
    });

    it('tells subscribers every time the snapshot changes', async () => {
        mocks.getLocalSongs.mockResolvedValue([song('a')]);

        const favorites = await loadService();
        const heard: number[] = [];
        favorites.subscribeLocalFavorites(() => heard.push(heard.length + 1));
        await favorites.refreshLocalFavorites();
        await favorites.refreshLocalFavorites();

        expect(heard.length).toBe(2);
    });

    it('lights the heart before the write is done, then broadcasts once it lands', async () => {
        mocks.getLocalSongs.mockResolvedValue([song('a')]);
        let finishWrite = () => {};
        mocks.addSongIdsToLocalPlaylist.mockReturnValue(new Promise(resolve => { finishWrite = () => resolve(null); }));

        const favorites = await loadService();
        await favorites.refreshLocalFavorites();
        const broadcast = vi.fn();
        window.addEventListener(favorites.LOCAL_FAVORITES_CHANGED, broadcast);

        const toggling = favorites.toggleLocalFavorite('a');
        expect(favorites.readLocalFavorites().liked.has('a')).toBe(true);
        expect(broadcast).not.toHaveBeenCalled();

        finishWrite();
        await toggling;

        expect(broadcast).toHaveBeenCalledTimes(1);
        expect(mocks.addSongIdsToLocalPlaylist).toHaveBeenCalledWith('favorite', ['a']);
        window.removeEventListener(favorites.LOCAL_FAVORITES_CHANGED, broadcast);
    });

    // 2026-11-25 记的缺陷：乐观更新先 publish，catch 里又 `publish(snapshot)`——那时
    // snapshot 已经是点亮的那版，回滚是空操作。2026-12-04 改成先留 `beforeWrite`、失败
    // publish 它；这条从 it.fails 转成正式回归用例。
    it('puts the heart back and keeps the error when the write fails', async () => {
        mocks.getLocalSongs.mockResolvedValue([song('a')]);
        // 上一条用例成功点亮过 5 心，这里清掉「上次档位」的粘性，才能走到 add 抛错这条。
        window.localStorage.clear();
        mocks.addSongIdsToLocalPlaylist.mockRejectedValue(new Error('disk full'));
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

        const favorites = await loadService();
        await favorites.refreshLocalFavorites();
        await favorites.toggleLocalFavorite('a');

        expect(favorites.readLocalFavorites().liked.has('a')).toBe(false);
        expect(logged).toHaveBeenCalled();
        logged.mockRestore();
    });

    it('does nothing for a song the library does not have', async () => {
        const favorites = await loadService();
        await favorites.refreshLocalFavorites();

        await favorites.toggleLocalFavorite('not-in-the-library');

        expect(mocks.addSongIdsToLocalPlaylist).not.toHaveBeenCalled();
        expect(favorites.readLocalFavorites().liked.size).toBe(0);
    });

    it('toggles back off for a song that was already liked', async () => {
        mocks.getLocalSongs.mockResolvedValue([song('a'), song('b')]);
        mocks.getLocalPlaylists.mockResolvedValue([favoritePlaylist(['a'])]);
        mocks.buildCanonicalLocalSongIdIndex.mockReturnValue(new Map());

        const favorites = await loadService();
        await favorites.refreshLocalFavorites();
        expect(favorites.readLocalFavorites().liked.has('a')).toBe(true);

        await favorites.toggleLocalFavorite('a');

        expect(favorites.readLocalFavorites().liked.has('a')).toBe(false);
        expect(favorites.readLocalFavorites().ratings.has('a')).toBe(false);
        expect(mocks.removeSongsFromLocalPlaylist).toHaveBeenCalledWith('favorite', ['a']);
    });
});
