import { describe, expect, it } from 'vitest';
import {
    advanceEnergyMeter,
    bandLinearEnergies,
    createEnergyMeter,
    ENERGY_AVERAGE_SECONDS,
    ENERGY_BAND_MAX_DB,
    ENERGY_BAND_MIN_DB,
    ENERGY_BANDS,
    energyBandWeights,
    linearToDb,
    resetEnergyMeter,
    spectrumByteToDb,
    spectrumByteToLinear,
    type EnergyBandWeights,
} from '@/components/audio-workspace/inspect/bandEnergy';
import type { SpectrumBandEdge } from '@/utils/spectrumBands';

// test/unit/audio-workspace/bandEnergy.test.ts
// C4 pure arithmetic: six-band overlap weights, byte→dB→linear mapping, EMA meter and shares.
// No DOM, no store.

const edges = (ranges: Array<[number, number]>): SpectrumBandEdge[] => ranges.map(([fromHz, toHz], index) => ({
    fromBin: index,
    toBin: index,
    fromHz,
    toHz,
}));

describe('energyBandWeights', () => {
    it('covers all six fixed bands in order with weights summing to one', () => {
        const weights = energyBandWeights();
        expect(weights.map(entry => entry.def.id)).toEqual(['sub', 'bass', 'lowMid', 'mid', 'highMid', 'high']);
        for (const entry of weights) {
            expect(entry.indices.length).toBeGreaterThan(0);
            expect(entry.indices.length).toBe(entry.weights.length);
            const sum = entry.weights.reduce((total, weight) => total + weight, 0);
            expect(sum).toBeCloseTo(1, 4);
            for (const index of entry.indices) {
                expect(index).toBeGreaterThanOrEqual(0);
                expect(index).toBeLessThan(64);
            }
        }
        // The chart's 64 bands run 10.77 Hz .. 16 kHz, so every band lands in at least one group.
        const seen = new Set<number>();
        weights.forEach(entry => entry.indices.forEach(index => seen.add(index)));
        expect(seen.size).toBe(64);
    });

    it('splits bands crossing a boundary by overlapping Hz', () => {
        const split = energyBandWeights(edges([[20, 60], [60, 250], [250, 500], [500, 2000], [2000, 6000], [6000, 16000], [0, 400]]));
        // The extra 0..400 Hz band overlaps sub (40 Hz), bass (190) and lowMid (150); each group
        // normalises against its own total (80 / 380 / 400 Hz including the aligned band).
        expect(split[0].indices).toContain(6);
        expect(split[0].weights[split[0].indices.indexOf(6)]).toBeCloseTo(40 / 80, 5);
        expect(split[1].weights[split[1].indices.indexOf(6)]).toBeCloseTo(190 / 380, 5);
        expect(split[2].weights[split[2].indices.indexOf(6)]).toBeCloseTo(150 / 400, 5);
    });

    it('gives a fully contained band weight 1 in its own group only', () => {
        const exact = energyBandWeights(edges([[20, 60], [60, 250], [250, 500], [500, 2000], [2000, 6000], [6000, 16000]]));
        expect(exact[0]).toMatchObject({ indices: [0], weights: [1] });
        expect(exact[3]).toMatchObject({ indices: [3], weights: [1] });
    });
});

describe('byte → dB → linear', () => {
    it('maps 0 to −100 dB and 255 to 0 dB, with 0 being true silence', () => {
        expect(ENERGY_BAND_MIN_DB).toBe(-100);
        expect(ENERGY_BAND_MAX_DB).toBe(0);
        expect(spectrumByteToDb(0)).toBe(-100);
        expect(spectrumByteToDb(255)).toBe(0);
        expect(spectrumByteToDb(128)).toBeCloseTo(-100 + (128 / 255) * 100, 5);
        expect(spectrumByteToDb(-5)).toBe(-100);
        expect(spectrumByteToDb(999)).toBe(0);
        expect(spectrumByteToLinear(0)).toBe(0);
        expect(spectrumByteToLinear(255)).toBe(1);
        expect(spectrumByteToLinear(128)).toBeCloseTo(Math.pow(10, spectrumByteToDb(128) / 10), 8);
    });

    it('converts linear back to clamped dB', () => {
        expect(linearToDb(0)).toBe(-100);
        expect(linearToDb(-1)).toBe(-100);
        expect(linearToDb(1)).toBe(0);
        expect(linearToDb(100)).toBe(0);
        expect(linearToDb(0.01)).toBeCloseTo(-20, 6);
        expect(linearToDb(1e-20)).toBe(-100);
    });
});

describe('bandLinearEnergies', () => {
    it('sums weighted linear energies from the mapped bands', () => {
        const weights: EnergyBandWeights[] = [
            { def: ENERGY_BANDS[0], indices: [0, 1], weights: [0.25, 0.75] },
            { def: ENERGY_BANDS[1], indices: [2], weights: [1] },
        ];
        const bands = new Uint8Array(64);
        bands[0] = 255; // 0 dB → 1
        bands[1] = 0; // −100 dB → 0
        bands[2] = 128;
        const out = bandLinearEnergies(bands, weights);
        expect(out[0]).toBeCloseTo(0.25, 6);
        expect(out[1]).toBeCloseTo(spectrumByteToLinear(128), 8);
        // Missing indices read as silence rather than throwing.
        expect(Array.from(bandLinearEnergies(new Uint8Array(0), weights))).toEqual([0, 0]);
    });
});

describe('advanceEnergyMeter', () => {
    const weights: EnergyBandWeights[] = [
        { def: ENERGY_BANDS[0], indices: [0], weights: [1] },
        { def: ENERGY_BANDS[1], indices: [1], weights: [1] },
    ];
    const frame = (a: number, b: number) => {
        const bands = new Uint8Array(64);
        bands[0] = a;
        bands[1] = b;
        return bands;
    };

    it('initialises the average on the first frame, then follows an exponential 3 s average', () => {
        const meter = createEnergyMeter(2);
        const first = advanceEnergyMeter(meter, frame(255, 0), 10, weights);
        expect(first[0]).toMatchObject({ id: 'sub', db: 0, share: 1, averageDb: 0, averageShare: 1 });
        expect(first[1]).toMatchObject({ id: 'bass', db: -100, share: 0, averageDb: -100, averageShare: 0 });

        const second = advanceEnergyMeter(meter, frame(0, 255), 10 + ENERGY_AVERAGE_SECONDS, weights);
        const alpha = 1 - Math.exp(-1);
        expect(second[0].db).toBe(-100);
        expect(second[0].share).toBe(0);
        expect(second[0].averageDb).toBeCloseTo(10 * Math.log10(1 - alpha), 4);
        expect(second[0].averageShare).toBeCloseTo(1 - alpha, 5);
        expect(second[1].db).toBe(0);
        expect(second[1].share).toBe(1);
        expect(second[1].averageDb).toBeCloseTo(10 * Math.log10(alpha), 4);
        expect(second[1].averageShare).toBeCloseTo(alpha, 5);
    });

    it('holds the average when the clock does not advance and clamps huge gaps', () => {
        const meter = createEnergyMeter(2);
        advanceEnergyMeter(meter, frame(255, 0), 1, weights);
        const held = advanceEnergyMeter(meter, frame(0, 255), 1, weights);
        // dt = 0 → alpha 0: instantaneous values change, the average stays at the first frame.
        expect(held[0].db).toBe(-100);
        expect(held[0].averageDb).toBe(0);
        const jumped = advanceEnergyMeter(meter, frame(0, 255), 100, weights);
        // dt is clamped to 5 s → alpha = 1 − exp(−5/3).
        const alpha = 1 - Math.exp(-5 / ENERGY_AVERAGE_SECONDS);
        expect(jumped[0].averageDb).toBeCloseTo(10 * Math.log10(1 - alpha), 4);
    });

    it('reports zeros and −100 dB for silence and resets cleanly', () => {
        const meter = createEnergyMeter(2);
        advanceEnergyMeter(meter, frame(255, 255), 1, weights);
        const silent = advanceEnergyMeter(meter, frame(0, 0), 2, weights);
        expect(silent[0]).toMatchObject({ db: -100, share: 0 });
        expect(silent[1]).toMatchObject({ db: -100, share: 0 });
        resetEnergyMeter(meter, 2);
        expect(meter.lastAt).toBeNull();
        expect(Array.from(meter.average)).toEqual([0, 0]);
    });
});
