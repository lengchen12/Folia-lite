import { beforeEach, describe, expect, it, vi } from 'vitest';
import { persistPlaybackCache, rememberedQueue } from '@/components/app/playback/persistPlaybackCache';
import { saveToCache } from '@/services/db';
import type { SongResult } from '@/types';

// test/unit/cache/persistPlaybackCache.test.ts

vi.mock('@/services/db', () => ({
    saveToCache: vi.fn(),
}));

const song = (id: number, name: string, patch: Partial<SongResult> = {}): SongResult => ({
    id,
    name,
    artists: [],
    album: { id: 1, name: 'Album' },
    durationMs: 1000,
    ...patch,
});

describe('persistPlaybackCache', () => {
    beforeEach(() => {
        vi.mocked(saveToCache).mockReset();
        vi.mocked(saveToCache).mockResolvedValue(undefined);
    });

    it('persists a mixed-source queue without discarding local or Navidrome entries', async () => {
        const netease = song(1, 'NetEase');
        const local = song(-1, 'Local', {
            isLocal: true,
            localRef: { songId: 'local-1' },
        } as Partial<SongResult>);
        const navidrome = song(-1, 'Navidrome', {
            isNavidrome: true,
            navidromeData: {
                id: 'navi-1',
                streamUrl: 'https://example.com/navi-1',
                albumId: 'album-1',
                artistId: 'artist-1',
                path: 'navi-1.flac',
                suffix: 'flac',
            },
        } as Partial<SongResult>);

        await persistPlaybackCache(local, [netease, local, navidrome]);

        expect(saveToCache).toHaveBeenCalledWith('last_queue', [
            expect.objectContaining(netease),
            expect.objectContaining({
                isLocal: true,
                localRef: { songId: 'local-1' },
            }),
            expect.objectContaining(navidrome),
        ]);
    });
});

describe('rememberedQueue', () => {
    it('saves the whole queue when the listener built it', () => {
        const first = song(1, 'First');
        const second = song(2, 'Second');

        expect(rememberedQueue(first, [first, second], true)).toEqual([first, second]);
    });

    it('saves only the song when a mode drew the queue', () => {
        const first = song(1, 'First');
        const second = song(2, 'Second');

        // A draw is forgotten on exit by design: the card is worth restoring, the queue is not.
        expect(rememberedQueue(second, [first, second], false)).toEqual([second]);
    });

    it('leaves an empty queue empty, and still keeps the song for a draw', () => {
        const only = song(7, 'Only');

        expect(rememberedQueue(only, [], true)).toEqual([]);
        expect(rememberedQueue(only, [], false)).toEqual([only]);
    });
});
