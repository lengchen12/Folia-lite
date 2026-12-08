// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureSpectrumFromFile } from '../../../src/services/spectrum/spectrumClient';

// src/services/spectrum/spectrumClient.ts's streaming path. The library keeps a File handle and no
// absolute path, so the renderer hands the bytes over in chunks; this test pins the order and the
// cleanup on failure (an aborted stage must not be left behind in the main process).

interface Bridge {
    spectrumStageBegin: ReturnType<typeof vi.fn>;
    spectrumStageChunk: ReturnType<typeof vi.fn>;
    spectrumStageAbort: ReturnType<typeof vi.fn>;
    spectrumStageEnd: ReturnType<typeof vi.fn>;
}

function installBridge(overrides: Partial<Bridge> = {}): Bridge {
    let received = 0;
    const bridge: Bridge = {
        spectrumStageBegin: vi.fn(async () => ({ status: 'staged', stageId: 'stage-1', chunkBytes: 256 * 1024 })),
        // The main process answers with the running total, so the caller can show a percentage.
        spectrumStageChunk: vi.fn(async (_stageId: string, chunk: Uint8Array) => {
            received += chunk.byteLength;
            return { status: 'staged', received };
        }),
        spectrumStageAbort: vi.fn(async () => ({ abandoned: true })),
        spectrumStageEnd: vi.fn(async () => ({
            status: 'ready',
            cached: false,
            key: 'a'.repeat(40),
            bytes: 141,
            header: { version: 2, sampleRate: 44100, fftSize: 2048, hop: 735, bandCount: 64, frameRate: 60, aggregateCount: 5, barCount: 72, frameCount: 1, durationMs: 1000 },
        })),
        ...overrides,
    };
    Object.defineProperty(window, 'electron', { value: bridge, configurable: true, writable: true });
    return bridge;
}

const song = { songId: 'song-1', fileSignature: 'sig-1', durationMs: 240000 };

/** jsdom's File has no slice().arrayBuffer() here; the client only needs `size` and a Blob-like slice. */
const fakeFile = (size: number) => ({
    size,
    slice: (start: number, end: number) => ({
        arrayBuffer: async () => new Uint8Array(Math.max(0, end - start)).buffer,
    }),
}) as unknown as File;

afterEach(() => {
    Object.defineProperty(window, 'electron', { value: undefined, configurable: true, writable: true });
});

describe('ensureSpectrumFromFile', () => {
    it('sends the file in chunks, then asks for the result', async () => {
        const bridge = installBridge();
        const file = fakeFile(600 * 1024);
        const progress: number[] = [];

        const result = await ensureSpectrumFromFile(song, file, (handed, total) => progress.push(handed / total));

        expect(result.status).toBe('ready');
        expect(bridge.spectrumStageBegin).toHaveBeenCalledWith(song);
        expect(bridge.spectrumStageChunk).toHaveBeenCalledTimes(3);
        expect(bridge.spectrumStageEnd).toHaveBeenCalledWith('stage-1');
        expect(bridge.spectrumStageAbort).not.toHaveBeenCalled();
        expect(progress.at(-1)).toBe(1);
    });

    it('aborts the stage when a chunk is refused', async () => {
        const bridge = installBridge({
            spectrumStageChunk: vi.fn(async () => ({ status: 'failed', reason: 'too-large' })),
        });
        const file = fakeFile(300 * 1024);

        const result = await ensureSpectrumFromFile(song, file);

        expect(result).toEqual({ status: 'failed', reason: 'too-large' });
        expect(bridge.spectrumStageAbort).toHaveBeenCalledWith('stage-1');
        expect(bridge.spectrumStageEnd).not.toHaveBeenCalled();
    });

    it('names the missing desktop bridge instead of throwing', async () => {
        Object.defineProperty(window, 'electron', { value: undefined, configurable: true, writable: true });
        const file = fakeFile(8);
        expect(await ensureSpectrumFromFile(song, file)).toEqual({ status: 'failed', reason: 'unavailable' });
    });
});
