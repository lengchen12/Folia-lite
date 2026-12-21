import { useEffect } from 'react';
import { usePlaybackStore } from '../../../../stores/usePlaybackStore';
import { requestSongSpectrum, type SongWithLocalRef } from '../../../../services/spectrum/requestSongSpectrum';
import { spectrumAvailable } from '../../../../services/spectrum/spectrumClient';
import { resetSpectrumStatus } from '../../../../services/spectrum/spectrumStatusStore';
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
    // The store keeps the playback snapshot; `localRef` is only declared on UnifiedSong, so read it
    // through the structural type the shared spectrum request uses.
    const song: SongWithLocalRef | null = usePlaybackStore(state => state.currentSong);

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
            const result = await requestSongSpectrum(song);
            if (isCancelled() || result.status !== 'ready') return;
            setShadowSpectrum(result.key, result.header, result.frames, songId);
        })();

        return () => {
            cancelled.current = true;
            cancelDefer?.();
            clearShadowSpectrum();
        };
    }, [isHifiActive, song]);
}
