import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCachedCoverUrl, hasCachedCover, replaceCachedCover, saveCoverBlob } from '@/services/coverCache';
import { getFromCache, removeFromCache, saveToCache } from '@/services/db';
import { readCoverAsset, removeCoverAsset, writeCoverAsset } from '@/services/binaryAssetStore';

// 封面缓存只认本机已有的字节：没有网络请求，也没有「取不到就退回远端 URL」这条退路。

vi.mock('@/services/db', () => ({
    getFromCache: vi.fn(),
    removeFromCache: vi.fn(),
    saveToCache: vi.fn(),
}));
vi.mock('@/services/binaryAssetStore', () => ({
    clearCoverAssets: vi.fn(),
    getCoverAssetUsage: vi.fn(),
    readCoverAsset: vi.fn(),
    removeCoverAsset: vi.fn(),
    writeCoverAsset: vi.fn(),
}));

const descriptor = {
    backend: 'opfs' as const,
    mimeType: 'image/png',
    size: 5,
    updatedAt: 1,
};

describe('coverCache', () => {
    const getFromCacheMock = vi.mocked(getFromCache);
    const saveToCacheMock = vi.mocked(saveToCache);
    const removeFromCacheMock = vi.mocked(removeFromCache);
    const readCoverAssetMock = vi.mocked(readCoverAsset);
    const removeCoverAssetMock = vi.mocked(removeCoverAsset);
    const writeCoverAssetMock = vi.mocked(writeCoverAsset);
    const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL');

    beforeEach(() => {
        getFromCacheMock.mockReset();
        saveToCacheMock.mockReset();
        removeFromCacheMock.mockReset();
        readCoverAssetMock.mockReset().mockResolvedValue(null);
        removeCoverAssetMock.mockReset();
        writeCoverAssetMock.mockReset().mockResolvedValue(null);
        createObjectUrlSpy.mockReset();
        createObjectUrlSpy.mockReturnValue('blob:cached-cover');
    });

    it('mints a blob URL for a cover stored as a raw blob', async () => {
        const blob = new Blob(['cover']);
        getFromCacheMock.mockResolvedValueOnce(blob);

        await expect(getCachedCoverUrl('cover_1')).resolves.toBe('blob:cached-cover');
        expect(getFromCacheMock).toHaveBeenCalledWith('cover_1');
    });

    it('reads the asset store when the cache holds a descriptor', async () => {
        const blob = new Blob(['cover']);
        getFromCacheMock.mockResolvedValueOnce(descriptor);
        readCoverAssetMock.mockResolvedValueOnce(blob);

        await expect(getCachedCoverUrl('cover_2')).resolves.toBe('blob:cached-cover');
        expect(readCoverAssetMock).toHaveBeenCalledWith('cover_2', 'image/png');
    });

    it('answers null and forgets entries whose bytes are gone', async () => {
        getFromCacheMock.mockResolvedValueOnce(descriptor);

        await expect(getCachedCoverUrl('cover_3')).resolves.toBeNull();
        expect(removeFromCacheMock).toHaveBeenCalledWith('cover_3');
    });

    it('drops a cache entry of the wrong shape instead of guessing', async () => {
        getFromCacheMock.mockResolvedValueOnce({ nope: true });

        await expect(getCachedCoverUrl('cover_4')).resolves.toBeNull();
        expect(removeFromCacheMock).toHaveBeenCalledWith('cover_4');
        expect(removeCoverAssetMock).toHaveBeenCalledWith('cover_4');
    });

    it('tells existence apart from readability without minting a URL', async () => {
        getFromCacheMock.mockResolvedValueOnce(descriptor);
        await expect(hasCachedCover('cover_5')).resolves.toBe(true);

        getFromCacheMock.mockResolvedValueOnce(null);
        await expect(hasCachedCover('cover_6')).resolves.toBe(false);
    });

    it('stores cover bytes in the asset store and falls back to the cache table', async () => {
        const blob = new Blob(['cover']);
        writeCoverAssetMock.mockResolvedValueOnce(descriptor);
        await saveCoverBlob('cover_7', blob);
        expect(saveToCacheMock).toHaveBeenCalledWith('cover_7', descriptor);

        saveToCacheMock.mockClear();
        await saveCoverBlob('cover_8', blob);
        expect(saveToCacheMock).toHaveBeenCalledWith('cover_8', blob);
    });

    it('replaces a cached cover byte for byte', async () => {
        const blob = new Blob(['cover']);
        writeCoverAssetMock.mockResolvedValueOnce(descriptor);

        await expect(replaceCachedCover('cover_local_1', blob)).resolves.toBe(true);
        expect(removeFromCacheMock).toHaveBeenCalledWith('cover_local_1');
        expect(writeCoverAssetMock).toHaveBeenCalledWith('cover_local_1', blob);
        expect(saveToCacheMock).toHaveBeenCalledWith('cover_local_1', descriptor);
    });
});
