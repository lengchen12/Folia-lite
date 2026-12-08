// src/services/spectrum/spectrumClient.ts
// The renderer's half of the shadow spectrum (M3-25): ask the main process to turn a song into a bands
// file, then read that file back for the visualizers.
//
// The renderer never learns how the file was made — a second mpv decoded it without opening an audio
// device, the main process ran the FFT, and the cache answered if it already had the song. It only sees
// "ready + header", or a reason it is not.
//
// The browser build has no main process: every call names that answer, and the visualizer side keeps
// whatever it had (the Web route has a real AnalyserNode; this layer is only for the HiFi route).

export type SpectrumPhase = 'decoding' | 'analyzing' | 'ready';

export interface SpectrumFramesHeader {
    version: number;
    sampleRate: number;
    fftSize: number;
    hop: number;
    bandCount: number;
    frameRate: number;
    aggregateCount: number;
    barCount: number;
    frameCount: number;
    durationMs: number;
}

export interface SpectrumEnsureRequest {
    songId: string;
    filePath: string;
    fileSignature: string;
    durationMs: number;
}

export type SpectrumEnsureResult =
    | {
        status: 'ready';
        cached: boolean;
        key: string;
        bytes: number;
        header: SpectrumFramesHeader;
        decodeMs?: number;
        analyzeMs?: number;
        totalMs?: number;
    }
    | { status: 'failed'; reason: string };

export type SpectrumLoadResult =
    | { status: 'ready'; key: string; header: SpectrumFramesHeader; frames: Uint8Array<ArrayBuffer> }
    | { status: 'failed'; reason: string };

export interface SpectrumProgress {
    songId: string;
    phase: SpectrumPhase;
    progress: number;
}

export interface SpectrumStatus {
    running: boolean;
    songId?: string;
    phase?: string;
    cancelled?: boolean;
}

export interface SpectrumCacheStats {
    dir: string;
    files: number;
    bytes: number;
    maxBytes: number;
}

export const spectrumAvailable = (): boolean => Boolean(window.electron?.spectrumEnsure);

/**
 * The library keeps a `File` handle, not an absolute path, so the bytes are streamed to the main
 * process in bounded chunks: it writes a temp file, hands that to the second mpv, and drops it when
 * the bands file is cached. `onProgress` reports how much of the file has been handed over.
 */
export async function ensureSpectrumFromFile(
    request: Omit<SpectrumEnsureRequest, 'filePath'>,
    file: File,
    onProgress?: (handedOver: number, total: number) => void,
): Promise<SpectrumEnsureResult> {
    const bridge = window.electron;
    const begin = bridge?.spectrumStageBegin;
    const chunk = bridge?.spectrumStageChunk;
    const end = bridge?.spectrumStageEnd;
    const abort = bridge?.spectrumStageAbort;
    if (!begin || !chunk || !end) return { status: 'failed', reason: 'unavailable' };

    const staged = await begin(request);
    if (staged.status !== 'staged') return staged;
    const { stageId } = staged;
    const chunkBytes = Math.max(256 * 1024, staged.chunkBytes);

    try {
        for (let offset = 0; offset < file.size; offset += chunkBytes) {
            const slice = file.slice(offset, Math.min(offset + chunkBytes, file.size));
            const bytes = new Uint8Array(await slice.arrayBuffer());
            const sent = await chunk(stageId, bytes);
            if (sent.status !== 'staged') {
                await abort?.(stageId);
                return sent;
            }
            onProgress?.(sent.received, file.size);
        }
        return await end(stageId);
    } catch (error) {
        await abort?.(stageId);
        return { status: 'failed', reason: error instanceof Error ? error.message : 'stage-failed' };
    }
}

export async function ensureSpectrum(request: SpectrumEnsureRequest): Promise<SpectrumEnsureResult> {
    const bridge = window.electron?.spectrumEnsure;
    if (!bridge) return { status: 'failed', reason: 'unavailable' };
    return bridge(request);
}

export async function loadSpectrum(key: string): Promise<SpectrumLoadResult> {
    const bridge = window.electron?.spectrumLoad;
    if (!bridge) return { status: 'failed', reason: 'unavailable' };
    return bridge({ key });
}

export async function getSpectrumStatus(): Promise<SpectrumStatus> {
    const bridge = window.electron?.spectrumStatus;
    if (!bridge) return { running: false };
    return bridge();
}

export async function cancelSpectrum(songId?: string): Promise<boolean> {
    const bridge = window.electron?.spectrumCancel;
    if (!bridge) return false;
    const result = await bridge(songId);
    return result.cancelled;
}

export async function getSpectrumCacheStats(): Promise<SpectrumCacheStats | null> {
    const bridge = window.electron?.spectrumCacheStats;
    if (!bridge) return null;
    return bridge();
}

/** Everything in the cache is rebuildable from the songs, so clearing needs no confirmation. */
export async function clearSpectrumCache(): Promise<{ removed: number; bytes: number } | null> {
    const bridge = window.electron?.spectrumCacheClear;
    if (!bridge) return null;
    return bridge();
}

/** Subscribe to progress events; returns the unsubscribe function (a no-op in the browser build). */
export function onSpectrumProgress(listener: (progress: SpectrumProgress) => void): () => void {
    const bridge = window.electron?.onSpectrumProgress;
    if (!bridge) return () => {};
    return bridge(listener);
}
