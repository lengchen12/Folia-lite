// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as stemMixerAvailabilityModule from '@/services/stemMixer/stemMixerAvailability';

// test/unit/stemMixer/stemMixerAvailability.test.ts
// 分轨调音台能不能用（services/stemMixer/stemMixerAvailability.ts）：只走 GPU，机器不行就是 noGpu，
// 屏上分离太慢是 tooSlow；机器行了再看路线——automix 先于 HiFi、HiFi 先于外部播放器。
// 音效窗口置灰、命令面板可用性、播放端用的是同一个判断，所以这里把优先级钉住。

const env = vi.hoisted(() => ({
    model: true,
    gpuUsable: true,
    onScreenUsable: true,
}));

vi.mock('@/services/analysis/modelAvailability', () => ({
    modelCanRun: () => env.model,
}));

vi.mock('@/services/analysis/beatThisGpu', () => ({
    gpuStemsUsable: () => env.gpuUsable,
    gpuStemsOnScreenUsable: () => env.onScreenUsable,
}));

type AvailabilityModule = typeof stemMixerAvailabilityModule;

let availability: AvailabilityModule;

const bridge = (present: boolean) => {
    Object.defineProperty(window, 'electron', {
        configurable: true,
        value: present ? { getHtdemucsGpuWeights: () => undefined } : undefined,
    });
};

// 产品判的是 `'gpu' in navigator`（键在不在），不是值真不真：所以「没有 WebGPU」要真的把键删掉，
// 赋 `undefined` 仍算有——补丁与探针里伪造 navigator 时就是这样留着一个键的。
const gpuApi = (present: boolean) => {
    if (present) Object.defineProperty(navigator, 'gpu', { configurable: true, value: {} });
    else Reflect.deleteProperty(navigator, 'gpu');
};

beforeEach(async () => {
    Object.assign(env, { model: true, gpuUsable: true, onScreenUsable: true });
    bridge(true);
    gpuApi(true);
    vi.resetModules();
    availability = await import('@/services/stemMixer/stemMixerAvailability');
});

describe('stem mixer availability', () => {
    it('says the machine cannot split without the Electron bridge', () => {
        bridge(false);
        expect(availability.stemMixerDeviceBlock()).toBe('noGpu');
        expect(availability.stemMixerBlock({ automix: false, hifi: false, external: false })).toBe('noGpu');
    });

    it('says the machine cannot split without WebGPU', () => {
        gpuApi(false);
        expect('gpu' in navigator).toBe(false);
        expect(availability.stemMixerDeviceBlock()).toBe('noGpu');
    });

    it('counts a navigator that merely has a gpu key, which is how a stubbed navigator looks', () => {
        Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined });

        expect(availability.stemMixerDeviceBlock()).toBeNull();
    });

    it('says the machine cannot split without the model or with an unusable GPU path', () => {
        env.model = false;
        expect(availability.stemMixerDeviceBlock()).toBe('noGpu');

        env.model = true;
        env.gpuUsable = false;
        expect(availability.stemMixerDeviceBlock()).toBe('noGpu');
    });

    it('calls it too slow when this session measured on-screen separation as too slow', () => {
        env.onScreenUsable = false;
        expect(availability.stemMixerDeviceBlock()).toBe('tooSlow');
    });

    it('is free when everything lines up', () => {
        expect(availability.stemMixerDeviceBlock()).toBeNull();
        expect(availability.stemMixerBlock({ automix: false, hifi: false, external: false })).toBeNull();
    });

    it('lets the machine answer before the route does', () => {
        bridge(false);
        expect(availability.stemMixerBlock({ automix: true, hifi: true, external: true })).toBe('noGpu');

        bridge(true);
        env.onScreenUsable = false;
        expect(availability.stemMixerBlock({ automix: true, hifi: true, external: true })).toBe('tooSlow');
    });

    it('blocks on automix before HiFi, and on HiFi before the external player', () => {
        expect(availability.stemMixerBlock({ automix: true, hifi: true, external: true })).toBe('automix');
        expect(availability.stemMixerBlock({ automix: false, hifi: true, external: true })).toBe('hifi');
        expect(availability.stemMixerBlock({ automix: false, hifi: false, external: true })).toBe('external');
        expect(availability.stemMixerBlock({ automix: false, hifi: false, external: false })).toBeNull();
    });

    it('does not block the vocal switch on automix (the switch suspends it automatically)', () => {
        expect(availability.stemMixerVocalBlock({ external: false })).toBeNull();
        expect(availability.stemMixerVocalBlock({ external: true })).toBe('external');
    });
});
