import { describe, expect, it, vi } from 'vitest';
import {
    MOD_EQUALIZER_GLIDE_SECONDS,
    applyAudioEqualizerSettings,
    connectAudioEqualizerGraph,
    planAudioEqualizerApply,
} from '@/services/audioEqualizerGraph';
import { AUDIO_EQUALIZER_BANDS, audioEqualizerBandShape, type AudioEqualizerSettings } from '@/utils/audioEqualizer';
import { createNeutralAudioEffects } from '@/utils/audioEffects';

// test/unit/services/audioEqualizerGraph.test.ts
// How an equalizer change reaches the filters (Folium 1.7): a mod's change waits for an audible automix
// blend to end and glides in; everyone else's is applied at once with the short time constant it always
// had. And the filters take their shapes from the one helper the Folium snapshot reads too.

const settings = (gains: number[]): AudioEqualizerSettings => ({
    enabled: true,
    gains,
    preampDb: 0,
    preampAuto: true,
    preset: 'custom1',
    effects: createNeutralAudioEffects(),
    customSlots: [],
});

const createFilter = () => ({
    type: 'peaking',
    frequency: { value: 0 },
    Q: { value: 0 },
    gain: { value: 0, cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() },
    connect: vi.fn(),
});

describe('planAudioEqualizerApply', () => {
    it('holds a mod\'s change back while a blend can be heard, and glides it in', () => {
        expect(planAudioEqualizerApply({ origin: { kind: 'mod', modId: 'eq-mod' }, transitionAudible: true }))
            .toEqual({ defer: true, timeConstant: MOD_EQUALIZER_GLIDE_SECONDS });
        expect(planAudioEqualizerApply({ origin: { kind: 'mod', modId: 'eq-mod' }, transitionAudible: false }))
            .toEqual({ defer: false, timeConstant: MOD_EQUALIZER_GLIDE_SECONDS });
    });

    it('applies everyone else\'s change at once, blend or not', () => {
        for (const origin of [{ kind: 'user' }, { kind: 'command' }, { kind: 'host' }] as const) {
            for (const transitionAudible of [true, false]) {
                expect(planAudioEqualizerApply({ origin, transitionAudible }), `${origin.kind} ${transitionAudible}`)
                    .toEqual({ defer: false, timeConstant: 0.015 });
            }
        }
    });

    it('reads a missing origin as not a mod\'s', () => {
        expect(planAudioEqualizerApply({ origin: undefined, transitionAudible: true })).toEqual({ defer: false, timeConstant: 0.015 });
    });

    it('glides over about a second', () => {
        expect(MOD_EQUALIZER_GLIDE_SECONDS).toBe(0.25);
    });
});

describe('applyAudioEqualizerSettings', () => {
    it('hands the time constant to every band', () => {
        const nodes = AUDIO_EQUALIZER_BANDS.map(() => createFilter()) as unknown as BiquadFilterNode[];
        const gains = AUDIO_EQUALIZER_BANDS.map((_, index) => index - 4);
        applyAudioEqualizerSettings({ currentTime: 3 } as AudioContext, nodes, settings(gains), MOD_EQUALIZER_GLIDE_SECONDS);
        nodes.forEach((node, index) => {
            expect(node.gain.cancelScheduledValues).toHaveBeenCalledWith(3);
            expect(node.gain.setTargetAtTime).toHaveBeenCalledWith(gains[index], 3, MOD_EQUALIZER_GLIDE_SECONDS);
        });
    });

    it('keeps the short time constant when none is given', () => {
        const nodes = AUDIO_EQUALIZER_BANDS.map(() => createFilter()) as unknown as BiquadFilterNode[];
        applyAudioEqualizerSettings({ currentTime: 1 } as AudioContext, nodes, settings(Array(10).fill(2)));
        nodes.forEach((node) => {
            expect(node.gain.setTargetAtTime).toHaveBeenCalledWith(2, 1, 0.015);
        });
    });
});

describe('connectAudioEqualizerGraph', () => {
    it('shapes the filters as audioEqualizerBandShape says', () => {
        const filters = AUDIO_EQUALIZER_BANDS.map(() => createFilter());
        const preamp = { gain: { value: 1 }, connect: vi.fn() };
        const context = {
            sampleRate: 48_000,
            createBiquadFilter: vi.fn(() => filters.shift()),
            createGain: vi.fn(() => preamp),
        } as unknown as AudioContext;
        const nodesRef = { current: [] as BiquadFilterNode[] };
        const preampRef = { current: null as GainNode | null };
        connectAudioEqualizerGraph({
            context,
            input: { connect: vi.fn() } as unknown as AudioNode,
            output: {} as AudioNode,
            nodesRef,
            preampRef,
            settings: settings(Array(10).fill(0)),
        });
        expect(nodesRef.current.map((node) => node.type)).toEqual(AUDIO_EQUALIZER_BANDS.map((_, index) => audioEqualizerBandShape(index)));
        expect(preampRef.current).toBe(preamp);
    });

    it('inserts a preamp GainNode before the ten bands, disables it to unity, and smooths changes', () => {
        const filters = AUDIO_EQUALIZER_BANDS.map(() => createFilter());
        const preampGain = { value: 1, cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() };
        const preamp = { gain: preampGain, connect: vi.fn() };
        const input = { connect: vi.fn() };
        const output = {} as AudioNode;
        const context = {
            sampleRate: 48_000,
            currentTime: 2,
            createBiquadFilter: vi.fn(() => filters.shift()),
            createGain: vi.fn(() => preamp),
        } as unknown as AudioContext;
        const nodesRef = { current: [] as BiquadFilterNode[] };
        const preampRef = { current: null as GainNode | null };

        const enabled = { ...settings([3, 0, 0, 0, 0, 0, 0, 0, 0, 0]), preampDb: -6 };
        connectAudioEqualizerGraph({ context, input: input as unknown as AudioNode, output, nodesRef, preampRef, settings: enabled });
        expect(input.connect).toHaveBeenCalledWith(preamp);
        expect(preamp.gain.value).toBeCloseTo(10 ** (-6 / 20), 10);
        for (let index = 0; index < nodesRef.current.length - 1; index += 1) {
            expect(nodesRef.current[index].connect).toHaveBeenCalledWith(nodesRef.current[index + 1]);
        }
        expect(nodesRef.current[9].connect).toHaveBeenCalledWith(output);

        applyAudioEqualizerSettings(context, nodesRef.current, { ...enabled, preampDb: -3 }, 0.05, preampRef.current);
        expect(preampGain.cancelScheduledValues).toHaveBeenCalledWith(2);
        expect(preampGain.setTargetAtTime).toHaveBeenCalledWith(10 ** (-3 / 20), 2, 0.05);

        applyAudioEqualizerSettings(context, nodesRef.current, { ...enabled, preampDb: -3, enabled: false }, 0.05, preampRef.current);
        expect(preampGain.setTargetAtTime).toHaveBeenLastCalledWith(1, 2, 0.05);
    });
});
