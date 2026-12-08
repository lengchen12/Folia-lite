import { create } from 'zustand';

// src/services/spectrum/spectrumStatusStore.ts
// What the shadow spectrum is doing right now, for the one place that can say it out loud (the audio
// workspace's "this song" card). The bridge owns the truth; this store is a mirror, not a request queue.
//
// The HiFi route has no AnalyserNode, so a bands file has to be built the first time a song plays —
// and it takes seconds, not milliseconds (a second mpv decodes the whole song before the FFT starts).
// Without this the card just looked empty and there was nothing to tell the user where it stood.

export type SpectrumStatusPhase = 'idle' | 'preparing' | 'ready' | 'failed';

export interface SpectrumStatusState {
    phase: SpectrumStatusPhase;
    /** The song the status belongs to, so a card can tell "this song is being prepared". */
    songId: string | null;
    /** Bytes handed to the main process over bytes in the file, 0–1. Only meaningful while preparing. */
    progress: number;
    /** The main process's reason (`bad-request`, `no-mpv`, `decode-failed`, …) or a renderer one. */
    reason: string | null;
}

export const useSpectrumStatusStore = create<SpectrumStatusState>(() => ({
    phase: 'idle',
    songId: null,
    progress: 0,
    reason: null,
}));

export const setSpectrumStatus = (patch: Partial<SpectrumStatusState>): void => {
    useSpectrumStatusStore.setState(patch);
};

export const resetSpectrumStatus = (songId: string | null = null): void => {
    useSpectrumStatusStore.setState({ phase: 'idle', songId, progress: 0, reason: null });
};

export const beginSpectrumPrepare = (songId: string): void => {
    useSpectrumStatusStore.setState({ phase: 'preparing', songId, progress: 0, reason: null });
};

export const setSpectrumPrepareProgress = (songId: string, progress: number): void => {
    const state = useSpectrumStatusStore.getState();
    // A late progress event from the song we left must not overwrite the new song's status.
    if (state.songId !== songId || state.phase !== 'preparing') return;
    useSpectrumStatusStore.setState({ progress: Math.max(0, Math.min(1, progress)) });
};

export const settleSpectrumStatus = (songId: string, reason: string | null): void => {
    useSpectrumStatusStore.setState(current => {
        if (current.songId !== songId || current.phase !== 'preparing') return current;
        return reason
            ? { ...current, phase: 'failed', reason, progress: 0 }
            : { ...current, phase: 'ready', reason: null, progress: 1 };
    });
};
