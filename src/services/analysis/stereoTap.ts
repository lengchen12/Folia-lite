// src/services/analysis/stereoTap.ts
// The Web route's live stereo tap: two AnalyserNodes fed from the playback graph's fade node.
//
// `buildPlaybackGraph` (services/playbackGraph.ts) wires the pair and registers it here; the
// vectorscope card only calls `readLiveStereo`, so it never needs the graph object itself. When no
// graph has been built (HiFi route, or before the first Web play) `readLiveStereo` answers false
// and the card falls back to the whole-song offline view.

export const STEREO_TAP_FFT_SIZE = 2048;

export interface StereoAnalyserTap {
    left: AnalyserNode;
    right: AnalyserNode;
}

let tap: StereoAnalyserTap | null = null;

export const registerStereoAnalyserTap = (pair: StereoAnalyserTap): void => {
    tap = pair;
};

export const clearStereoAnalyserTap = (): void => {
    tap = null;
};

/**
 * Copies the most recent `STEREO_TAP_FFT_SIZE` samples of both channels, in the same turn.
 * Returns false when no tap is wired or the buffers do not fit the tap.
 */
export const readLiveStereo = (outL: Float32Array, outR: Float32Array): boolean => {
    if (!tap) return false;
    if (outL.length < STEREO_TAP_FFT_SIZE || outR.length < STEREO_TAP_FFT_SIZE) return false;
    try {
        // The DOM signature is tied to an ArrayBuffer-backed view; the callback buffers here are
        // always freshly allocated (never shared), so this is the same memory the analyser wants.
        tap.left.getFloatTimeDomainData(outL as Float32Array<ArrayBuffer>);
        tap.right.getFloatTimeDomainData(outR as Float32Array<ArrayBuffer>);
        return true;
    } catch {
        return false;
    }
};
