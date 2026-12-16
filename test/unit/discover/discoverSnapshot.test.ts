import { beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/discover/discoverSnapshot.test.ts
// 探索墙首屏快照：按歌单落在 api_cache（discover_wall_v1_<playlist>），只认同歌单、同 nonce、同一天的
// 内容；读完发现过期就删掉，读库出错时安静地当没有。

vi.mock('../../../src/services/repositories/cacheRepository', () => ({
    putCacheEntry: vi.fn(),
    readCacheEntry: vi.fn(),
    removeCacheEntry: vi.fn(),
}));

import {
    putCacheEntry,
    readCacheEntry,
    removeCacheEntry,
} from '../../../src/services/repositories/cacheRepository';
import { saveDiscoverSnapshot, readDiscoverSnapshot, type DiscoverSnapshot } from '../../../src/services/discover/discoverSnapshot';
import { dayKeyOf } from '../../../src/services/discover/seededDraw';
import type { DiscoverSection, SmartPlaylistId } from '../../../src/types/localDiscover';

const put = vi.mocked(putCacheEntry);
const read = vi.mocked(readCacheEntry);
const remove = vi.mocked(removeCacheEntry);

const NOW = Date.UTC(2026, 11, 16, 10, 0, 0);
const TODAY = dayKeyOf(NOW);
const YESTERDAY = dayKeyOf(NOW - 24 * 60 * 60 * 1000);
const KEY = 'discover_wall_v1_familiar';

const sections: DiscoverSection[] = [
    {
        id: 'discover-familiar-recent',
        titleKey: 'home.discoverFamiliarRecent',
        songs: [],
    },
];

const snapshot = (overrides: Partial<DiscoverSnapshot> = {}): DiscoverSnapshot => ({
    version: 1,
    playlist: 'familiar',
    nonce: 0,
    day: TODAY,
    savedAt: NOW - 1000,
    sections,
    ...overrides,
});

const playlist = (id: SmartPlaylistId) => id;

beforeEach(() => {
    vi.clearAllMocks();
    put.mockResolvedValue(undefined);
    remove.mockResolvedValue(undefined);
});

describe('saveDiscoverSnapshot', () => {
    it('writes the v1 envelope under the playlist key with today and the save time', async () => {
        vi.spyOn(Date, 'now').mockReturnValue(NOW);
        await saveDiscoverSnapshot({ playlist: 'familiar', nonce: 2, day: TODAY, sections });
        expect(put).toHaveBeenCalledTimes(1);
        expect(put).toHaveBeenCalledWith(KEY, {
            version: 1,
            savedAt: NOW,
            playlist: 'familiar',
            nonce: 2,
            day: TODAY,
            sections,
        });
    });

    it('keys each smart playlist separately', async () => {
        await saveDiscoverSnapshot({ playlist: 'loved', nonce: 0, day: TODAY, sections });
        expect(put).toHaveBeenCalledWith('discover_wall_v1_loved', expect.objectContaining({ playlist: 'loved' }));
    });
});

describe('readDiscoverSnapshot', () => {
    it('returns the snapshot when playlist, nonce and day all match', async () => {
        read.mockResolvedValue(snapshot());
        await expect(readDiscoverSnapshot('familiar', { nonce: 0, now: NOW })).resolves.toEqual(snapshot());
        expect(remove).not.toHaveBeenCalled();
    });

    it('returns null without touching the cache when nothing was saved', async () => {
        read.mockResolvedValue(undefined);
        await expect(readDiscoverSnapshot('familiar', { nonce: 0, now: NOW })).resolves.toBeNull();
        expect(remove).not.toHaveBeenCalled();
    });

    it('returns null quietly when the cache read throws', async () => {
        read.mockRejectedValue(new Error('database closed'));
        await expect(readDiscoverSnapshot('familiar', { nonce: 0, now: NOW })).resolves.toBeNull();
        expect(remove).not.toHaveBeenCalled();
    });

    it.each([
        ['an unknown version', snapshot({ version: 2 as unknown as 1 })],
        ['another playlist under this key', snapshot({ playlist: playlist('loved') })],
        ['another nonce', snapshot({ nonce: 8 })],
        ['a snapshot from yesterday', snapshot({ day: YESTERDAY })],
        ['sections that are not an array', snapshot({ sections: 'broken' as unknown as DiscoverSection[] })],
    ])('drops %s and removes the stale entry', async (_label, stale) => {
        read.mockResolvedValue(stale);
        await expect(readDiscoverSnapshot('familiar', { nonce: 0, now: NOW })).resolves.toBeNull();
        expect(remove).toHaveBeenCalledWith(KEY);
    });

    it('still returns null when removing the stale entry fails', async () => {
        read.mockResolvedValue(snapshot({ nonce: 9 }));
        remove.mockRejectedValue(new Error('disk full'));
        await expect(readDiscoverSnapshot('familiar', { nonce: 0, now: NOW })).resolves.toBeNull();
        expect(remove).toHaveBeenCalledWith(KEY);
    });
});
