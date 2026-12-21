import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { SongResult } from '../../../types';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import {
    forgetCachedSongSpectrum,
    requestSongSpectrum,
    type SongWithLocalRef,
} from '../../../services/spectrum/requestSongSpectrum';
import {
    resetSpectrumStatus,
    useSpectrumStatusStore,
} from '../../../services/spectrum/spectrumStatusStore';
import {
    setShadowSpectrum,
    shadowSpectrumSnapshot,
    subscribeShadowSpectrum,
    type ShadowSpectrumSnapshot,
} from '../../app/playback/bridges/shadowSpectrumSource';

// src/components/audio-workspace/inspect/useInspectSpectrum.ts
//
// Feeds the whole-song spectrogram card. On the HiFi route the playback bridge
// (`useShadowSpectrumSync`) already builds the strip for the visualizers, so the card only reads
// the shared ref; on the Web route there is no shadow strip yet, so the card asks for one while it
// is visible. Either way the frames stay in the module ref — this hook never copies them.
//
// `active` is the section's visibility: while false the Web route does not start a build (the
// first play of a song takes seconds, and the user only asked to see the card).

export interface InspectSpectrumState {
    status: 'empty' | 'preparing' | 'failed' | 'ready';
    /** 0–100 while preparing. */
    percent: number;
    reason: string | null;
    snapshot: ShadowSpectrumSnapshot | null;
    retry: () => void;
}

const FAILED_FALLBACK = 'unexpected';

export function useInspectSpectrum(song: SongResult | null, active: boolean): InspectSpectrumState {
    const isHifi = usePlaybackStore(state => state.playbackRoute) === 'hifi';
    const localSong: SongWithLocalRef | null = song;
    const songId = localSong?.localRef?.songId ?? null;
    const snapshot = useSyncExternalStore(subscribeShadowSpectrum, shadowSpectrumSnapshot, () => null);
    const snapshotForSong = snapshot && (snapshot.songId === null || snapshot.songId === songId) ? snapshot : null;
    const storePhase = useSpectrumStatusStore(state => state.phase);
    const storeSongId = useSpectrumStatusStore(state => state.songId);
    const storeProgress = useSpectrumStatusStore(state => state.progress);
    const storeReason = useSpectrumStatusStore(state => state.reason);
    const [failure, setFailure] = useState<{ songId: string; reason: string } | null>(null);
    const songRef = useRef(song);
    songRef.current = song;

    useEffect(() => {
        setFailure(null);
        if (!song || !songId || !active || isHifi) return;
        let cancelled = false;
        const currentSong: SongWithLocalRef | null = song;
        void requestSongSpectrum(currentSong).then(result => {
            if (cancelled) return;
            if (result.status === 'ready') {
                const current = shadowSpectrumSnapshot();
                if (!current || current.key !== result.key || current.songId !== songId) {
                    setShadowSpectrum(result.key, result.header, result.frames, songId);
                }
            } else {
                setFailure({ songId, reason: result.reason });
            }
        });
        return () => {
            cancelled = true;
        };
    }, [song, songId, active, isHifi]);

    const retry = useCallback(() => {
        const current: SongWithLocalRef | null = songRef.current;
        const id = current?.localRef?.songId ?? null;
        if (!current || !id) return;
        setFailure(null);
        forgetCachedSongSpectrum(id);
        resetSpectrumStatus(id);
        void requestSongSpectrum(current, { force: true }).then(result => {
            const latest: SongWithLocalRef | null = songRef.current;
            if ((latest?.localRef?.songId ?? null) !== id) return;
            if (result.status === 'ready') {
                setShadowSpectrum(result.key, result.header, result.frames, id);
            } else {
                setFailure({ songId: id, reason: result.reason });
            }
        });
    }, []);

    const statusForStore = storeSongId === songId ? storePhase : 'idle';

    if (!songId || !active) {
        return { status: 'empty', percent: 0, reason: null, snapshot: null, retry };
    }
    if (snapshotForSong) {
        return { status: 'ready', percent: 100, reason: null, snapshot: snapshotForSong, retry };
    }
    if (failure && failure.songId === songId) {
        return { status: 'failed', percent: 0, reason: failure.reason, snapshot: null, retry };
    }
    if (statusForStore === 'failed') {
        return { status: 'failed', percent: 0, reason: storeReason ?? FAILED_FALLBACK, snapshot: null, retry };
    }
    const percent = statusForStore === 'preparing' ? Math.round(Math.max(0, Math.min(1, storeProgress)) * 100) : 0;
    return { status: 'preparing', percent, reason: null, snapshot: null, retry };
}
