'use strict';

// Turns a decoded mono PCM file into the per-frame data the shadow spectrum
// caches. Deliberately dumb and dependency-free: one windowed FFT per frame:
//   * 64 logarithmic bands (the aggregate-friendly currency)
//   * the five aggregate values the visualizer bridge already knows about
//   * 72 Monet bars, already run through the visualizer's own sampling and
//     contrast pipeline (see sampleRawSpectrumProfile in AudioOverlay.tsx), so
//     a replayed frame draws exactly the contour Monét draws from the live
//     AnalyserNode without replaying its per-bar maths on every animation frame.
//
// The numbers are chosen to line up with what the Web playback route produces
// through an AnalyserNode, because both routes feed the same motion signals:
//   * 44.1 kHz mono, 4096-point FFT -> 10.77 Hz per bin (same as the Web route)
//   * byte values use the -100..0 dBFS window (minDecibels -100, maxDecibels 0)
//   * the five aggregates are averages of the same byte values over the Hz
//     ranges the visualizer bridge uses, so boosts apply identically later.
//
// v2 (2026-11-30): frames grew from 69 to 141 bytes because 64 log bands turned
// out to be a poor currency for Monet's bars (mean error 24.8/255 when
// replayed); 72 bars stored directly replay at 1.94/255. The FFT is now the
// packed real transform (half the complex butterflies) and the byte mapping uses
// a bit-level log2, worth ~1.65x over v1 on the four-minute benchmark.
//
// v5 (2026-12-21): FFT 2048 -> 4096 points (1024 -> 2048 bins, 21.53 -> 10.77 Hz per
// bin) so the bottom of the chart resolves individual low notes. The 64 log bands,
// the five aggregates, the 72 Monet bars and the 141-byte frame layout are unchanged;
// the cache key carries the algorithm version and FFT size, so v4 strips simply go
// stale and are evicted by the 2 GiB LRU.

const SAMPLE_RATE = 44100;
const FFT_SIZE = 4096;
const BIN_COUNT = FFT_SIZE / 2;
const BAND_COUNT = 64;
const BAND_MIN_HZ = 20;
const BAND_MAX_HZ = 16000;
const FRAME_RATE = 60;
const HOP = Math.round(SAMPLE_RATE / FRAME_RATE);

const MIN_DB = -100;
const MAX_DB = 0;

const AGGREGATES = [
    { name: 'bass', fromHz: 20, toHz: 150 },
    { name: 'lowMid', fromHz: 150, toHz: 400 },
    { name: 'mid', fromHz: 400, toHz: 1200 },
    { name: 'vocal', fromHz: 1000, toHz: 3500 },
    { name: 'treble', fromHz: 3500, toHz: 12000 },
];

// Mirrors src/components/visualizer/monet/AudioOverlay.tsx. Keep these two
// numbers in sync with BAR_COUNT and MIN_RAW_SPECTRUM_BIN there.
const MONET_BAR_COUNT = 72;
const MIN_RAW_SPECTRUM_BIN = 6;

const FRAME_BYTES = BAND_COUNT + AGGREGATES.length + MONET_BAR_COUNT;
const MAGIC = 'FSP1';
const ALGORITHM_VERSION = 5;
// magic(4) + version(2) + sampleRate(4) + fftSize(2) + hop(2) + bandCount(1) +
// frameRate(1) + aggregateCount(1) + barCount(1) + frameCount(4) + durationMs(4)
const HEADER_BYTES = 26;

function createWindow(size) {
    const window = new Float32Array(size);
    let sum = 0;
    for (let i = 0; i < size; i += 1) {
        const value = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
        window[i] = value;
        sum += value;
    }
    return { window, gain: 2 / sum };
}

function createFft(size) {
    const levels = Math.round(Math.log2(size));
    const cos = new Float32Array(size / 2);
    const sin = new Float32Array(size / 2);
    for (let i = 0; i < size / 2; i += 1) {
        const angle = (-2 * Math.PI * i) / size;
        cos[i] = Math.cos(angle);
        sin[i] = Math.sin(angle);
    }
    const reversed = new Uint32Array(size);
    for (let i = 0; i < size; i += 1) {
        let value = i;
        let mirror = 0;
        for (let bit = 0; bit < levels; bit += 1) {
            mirror = (mirror << 1) | (value & 1);
            value >>>= 1;
        }
        reversed[i] = mirror;
    }
    return function transform(re, im) {
        for (let i = 0; i < size; i += 1) {
            const j = reversed[i];
            if (j > i) {
                let tmp = re[i];
                re[i] = re[j];
                re[j] = tmp;
                tmp = im[i];
                im[i] = im[j];
                im[j] = tmp;
            }
        }
        for (let span = 2; span <= size; span <<= 1) {
            const half = span >>> 1;
            const step = size / span;
            for (let start = 0; start < size; start += span) {
                for (let k = 0; k < half; k += 1) {
                    const twiddle = k * step;
                    const wr = cos[twiddle];
                    const wi = sin[twiddle];
                    const a = start + k;
                    const b = a + half;
                    const xr = re[b] * wr - im[b] * wi;
                    const xi = re[b] * wi + im[b] * wr;
                    re[b] = re[a] - xr;
                    im[b] = im[a] - xi;
                    re[a] += xr;
                    im[a] += xi;
                }
            }
        }
    };
}

// Real-input FFT of `size` samples via one complex FFT of size/2: pack the even
// and odd samples into the real and imaginary parts, transform, then untangle.
// Returns the magnitude of bins 0..size/2-1, i.e. exactly AnalyserNode's
// frequencyBinCount.
function createRealFft(size) {
    const half = size / 2;
    const transform = createFft(half);
    const re = new Float32Array(half);
    const im = new Float32Array(half);
    const untangleCos = new Float32Array(half);
    const untangleSin = new Float32Array(half);
    for (let k = 0; k < half; k += 1) {
        const angle = (-2 * Math.PI * k) / size;
        untangleCos[k] = Math.cos(angle);
        untangleSin[k] = Math.sin(angle);
    }
    const magnitude = new Float32Array(half);

    return function transformReal(samples, offset) {
        for (let i = 0; i < half; i += 1) {
            re[i] = samples[offset + 2 * i];
            im[i] = samples[offset + 2 * i + 1];
        }
        transform(re, im);
        // X[0] = Re(Z0) + Im(Z0); X[N/2] = Re(Z0) - Im(Z0).
        magnitude[0] = Math.abs(re[0] + im[0]);
        magnitude[half - 1] = Math.abs(re[0] - im[0]);
        for (let k = 1; k < half - 1; k += 1) {
            const mirror = half - k;
            const mr = re[mirror];
            const mi = -im[mirror];
            const er = 0.5 * (re[k] + mr);
            const ei = 0.5 * (im[k] + mi);
            const or = 0.5 * (im[k] - mi);
            const oi = -0.5 * (re[k] - mr);
            const cw = untangleCos[k];
            const sw = untangleSin[k];
            const xr = er + (cw * or - sw * oi);
            const xi = ei + (cw * oi + sw * or);
            magnitude[k] = Math.sqrt(xr * xr + xi * xi);
        }
        return magnitude;
    };
}

const logFloat = new Float32Array(1);
const logBits = new Uint32Array(logFloat.buffer);
const mantissaFloat = new Float32Array(1);
const mantissaBits = new Uint32Array(mantissaFloat.buffer);

// log2 with ~1.4e-4 absolute error (Mineiro's bit-level approximation): fast
// enough to be worth it 1024 times per frame, and the error moves a byte by at
// most 1, which the fidelity test pins down.
function fastLog2(value) {
    logFloat[0] = value;
    const bits = logBits[0];
    mantissaBits[0] = (bits & 0x007fffff) | 0x3f000000;
    return (
        bits * 1.1920928955078125e-7 -
    124.22551499 -
    1.498030302 * mantissaFloat[0] -
    1.72587999 / (0.3520887068 + mantissaFloat[0])
    );
}

const DB_SCALE = (20 * Math.log10(2)) / (MAX_DB - MIN_DB);
const BYTE_OFFSET = (-MIN_DB / (MAX_DB - MIN_DB)) * 255;

// Chromium's AnalyserNode maps [-100 dBFS, -30 dBFS] to [0, 255]; mirror that so
// a frame computed here and a frame taken from the Web route are comparable.
function byteFromMagnitude(magnitude) {
    if (!(magnitude > 0)) return 0;
    const byte = Math.round(fastLog2(magnitude) * (DB_SCALE * 255) + BYTE_OFFSET);
    if (byte <= 0) return 0;
    if (byte >= 255) return 255;
    return byte;
}

const BIN_HZ = SAMPLE_RATE / FFT_SIZE;
// A pure log layout would give the lowest bands the same FFT bin (the transform resolves 10.77 Hz, so
// 20–50 Hz is only three bins) and the chart would show a dozen bars moving in lockstep. The bottom
// bands are therefore single bins, and the layout only goes log above them. src/utils/spectrumBands.ts
// holds the same edges for the renderer; test/unit/electron/spectrumAnalysis.test.ts keeps them equal.
const LOW_LINEAR_BANDS = 12;

function chartBands() {
    const bands = [];
    for (let bin = 1; bin <= LOW_LINEAR_BANDS; bin += 1) {
        bands.push({ fromBin: bin, toBin: bin, fromHz: bin * BIN_HZ, toHz: (bin + 1) * BIN_HZ });
    }
    const highCount = BAND_COUNT - LOW_LINEAR_BANDS;
    const firstBin = LOW_LINEAR_BANDS + 1;
    const firstHz = firstBin * BIN_HZ;
    const ratio = Math.pow(BAND_MAX_HZ / firstHz, 1 / highCount);
    let previousBin = firstBin;
    for (let index = 0; index < highCount; index += 1) {
        const fromHz = firstHz * Math.pow(ratio, index);
        const toHz = firstHz * Math.pow(ratio, index + 1);
        let from = Math.max(previousBin, Math.floor(fromHz / BIN_HZ));
        let to = Math.max(from, Math.floor(toHz / BIN_HZ));
        if (to > BIN_COUNT - 1) to = BIN_COUNT - 1;
        if (from > to) from = to;
        previousBin = to + 1;
        bands.push({ fromBin: from, toBin: to, fromHz, toHz });
    }
    bands[bands.length - 1].toBin = BIN_COUNT - 1;
    return bands;
}

const BANDS = chartBands();

function binRange(fromHz, toHz) {
    const from = Math.max(1, Math.floor(fromHz / BIN_HZ));
    const end = Math.min(BIN_COUNT - 1, Math.floor(toHz / BIN_HZ));
    return [from, Math.max(from, end)];
}

function averageBytes(bytes, fromHz, toHz) {
    const [from, end] = binRange(fromHz, toHz);
    let sum = 0;
    for (let bin = from; bin <= end; bin += 1) sum += bytes[bin];
    return Math.round(sum / (end - from + 1));
}

// Bands keep the peak of their range rather than the mean: a 64-band strip is
// interpolated back to 1024 bins for the visualizer, and a mean would flatten
// every peak into the average of a wide high-frequency window.
function peakBins(bytes, from, to) {
    let peak = 0;
    for (let bin = from; bin <= to; bin += 1) if (bytes[bin] > peak) peak = bytes[bin];
    return peak;
}

// The exact contour Monet computes from a 2048-bin spectrum, evaluated at the
// 72 bar positions, with the noise floor and contrast already folded in. The
// replayed value is meant to be used as the bar's 0..1 height, not fed back
// through the sampler again.
function monetBars(bytes) {
    const bars = new Uint8Array(MONET_BAR_COUNT);
    const usable = Math.max(1, bytes.length - MIN_RAW_SPECTRUM_BIN);
    const logUsable = Math.log(usable + 1);
    for (let bar = 0; bar < MONET_BAR_COUNT; bar += 1) {
        const normalized = bar / (MONET_BAR_COUNT - 1);
        const center = MIN_RAW_SPECTRUM_BIN + Math.expm1(normalized * logUsable);
        const softness = 1 - Math.abs(normalized - 0.5) * 2;
        const radius = Math.max(1, Math.round(5 - softness * 3));
        const start = Math.max(MIN_RAW_SPECTRUM_BIN, Math.floor(center - radius));
        const end = Math.min(bytes.length - 1, Math.ceil(center + radius));
        let weighted = 0;
        let weights = 0;
        for (let bin = start; bin <= end; bin += 1) {
            const weight = Math.max(0.1, 1 - Math.abs(bin - center) / (radius + 1));
            weighted += bytes[bin] * weight;
            weights += weight;
        }
        const averaged = weights > 0 ? weighted / weights : 0;
        const noiseFloor = 16 + (1 - normalized) * 12;
        const clean = Math.max(0, Math.min(1, (averaged - noiseFloor) / (255 - noiseFloor)));
        const power = 1.8 + (1 - normalized) * 0.4;
        const processed = Math.pow(clean, power);
        const lowFrequency = 0.52 + normalized * 0.62;
        const presence = 0.92 + Math.sqrt(normalized) * 0.14;
        const value = Math.max(0, Math.min(1, processed * lowFrequency * presence));
        bars[bar] = Math.round(value * 255);
    }
    return bars;
}

function createAnalyzer() {
    const transform = createRealFft(FFT_SIZE);
    const { window, gain } = createWindow(FFT_SIZE);
    const windowed = new Float32Array(FFT_SIZE);
    const bins = new Uint8Array(BIN_COUNT);
    const frame = new Uint8Array(FRAME_BYTES);

    return function analyzeFrame(samples, offset) {
        for (let i = 0; i < FFT_SIZE; i += 1) windowed[i] = samples[offset + i] * window[i];
        const magnitude = transform(windowed, 0);
        // Bin 0 is the DC component and the AnalyserNode leaves it out of the
        // visualizer's range; bands and aggregates both start above 20 Hz anyway.
        for (let bin = 1; bin < BIN_COUNT; bin += 1) bins[bin] = byteFromMagnitude(magnitude[bin] * gain);
        for (let i = 0; i < BAND_COUNT; i += 1) frame[i] = peakBins(bins, BANDS[i].fromBin, BANDS[i].toBin);
        for (let i = 0; i < AGGREGATES.length; i += 1) {
            frame[BAND_COUNT + i] = averageBytes(bins, AGGREGATES[i].fromHz, AGGREGATES[i].toHz);
        }
        frame.set(monetBars(bins), BAND_COUNT + AGGREGATES.length);
        return frame;
    };
}

function samplesFromPcm(buffer) {
    const bytes = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    const int16 = new Int16Array(bytes);
    const samples = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i += 1) samples[i] = int16[i] / 32768;
    return samples;
}

function frameCountFor(sampleCount) {
    if (sampleCount < FFT_SIZE) return 0;
    return Math.floor((sampleCount - FFT_SIZE) / HOP) + 1;
}

// Reads the whole PCM strip (21 MB for four minutes) and produces the frames.
// Callers that already hold samples pass them to analyzeSamples.
function analyzeSamples(samples) {
    const count = frameCountFor(samples.length);
    const analyzeFrame = createAnalyzer();
    const frames = Buffer.alloc(count * FRAME_BYTES);
    for (let index = 0; index < count; index += 1) {
        const frame = analyzeFrame(samples, index * HOP);
        frames.set(frame, index * FRAME_BYTES);
    }
    const durationMs = Math.round((samples.length / SAMPLE_RATE) * 1000);
    return { frames, frameCount: count, durationMs, sampleCount: samples.length };
}

function analyzePcmBuffer(pcm) {
    return analyzeSamples(samplesFromPcm(pcm));
}

function headerFor({ frameCount, durationMs }) {
    const header = Buffer.alloc(HEADER_BYTES);
    header.write(MAGIC, 0, 'ascii');
    header.writeUInt16LE(ALGORITHM_VERSION, 4);
    header.writeUInt32LE(SAMPLE_RATE, 6);
    header.writeUInt16LE(FFT_SIZE, 10);
    header.writeUInt16LE(HOP, 12);
    header.writeUInt8(BAND_COUNT, 14);
    header.writeUInt8(FRAME_RATE, 15);
    header.writeUInt8(AGGREGATES.length, 16);
    header.writeUInt8(MONET_BAR_COUNT, 17);
    header.writeUInt32LE(frameCount, 18);
    header.writeUInt32LE(durationMs, 22);
    return header;
}

function encodeFrames({ frames, frameCount, durationMs }) {
    return Buffer.concat([headerFor({ frameCount, durationMs }), frames]);
}

function frameBytesFor({ bandCount, aggregateCount, barCount }) {
    return bandCount + aggregateCount + barCount;
}

function parseFramesFile(buffer) {
    if (buffer.length < HEADER_BYTES) throw new Error('frames file is too short for a header');
    if (buffer.toString('ascii', 0, 4) !== MAGIC) throw new Error('frames file has an unknown magic');
    const header = {
        version: buffer.readUInt16LE(4),
        sampleRate: buffer.readUInt32LE(6),
        fftSize: buffer.readUInt16LE(10),
        hop: buffer.readUInt16LE(12),
        bandCount: buffer.readUInt8(14),
        frameRate: buffer.readUInt8(15),
        aggregateCount: buffer.readUInt8(16),
        barCount: buffer.readUInt8(17),
        frameCount: buffer.readUInt32LE(18),
        durationMs: buffer.readUInt32LE(22),
    };
    if (header.version !== ALGORITHM_VERSION) {
        throw new Error(`frames file uses algorithm version ${header.version}, expected ${ALGORITHM_VERSION}`);
    }
    const expected = HEADER_BYTES + header.frameCount * frameBytesFor(header);
    if (buffer.length !== expected) {
        throw new Error(`frames file is ${buffer.length} bytes, header says ${expected}`);
    }
    return { header, frames: buffer.subarray(HEADER_BYTES) };
}

function frameAt(
    frames,
    index,
    bandCount = BAND_COUNT,
    aggregateCount = AGGREGATES.length,
    barCount = MONET_BAR_COUNT,
) {
    const stride = bandCount + aggregateCount + barCount;
    const offset = index * stride;
    const aggregatesStart = offset + bandCount;
    const barsStart = aggregatesStart + aggregateCount;
    return {
        bands: frames.subarray(offset, aggregatesStart),
        aggregates: frames.subarray(aggregatesStart, barsStart),
        bars: frames.subarray(barsStart, offset + stride),
    };
}

module.exports = {
    SAMPLE_RATE,
    FFT_SIZE,
    BIN_COUNT,
    HOP,
    FRAME_RATE,
    FRAME_BYTES,
    HEADER_BYTES,
    MAGIC,
    ALGORITHM_VERSION,
    BAND_COUNT,
    LOW_LINEAR_BANDS,
    BAND_MIN_HZ,
    BAND_MAX_HZ,
    MONET_BAR_COUNT,
    MIN_RAW_SPECTRUM_BIN,
    AGGREGATES,
    BANDS,
    BIN_HZ,
    byteFromMagnitude,
    monetBars,
    samplesFromPcm,
    frameCountFor,
    analyzeSamples,
    analyzePcmBuffer,
    encodeFrames,
    frameBytesFor,
    parseFramesFile,
    frameAt,
    createAnalyzer,
    createRealFft,
};
