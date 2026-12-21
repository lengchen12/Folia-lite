import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpectrumFramesHeader } from '@/services/spectrum/spectrumClient';

// test/unit/audio-workspace/requestSongSpectrum.test.ts
// C3: one shared request path for the shadow strip — in-flight de-duplication, a small completed
// cache, forced retry and status-store bookkeeping. The bridge and local database are mocked.

const mockGetLocalSong = vi.hoisted(() => vi.fn());
const mockGetFile = vi.hoisted(() => vi.fn());
const mockEnsure = vi.hoisted(() => vi.fn());
const mockLoad = vi.hoisted(() => vi.fn());

vi.mock('../../../src/services/db', () => ({ getLocalSong: mockGetLocalSong }));
vi.mock('../../../src/services/localMusicService', () => ({ getFileFromLocalSong: mockGetFile }));
vi.mock('../../../src/services/spectrum/spectrumClient', () => ({
    ensureSpectrumFromFile: mockEnsure,
    loadSpectrum: mockLoad,
}));

import {
    cachedSongSpectrum,
    forgetCachedSongSpectrum,
    requestSongSpectrum,
} from '../../../src/services/spectrum/requestSongSpectrum';
import { resetSpectrumStatus, useSpectrumStatusStore } from '../../../src/services/spectrum/spectrumStatusStore';

const header = (frameCount: number = 2): SpectrumFramesHeader => ({
    version: 5,
    sampleRate: 44100,
    fftSize: 4096,
    hop: 735,
    bandCount: 64,
    frameRate: 60,
    aggregateCount: 5,
    barCount: 72,
    frameCount,
    durationMs: frameCount * 16,
});

const makeSong = (songId: string) => ({ id: `row-${songId}`, localRef: { songId }, name: 'S', durationMs: 1000 }) as never;
const localSong = (songId: string) => ({ id: songId, filePath: `C:/m/${songId}.flac`, fileSize: 123, duration: 1000 });

const frames = new Uint8Array(2 * 141);
const key = 'a'.repeat(40);

function installReadyBridge() {
    mockGetLocalSong.mockImplementation(async (songId: string) => localSong(songId));
    mockGetFile.mockResolvedValue({ name: 'f', size: 10 } as never);
    mockEnsure.mockResolvedValue({ status: 'ready', cached: false, key, bytes: frames.length, header: header() });
    mockLoad.mockResolvedValue({ status: 'ready', key, header: header(), frames });
}

afterEach(() => {
    resetSpectrumStatus();
    forgetCachedSongSpectrum('s1');
    forgetCachedSongSpectrum('s2');
    forgetCachedSongSpectrum('s3');
    vi.clearAllMocks();
});

describe('requestSongSpectrum', () => {
    it('fails without a local song id and never touches the bridge', async () => {
        const result = await requestSongSpectrum({ id: 'x', name: 'X', durationMs: 1 } as never);
        expect(result).toEqual({ status: 'failed', reason: 'no-file' });
        expect(mockEnsure).not.toHaveBeenCalled();
    });

    it('stages, ensures, loads, remembers the strip and marks the status store ready', async () => {
        installReadyBridge();
        const result = await requestSongSpectrum(makeSong('s1'));
        expect(result.status).toBe('ready');
        expect(mockEnsure).toHaveBeenCalledTimes(1);
        expect(mockEnsure.mock.calls[0][0]).toEqual({
            songId: 's1',
            fileSignature: 'C:/m/s1.flac:123',
            durationMs: 1000,
        });
        expect(cachedSongSpectrum('s1')).toEqual({ key, header: header(), frames });
        expect(useSpectrumStatusStore.getState()).toMatchObject({ phase: 'ready', songId: 's1', progress: 1, reason: null });
    });

    it('shares one in-flight promise between concurrent callers and serves the cached copy after', async () => {
        installReadyBridge();
        let release: (value: unknown) => void = () => {};
        const gate = new Promise(resolve => {
            release = resolve;
        });
        mockEnsure.mockImplementation(async () => {
            await gate;
            return { status: 'ready', cached: false, key, bytes: frames.length, header: header() };
        });
        const first = requestSongSpectrum(makeSong('s1'));
        const second = requestSongSpectrum(makeSong('s1'));
        release(undefined);
        const [a, b] = await Promise.all([first, second]);
        expect(a.status).toBe('ready');
        expect(b.status).toBe('ready');
        expect(mockEnsure).toHaveBeenCalledTimes(1);

        const third = await requestSongSpectrum(makeSong('s1'));
        expect(third.status).toBe('ready');
        expect(mockEnsure).toHaveBeenCalledTimes(1);
        expect(mockLoad).toHaveBeenCalledTimes(1);
    });

    it('force ignores the completed cache and rebuilds', async () => {
        installReadyBridge();
        await requestSongSpectrum(makeSong('s1'));
        await requestSongSpectrum(makeSong('s1'), { force: true });
        expect(mockEnsure).toHaveBeenCalledTimes(2);
    });

    it('reports no-file when the library row or handle is gone', async () => {
        installReadyBridge();
        mockGetLocalSong.mockResolvedValue(null);
        expect(await requestSongSpectrum(makeSong('s1'))).toEqual({ status: 'failed', reason: 'no-file' });
        expect(useSpectrumStatusStore.getState()).toMatchObject({ phase: 'failed', songId: 's1', reason: 'no-file' });

        mockGetLocalSong.mockResolvedValue(localSong('s2'));
        mockGetFile.mockResolvedValue(null);
        expect(await requestSongSpectrum(makeSong('s2'))).toEqual({ status: 'failed', reason: 'no-file' });
    });

    it('forwards the ensure/load failure reason and drops the cache entry', async () => {
        installReadyBridge();
        mockEnsure.mockResolvedValue({ status: 'failed', reason: 'mpv-unavailable' });
        expect(await requestSongSpectrum(makeSong('s3'))).toEqual({ status: 'failed', reason: 'mpv-unavailable' });
        expect(cachedSongSpectrum('s3')).toBeNull();
        expect(useSpectrumStatusStore.getState()).toMatchObject({ phase: 'failed', reason: 'mpv-unavailable' });

        mockEnsure.mockResolvedValue({ status: 'ready', cached: false, key, bytes: frames.length, header: header() });
        mockLoad.mockResolvedValue({ status: 'failed', reason: 'missing-file' });
        expect(await requestSongSpectrum(makeSong('s3'))).toEqual({ status: 'failed', reason: 'missing-file' });
        expect(cachedSongSpectrum('s3')).toBeNull();
    });

    it('turns unexpected throws into a failed result instead of rejecting', async () => {
        installReadyBridge();
        mockGetLocalSong.mockRejectedValue(new Error('db gone'));
        expect(await requestSongSpectrum(makeSong('s1'))).toEqual({ status: 'failed', reason: 'unexpected' });
        expect(useSpectrumStatusStore.getState()).toMatchObject({ phase: 'failed', reason: 'unexpected' });
    });

    it('keeps at most two completed strips', async () => {
        installReadyBridge();
        await requestSongSpectrum(makeSong('s1'));
        await requestSongSpectrum(makeSong('s2'));
        await requestSongSpectrum(makeSong('s3'));
        expect(cachedSongSpectrum('s1')).toBeNull();
        expect(cachedSongSpectrum('s2')).not.toBeNull();
        expect(cachedSongSpectrum('s3')).not.toBeNull();
    });
});
