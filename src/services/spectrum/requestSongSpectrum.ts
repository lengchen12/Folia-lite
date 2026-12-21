import { getLocalSong } from '../db';
import { getFileFromLocalSong } from '../localMusicService';
import type { SongResult } from '../../types';
import {
    ensureSpectrumFromFile,
    loadSpectrum,
    type SpectrumFramesHeader,
} from './spectrumClient';
import {
    beginSpectrumPrepare,
    setSpectrumPrepareProgress,
    settleSpectrumStatus,
    useSpectrumStatusStore,
} from './spectrumStatusStore';

// src/services/spectrum/requestSongSpectrum.ts
//
// One way to get a song's shadow-spectrum strip in the renderer: library row → local File →
// main-process staging → ensure → load. Shared by the HiFi sync hook (which installs the strip in
// the module ref the visualizers sample) and the inspector's spectrogram card (which draws it).
//
// Concurrent requests for the same song share one promise; a finished strip is kept for the last
// couple of songs so opening the inspector after the visualizer has already loaded it costs
// nothing. The caller decides where the bytes go — this layer only talks to the bridge and the
// status store.

export interface LoadedSongSpectrum {
    key: string;
    header: SpectrumFramesHeader;
    frames: Uint8Array;
}

export type SongSpectrumResult = ({ status: 'ready' } & LoadedSongSpectrum) | { status: 'failed'; reason: string };

/** Playback songs are `SongResult`s whose local rows also carry the library id. */
export type SongWithLocalRef = SongResult & { localRef?: { songId?: string } };

const MAX_COMPLETED = 2;

const inflight = new Map<string, Promise<SongSpectrumResult>>();
const completed = new Map<string, LoadedSongSpectrum>();

const remember = (songId: string, loaded: LoadedSongSpectrum): void => {
    completed.delete(songId);
    completed.set(songId, loaded);
    while (completed.size > MAX_COMPLETED) {
        const oldest = completed.keys().next().value;
        if (oldest === undefined) break;
        completed.delete(oldest);
    }
};

/** A finished strip for this song, if one is still held in memory. */
export function cachedSongSpectrum(songId: string): LoadedSongSpectrum | null {
    return completed.get(songId) ?? null;
}

/** Drop the in-memory copy so the next request rebuilds it (used by the inspector's retry). */
export function forgetCachedSongSpectrum(songId: string): void {
    completed.delete(songId);
}

const markReady = (songId: string): void => {
    const state = useSpectrumStatusStore.getState();
    if (state.songId === songId && state.phase === 'ready') return;
    useSpectrumStatusStore.setState({ phase: 'ready', songId, progress: 1, reason: null });
};

const load = async (song: SongResult, songId: string): Promise<SongSpectrumResult> => {
    beginSpectrumPrepare(songId);
    try {
        const local = await getLocalSong(songId);
        if (!local) {
            settleSpectrumStatus(songId, 'no-file');
            return { status: 'failed', reason: 'no-file' };
        }
        const file = await getFileFromLocalSong(local);
        if (!file) {
            settleSpectrumStatus(songId, 'no-file');
            return { status: 'failed', reason: 'no-file' };
        }
        const ensured = await ensureSpectrumFromFile(
            {
                songId,
                fileSignature: local.fileSignature ?? `${local.filePath}:${local.fileSize}`,
                durationMs: local.duration,
            },
            file,
            (handedOver, total) => {
                setSpectrumPrepareProgress(songId, total > 0 ? handedOver / total : 0);
            },
        );
        if (ensured.status !== 'ready') {
            settleSpectrumStatus(songId, ensured.reason);
            return { status: 'failed', reason: ensured.reason };
        }
        const loaded = await loadSpectrum(ensured.key);
        if (loaded.status !== 'ready') {
            settleSpectrumStatus(songId, loaded.reason);
            return { status: 'failed', reason: loaded.reason };
        }
        const result = { key: loaded.key, header: loaded.header, frames: loaded.frames };
        remember(songId, result);
        settleSpectrumStatus(songId, null);
        return { status: 'ready', ...result };
    } catch {
        // A missing strip is a visual downgrade, never a playback failure.
        settleSpectrumStatus(songId, 'unexpected');
        return { status: 'failed', reason: 'unexpected' };
    }
};

/**
 * Fetch the strip for `song`. Shared per song: while a request is running, every caller awaits the
 * same promise. `force` bypasses the in-memory copy and starts a fresh request.
 */
export function requestSongSpectrum(song: SongWithLocalRef | null | undefined, options: { force?: boolean } = {}): Promise<SongSpectrumResult> {
    const songId = song?.localRef?.songId;
    if (!song || !songId) return Promise.resolve({ status: 'failed', reason: 'no-file' });

    if (!options.force) {
        const cached = completed.get(songId);
        if (cached) {
            markReady(songId);
            return Promise.resolve({ status: 'ready', ...cached });
        }
    }

    const running = inflight.get(songId);
    if (running) return running;

    const promise = load(song, songId)
        .then(result => {
            if (result.status === 'failed') completed.delete(songId);
            return result;
        })
        .finally(() => {
            if (inflight.get(songId) === promise) inflight.delete(songId);
        });
    inflight.set(songId, promise);
    return promise;
}
