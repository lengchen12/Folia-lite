import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocalSongPureMusicMark } from '@/services/localSongMatchSelectionService';

// test/unit/localLibrary/localSongMatchSelectionService.test.ts
// 离线版只剩纯音乐标记这一条写库路径：它只动标记，别的字段一概不碰。

const mocks = vi.hoisted(() => ({
    applyMatchedMetadata: vi.fn(),
}));

vi.mock('@/services/localLibraryCatalogService', () => ({
    applyMatchedMetadata: mocks.applyMatchedMetadata,
}));

describe('setLocalSongPureMusicMark', () => {
    beforeEach(() => {
        mocks.applyMatchedMetadata.mockReset();
        mocks.applyMatchedMetadata.mockResolvedValue(undefined);
    });

    it('marks a song as pure music and pins the lyric source away from files', async () => {
        await setLocalSongPureMusicMark('song-1', true);

        expect(mocks.applyMatchedMetadata).toHaveBeenCalledTimes(1);
        const [songId, metadata, options] = mocks.applyMatchedMetadata.mock.calls[0];
        expect(songId).toBe('song-1');
        expect(metadata).toEqual({});
        expect(options.songPatch).toMatchObject({
            markedPureMusic: true,
            matchedIsPureMusic: true,
            lyricsSource: 'online',
            hasManualLyricSelection: true,
        });
        expect(options.songPatch.matchedLyrics).toBeUndefined();
        expect(options.songPatch.matchedLyricsSongId).toBeUndefined();
    });

    it('clearing the mark hands the song back to automatic matching', async () => {
        await setLocalSongPureMusicMark('song-2', false);

        const [, , options] = mocks.applyMatchedMetadata.mock.calls[0];
        expect(options.songPatch).toEqual({
            markedPureMusic: undefined,
            matchedIsPureMusic: undefined,
            lyricsSource: undefined,
            hasManualLyricSelection: false,
        });
    });
});
