import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSong } from '@/types';
import { DISCOVER_UNFINISHED_WINDOW_MS } from '../../../src/services/discover/sections';

// src/services/discover/loadDiscover.ts 的行为契约：
// 随机探索页只做一次数据库读，把「曲库 + 窗口内的播放行 + 读的这一刻」一起带回来。
// 「换一批」用同一个 snapshot 重新抽，不再读库，所以 `now` 必须原样带回、两个读必须并行。
const mocks = vi.hoisted(() => ({
    getLocalSongs: vi.fn(),
    loadPlayEventsSince: vi.fn(),
}));

vi.mock('@/services/db', () => ({ getLocalSongs: mocks.getLocalSongs }));
vi.mock('@/services/history/historyStats', () => ({ loadPlayEventsSince: mocks.loadPlayEventsSince }));

const song = (id: string) => ({ id, title: `title-${id}` } as unknown as LocalSong);
const event = (id: string) => ({ id, songId: id, startedAt: 1 } as unknown as never);

const load = async () => {
    vi.resetModules();
    return import('@/services/discover/loadDiscover');
};

describe('reading the discovery inputs', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getLocalSongs.mockResolvedValue([]);
        mocks.loadPlayEventsSince.mockResolvedValue([]);
    });

    it('brings back the library, the play rows and the read moment unchanged', async () => {
        mocks.getLocalSongs.mockResolvedValue([song('a'), song('b')]);
        mocks.loadPlayEventsSince.mockResolvedValue([event('a')]);

        const { loadDiscoverData } = await load();
        const data = await loadDiscoverData({ now: 1_700_000_000_000 });

        expect(data.songs.map(entry => entry.id)).toEqual(['a', 'b']);
        expect(data.events).toHaveLength(1);
        expect(data.now).toBe(1_700_000_000_000);
    });

    it('asks for the unfinished window, not the whole history', async () => {
        const { loadDiscoverData } = await load();
        await loadDiscoverData({ now: 1_700_000_000_000 });

        expect(mocks.loadPlayEventsSince).toHaveBeenCalledWith(1_700_000_000_000 - DISCOVER_UNFINISHED_WINDOW_MS);
    });

    it('reads both tables at the same time', async () => {
        let songsRead = false;
        let eventsRead = false;
        mocks.getLocalSongs.mockImplementation(async () => { songsRead = true; return []; });
        mocks.loadPlayEventsSince.mockImplementation(async () => {
            // 串行实现的话，这里读到的 songsRead 还是 false。
            eventsRead = songsRead;
            return [];
        });

        const { loadDiscoverData } = await load();
        await loadDiscoverData({ now: 1 });

        expect(eventsRead).toBe(true);
    });

    it('passes a read failure through instead of returning half a snapshot', async () => {
        mocks.getLocalSongs.mockRejectedValue(new Error('IndexedDB is gone'));

        const { loadDiscoverData } = await load();

        await expect(loadDiscoverData({ now: 1 })).rejects.toThrow('IndexedDB is gone');
    });

    it('keeps the unfinished window at thirty days', () => {
        expect(DISCOVER_UNFINISHED_WINDOW_MS).toBe(30 * 24 * 60 * 60 * 1000);
    });
});
