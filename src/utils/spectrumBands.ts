// The 64 bands the "this song" chart draws (and the shadow spectrum caches).
//
// A pure log layout has a flaw the chart made obvious: a 2048-point FFT at 44.1 kHz resolved only
// 21.5 Hz, so between 20 Hz and 50 Hz there were just two bins and log-spaced bands down there all
// read the same bin and moved in lockstep. So the bottom of the range uses the bins one by one, and
// only above them does the layout go log. The FFT was raised to 4096 points (10.77 Hz per bin) so the
// bottom of the chart resolves individual low notes without turning the layout linear. The shadow
// spectrum computes the same edges in
// electron/spectrum/analysis.cjs (a test keeps the two in step).

export const SPECTRUM_SAMPLE_RATE = 44100;
export const SPECTRUM_FFT_SIZE = 4096;
export const SPECTRUM_BIN_COUNT = SPECTRUM_FFT_SIZE / 2;
/** Width of one FFT bin at 44.1 kHz: 44100 / 4096 ≈ 10.77 Hz. */
export const SPECTRUM_BIN_HZ = SPECTRUM_SAMPLE_RATE / SPECTRUM_FFT_SIZE;
export const SPECTRUM_BAND_COUNT = 64;
export const SPECTRUM_BAND_MIN_HZ = 20;
export const SPECTRUM_BAND_MAX_HZ = 16000;
/** How many of the lowest bands are single FFT bins (10.77 Hz each), so each one is a real measurement. */
export const SPECTRUM_LOW_LINEAR_BANDS = 12;

export type SpectrumBandEdge = {
    /** First FFT bin (inclusive). */
    fromBin: number;
    /** Last FFT bin (inclusive). */
    toBin: number;
    fromHz: number;
    toHz: number;
};

/**
 * The FFT bins covering a frequency range, as an inclusive `[from, to]` pair. Bins are clamped to
 * `[1, SPECTRUM_BIN_COUNT - 1]` (bin 0 is DC and the analyser's last bin ends at Nyquist).
 */
export const bandIndexRange = (minHz: number, maxHz: number): [number, number] => {
    const last = SPECTRUM_BIN_COUNT - 1;
    const from = Math.min(last, Math.max(1, Math.floor(minHz / SPECTRUM_BIN_HZ)));
    const to = Math.min(last, Math.max(from, Math.floor(maxHz / SPECTRUM_BIN_HZ)));
    return [from, to];
};

export const chartBandEdges = (): SpectrumBandEdge[] => {
    const binHz = SPECTRUM_BIN_HZ;
    const edges: SpectrumBandEdge[] = [];
    for (let bin = 1; bin <= SPECTRUM_LOW_LINEAR_BANDS; bin += 1) {
        edges.push({ fromBin: bin, toBin: bin, fromHz: bin * binHz, toHz: (bin + 1) * binHz });
    }
    const highCount = SPECTRUM_BAND_COUNT - SPECTRUM_LOW_LINEAR_BANDS;
    const firstBin = SPECTRUM_LOW_LINEAR_BANDS + 1;
    const firstHz = firstBin * binHz;
    const ratio = Math.pow(SPECTRUM_BAND_MAX_HZ / firstHz, 1 / highCount);
    let previousBin = firstBin;
    for (let index = 0; index < highCount; index += 1) {
        const fromHz = firstHz * Math.pow(ratio, index);
        const toHz = firstHz * Math.pow(ratio, index + 1);
        let fromBin = Math.max(previousBin, Math.floor(fromHz / binHz));
        let toBin = Math.max(fromBin, Math.floor(toHz / binHz));
        if (toBin > SPECTRUM_BIN_COUNT - 1) toBin = SPECTRUM_BIN_COUNT - 1;
        if (fromBin > toBin) fromBin = toBin;
        previousBin = toBin + 1;
        edges.push({ fromBin, toBin, fromHz, toHz });
    }
    const last = edges[edges.length - 1];
    last.toBin = SPECTRUM_BIN_COUNT - 1;
    return edges;
};

/** Where a frequency sits along the chart, as `band index + fraction` (0 … 64). */
export const chartBandPosition = (hz: number, edges: SpectrumBandEdge[] = chartBandEdges()): number => {
    if (!Number.isFinite(hz) || hz <= 0) return 0;
    for (let index = 0; index < edges.length; index += 1) {
        const edge = edges[index];
        if (hz < edge.toHz) {
            const span = Math.max(0.001, edge.toHz - edge.fromHz);
            return index + Math.min(1, Math.max(0, (hz - edge.fromHz) / span));
        }
    }
    return edges.length;
};
