import { useEffect } from 'react';
import { usePlaybackStore } from '../../../../stores/usePlaybackStore';
import { getLocalSong } from '../../../../services/db';
import { getFileFromLocalSong } from '../../../../services/localMusicService';
import type { SongResult } from '../../../../types';
import {
    ensureSpectrumFromFile,
    loadSpectrum,
    spectrumAvailable,
} from '../../../../services/spectrum/spectrumClient';
import {
    beginSpectrumPrepare,
    resetSpectrumStatus,
    setSpectrumPrepareProgress,
    settleSpectrumStatus,
} from '../../../../services/spectrum/spectrumStatusStore';
import { clearShadowSpectrum, setShadowSpectrum } from './shadowSpectrumSource';

// src/components/app/playback/bridges/useShadowSpectrumSync.ts
//
// Keeps the shadow spectrum strip in step with the song on the HiFi route.
//
// On the HiFi route the decks are silent: mpv owns the sound and there is no AnalyserNode to read.
// This hook asks the main process for the current song's strip (cache first, a second mpv behind
// it), and installs the bytes in the module-level ref the render loop samples.
//
// The library keeps a File handle rather than an absolute path, so the bytes are streamed to the
// main process in chunks (`ensureSpectrumFromFile`) — it writes a temp file for the second mpv and
// drops it once the strip is cached. The first play of a song therefore takes a few seconds; the
// status store tells the one card that shows it why the picture is still empty.
//
// What it deliberately does not do: fetch the next track in advance. One strip is 2.2 MiB and the
// cache answers in a few milliseconds, so prefetching would spend memory on songs the listener may
// skip. It does cancel: a song change clears the ref immediately, so the visualizer shows the idle
// breath instead of the previous song's spectrum.

export function useShadowSpectrumSync(isHifiActive: boolean): void {
    // C5：启动头几秒先不搬 25 MB 的音频给二次解码谱：首屏、封面、首轮库读先吃这口线程。
    const STARTUP_SPECTRUM_DEFER_MS = 5_000;
    // The store keeps the playback snapshot; `localRef` is only declared on UnifiedSong.
    const song = usePlaybackStore<(SongResult & { localRef?: { songId: string } }) | null>(state => state.currentSong);

    useEffect(() => {
        if (!isHifiActive || !spectrumAvailable()) {
            clearShadowSpectrum();
            resetSpectrumStatus();
            return;
        }
        const songId = song?.localRef?.songId;
        if (!songId) {
            clearShadowSpectrum();
            resetSpectrumStatus();
            return;
        }

        // 卸载后别再落盘：读的时候过一次函数调用，TS 不会把布尔收窄成字面量 false。
        const cancelled = { current: false };
        const isCancelled = () => cancelled.current;
        let cancelDefer: (() => void) | undefined;
        clearShadowSpectrum();
        resetSpectrumStatus(songId);

        void (async () => {
            const deferDelay = typeof performance === 'undefined' ? 0 : STARTUP_SPECTRUM_DEFER_MS - performance.now();
            if (deferDelay > 0) {
                await new Promise<void>(resolve => {
                    const timer = window.setTimeout(() => {
                        cancelDefer = undefined;
                        resolve();
                    }, deferDelay);
                    cancelDefer = () => {
                        window.clearTimeout(timer);
                        cancelDefer = undefined;
                        resolve();
                    };
                });
                if (isCancelled()) return;
            }
            const local = await getLocalSong(songId);
            if (isCancelled() || !local) return;
            const file = await getFileFromLocalSong(local);
            if (isCancelled()) return;
            if (!file) {
                settleSpectrumStatus(songId, 'no-file');
                return;
            }

            beginSpectrumPrepare(songId);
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
            if (isCancelled()) return;
            if (ensured.status !== 'ready') {
                settleSpectrumStatus(songId, ensured.reason);
                return;
            }
            const loaded = await loadSpectrum(ensured.key);
            if (isCancelled()) return;
            if (loaded.status !== 'ready') {
                settleSpectrumStatus(songId, loaded.reason);
                return;
            }
            setShadowSpectrum(loaded.key, loaded.header, loaded.frames);
            settleSpectrumStatus(songId, null);
        })().catch(() => {
            // A missing strip is a visual downgrade, never a playback failure: the loop keeps the
            // idle breath and the song plays on.
            if (!isCancelled()) settleSpectrumStatus(songId, 'unexpected');
        });

        return () => {
            cancelled.current = true;
            cancelDefer?.();
            clearShadowSpectrum();
        };
    }, [isHifiActive, song?.localRef?.songId]);
}
