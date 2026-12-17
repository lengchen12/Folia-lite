import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSong, SongResult } from '@/types';
import {
    cancelPrefetchedSongSource,
    prefetchSongSource,
    prefetchedSongSourceId,
    takePrefetchedSongSource,
} from '@/player/songSourcePrefetch';

const mocks = vi.hoisted(() => ({
    getLocalSong: vi.fn(),
    loadLocalSongAudio: vi.fn(),
    playback: { playbackRoute: 'web' as 'web' | 'hifi' },
}));

vi.mock('@/services/db', () => ({ getLocalSong: mocks.getLocalSong }));
vi.mock('@/components/app/playback/source/songAudioSource', () => ({
    loadLocalSongAudio: mocks.loadLocalSongAudio,
}));
vi.mock('@/stores/usePlaybackStore', () => ({
    usePlaybackStore: { getState: () => mocks.playback },
}));

const songOf = (songId: string): SongResult => ({
    id: songId,
    name: songId,
    isLocal: true,
    localRef: { songId },
} as unknown as SongResult);

const localSongOf = (songId: string, fileName = `${songId}.mp3`): LocalSong => ({
    id: songId,
    fileName,
} as unknown as LocalSong);

const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
};

const revokeObjectURL = vi.fn();

beforeEach(() => {
    // Module state (the one-slot prefetch) outlives a test: drop whatever an earlier test left behind.
    cancelPrefetchedSongSource();
    vi.clearAllMocks();
    mocks.playback.playbackRoute = 'web';
    (URL as unknown as { revokeObjectURL: (url: string) => void }).revokeObjectURL = revokeObjectURL;
    revokeObjectURL.mockClear();
});

describe('songSourcePrefetch', () => {
    it('gives the prefetched source back to the start that takes it', async () => {
        const song = songOf('s1');
        const localSong = localSongOf('s1');
        mocks.getLocalSong.mockResolvedValue(localSong);
        mocks.loadLocalSongAudio.mockResolvedValue({ localSong, blobUrl: 'blob:prefetched' });

        prefetchSongSource(song);
        const taken = takePrefetchedSongSource(song);
        expect(taken).not.toBeNull();
        await expect(taken?.localSong).resolves.toBe(localSong);
        await expect(taken?.loaded).resolves.toEqual({ localSong, blobUrl: 'blob:prefetched' });
        expect(mocks.getLocalSong).toHaveBeenCalledTimes(1);
        expect(mocks.loadLocalSongAudio).toHaveBeenCalledTimes(1);
        expect(prefetchedSongSourceId()).toBeNull();
        expect(revokeObjectURL).not.toHaveBeenCalled();
    });

    it('does not hand another song\u2019s prefetch to the wrong start', async () => {
        const song = songOf('s1');
        const localSong = localSongOf('s1');
        mocks.getLocalSong.mockResolvedValue(localSong);
        mocks.loadLocalSongAudio.mockResolvedValue({ localSong, blobUrl: 'blob:s1' });

        prefetchSongSource(song);
        expect(takePrefetchedSongSource(songOf('s2'))).toBeNull();
        expect(prefetchedSongSourceId()).toBe('s1');
    });

    it('revokes a prefetch that is cancelled after it settled', async () => {
        const song = songOf('s1');
        const localSong = localSongOf('s1');
        mocks.getLocalSong.mockResolvedValue(localSong);
        mocks.loadLocalSongAudio.mockResolvedValue({ localSong, blobUrl: 'blob:s1' });

        prefetchSongSource(song);
        await vi.waitFor(() => expect(mocks.loadLocalSongAudio).toHaveBeenCalledTimes(1));
        // Let the `.then` that settles the slot run.
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        cancelPrefetchedSongSource();
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:s1');
        expect(prefetchedSongSourceId()).toBeNull();
    });

    it('revokes a prefetch that is cancelled while the file is still being read', async () => {
        const song = songOf('s1');
        const localSong = localSongOf('s1');
        const read = deferred<{ localSong: LocalSong; blobUrl: string } | null>();
        mocks.getLocalSong.mockResolvedValue(localSong);
        mocks.loadLocalSongAudio.mockReturnValue(read.promise);

        prefetchSongSource(song);
        await vi.waitFor(() => expect(mocks.loadLocalSongAudio).toHaveBeenCalledTimes(1));
        cancelPrefetchedSongSource();
        read.resolve({ localSong, blobUrl: 'blob:late' });
        await vi.waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:late'));
        expect(prefetchedSongSourceId()).toBeNull();
    });

    it('replaces an older target and revokes the URL it had made', async () => {
        const first = songOf('s1');
        const second = songOf('s2');
        const localFirst = localSongOf('s1');
        const localSecond = localSongOf('s2');
        mocks.getLocalSong.mockImplementation(async (songId: string) => (songId === 's1' ? localFirst : localSecond));
        mocks.loadLocalSongAudio.mockImplementation(async (localSong: LocalSong) => ({
            localSong,
            blobUrl: `blob:${localSong.id}`,
        }));

        prefetchSongSource(first);
        await vi.waitFor(() => expect(mocks.loadLocalSongAudio).toHaveBeenCalledTimes(1));
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        prefetchSongSource(second);
        await vi.waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:s1'));
        await vi.waitFor(() => expect(mocks.loadLocalSongAudio).toHaveBeenCalledTimes(2));
        expect(prefetchedSongSourceId()).toBe('s2');
    });

    it('does not prefetch on the HiFi route', async () => {
        mocks.playback.playbackRoute = 'hifi';
        prefetchSongSource(songOf('s1'));
        await Promise.resolve();
        expect(mocks.getLocalSong).not.toHaveBeenCalled();
        expect(mocks.loadLocalSongAudio).not.toHaveBeenCalled();
    });

    it('skips a file only the HiFi engine can decode', async () => {
        const song = songOf('s1');
        const localSong = localSongOf('s1', 's1.ape');
        mocks.getLocalSong.mockResolvedValue(localSong);

        prefetchSongSource(song);
        const taken = takePrefetchedSongSource(song);
        await expect(taken?.loaded).resolves.toBeNull();
        expect(mocks.loadLocalSongAudio).not.toHaveBeenCalled();
    });

    it('resolves null instead of throwing when the library record cannot be read', async () => {
        const song = songOf('s1');
        mocks.getLocalSong.mockRejectedValue(new Error('idb down'));

        prefetchSongSource(song);
        const taken = takePrefetchedSongSource(song);
        await expect(taken?.localSong).resolves.toBeNull();
        await expect(taken?.loaded).resolves.toBeNull();
    });
});
