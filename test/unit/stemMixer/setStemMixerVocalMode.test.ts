// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setPlaybackRoute } from '@/stores/usePlaybackStore';
import { useHifiSettingsStore } from '@/stores/useHifiSettingsStore';
import { useAutomixSettingsStore } from '@/stores/useAutomixSettingsStore';
import { STEM_MIXER_PRESETS, useStemMixerStore } from '@/stores/useStemMixerStore';
import { installHifiRouteSwap } from '@/components/hifi/hifiRouteTransport';
import { setStemMixerVocalMode } from '@/components/hifi/toggleStemMixerWithRoute';
import { stemMixerDeviceBlock } from '@/services/stemMixer/stemMixerAvailability';

vi.mock('@/services/stemMixer/stemMixerAvailability', () => ({
    stemMixerDeviceBlock: vi.fn(() => null),
    stemMixerBlock: vi.fn(() => null),
}));

// test/unit/stemMixer/setStemMixerVocalMode.test.ts
// 桌面音量胶囊与手机三态共用 setStemMixerVocalMode：这里锁住阻塞判断、幂等与失败路径，
// 以及回到原始时保留增益、关分轨并按 HiFi 设置回路的顺序。

const ORIGINAL_GAINS = [...STEM_MIXER_PRESETS.reset];
const mockedDeviceBlock = vi.mocked(stemMixerDeviceBlock);

describe('setStemMixerVocalMode', () => {
    let uninstall: () => void = () => {};
    const toWeb = vi.fn(() => true);
    const toHifi = vi.fn(() => true);

    beforeEach(() => {
        setPlaybackRoute('web');
        useHifiSettingsStore.setState({ enabled: true });
        useAutomixSettingsStore.setState({ automixEnabled: false });
        useStemMixerStore.setState({
            stemMixerEnabled: false,
            stemMixerVocalMode: 'original',
            stemMixerGains: [...ORIGINAL_GAINS] as [number, number, number, number],
        });
        mockedDeviceBlock.mockReturnValue(null);
        toWeb.mockReset().mockReturnValue(true);
        toHifi.mockReset().mockReturnValue(true);
        uninstall = installHifiRouteSwap({ toWeb, toHifi });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        uninstall();
        vi.restoreAllMocks();
    });

    it('turns accompaniment on through the Web route and applies the karaoke preset', () => {
        expect(setStemMixerVocalMode('accompaniment')).toBe('ok');

        const state = useStemMixerStore.getState();
        expect(state.stemMixerEnabled).toBe(true);
        expect(state.stemMixerVocalMode).toBe('accompaniment');
        expect(state.stemMixerGains).toEqual(STEM_MIXER_PRESETS.karaoke);
        expect(toWeb).not.toHaveBeenCalled();
    });

    it('moves a HiFi song to Web before turning accompaniment on', () => {
        setPlaybackRoute('hifi');

        expect(setStemMixerVocalMode('accompaniment')).toBe('ok');

        expect(toWeb).toHaveBeenCalledWith('the stem mixer was turned on');
        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(true);
        expect(useStemMixerStore.getState().stemMixerGains).toEqual(STEM_MIXER_PRESETS.karaoke);
    });

    it('reports swap-failed and leaves the preset untouched when Web handoff fails', () => {
        setPlaybackRoute('hifi');
        toWeb.mockReturnValue(false);

        expect(setStemMixerVocalMode('accompaniment')).toBe('swap-failed');

        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(false);
        expect(useStemMixerStore.getState().stemMixerGains).toEqual(ORIGINAL_GAINS);
    });

    it('is idempotent when already singing karaoke on Web', () => {
        useStemMixerStore.setState({
            stemMixerEnabled: true,
            stemMixerVocalMode: 'accompaniment',
            stemMixerGains: [...STEM_MIXER_PRESETS.karaoke],
        });

        expect(setStemMixerVocalMode('accompaniment')).toBe('ok');

        expect(toWeb).not.toHaveBeenCalled();
        expect(useStemMixerStore.getState().stemMixerGains).toEqual(STEM_MIXER_PRESETS.karaoke);
    });

    it('switches to Web and applies the vocals preset for 清唱', () => {
        setPlaybackRoute('hifi');

        expect(setStemMixerVocalMode('vocals')).toBe('ok');

        expect(toWeb).toHaveBeenCalledWith('the stem mixer was turned on');
        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(true);
        expect(useStemMixerStore.getState().stemMixerVocalMode).toBe('vocals');
        expect(useStemMixerStore.getState().stemMixerGains).toEqual(STEM_MIXER_PRESETS.vocals);
    });

    it('blocks accompaniment for GPU and external playback without changing state', () => {
        mockedDeviceBlock.mockReturnValue('noGpu');
        expect(setStemMixerVocalMode('accompaniment')).toBe('blocked');

        mockedDeviceBlock.mockReturnValue(null);
        expect(setStemMixerVocalMode('accompaniment', { external: true })).toBe('blocked');

        setPlaybackRoute('external');
        expect(setStemMixerVocalMode('accompaniment')).toBe('blocked');
        setPlaybackRoute('web');

        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(false);
        expect(useStemMixerStore.getState().stemMixerGains).toEqual(ORIGINAL_GAINS);
        expect(useAutomixSettingsStore.getState().automixEnabled).toBe(false);
    });

    it('suspends automix when vocal removal is switched on', () => {
        useAutomixSettingsStore.setState({ automixEnabled: true });

        expect(setStemMixerVocalMode('accompaniment')).toBe('ok');

        expect(useAutomixSettingsStore.getState().automixEnabled).toBe(false);
        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(true);
        expect(useStemMixerStore.getState().stemMixerGains).toEqual(STEM_MIXER_PRESETS.karaoke);
    });

    it('restores automix when the Web handoff fails while suspending it', () => {
        setPlaybackRoute('hifi');
        toWeb.mockReturnValue(false);
        useAutomixSettingsStore.setState({ automixEnabled: true });

        expect(setStemMixerVocalMode('accompaniment')).toBe('swap-failed');

        expect(useAutomixSettingsStore.getState().automixEnabled).toBe(true);
        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(false);
        expect(useStemMixerStore.getState().stemMixerGains).toEqual(ORIGINAL_GAINS);
    });

    it('restores original output, keeps gains, and returns to HiFi when the global setting still wants HiFi', () => {
        setPlaybackRoute('web');
        useStemMixerStore.setState({
            stemMixerEnabled: true,
            stemMixerVocalMode: 'accompaniment',
            stemMixerGains: [...STEM_MIXER_PRESETS.karaoke],
        });

        expect(setStemMixerVocalMode('original')).toBe('ok');

        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(false);
        expect(useStemMixerStore.getState().stemMixerVocalMode).toBe('original');
        expect(useStemMixerStore.getState().stemMixerGains).toEqual(STEM_MIXER_PRESETS.karaoke);
        expect(toHifi).toHaveBeenCalledWith('the stem mixer was turned off');
    });

    it('does not return to HiFi when the global HiFi setting is off', () => {
        useHifiSettingsStore.setState({ enabled: false });
        useStemMixerStore.setState({
            stemMixerEnabled: true,
            stemMixerVocalMode: 'vocals',
            stemMixerGains: [...STEM_MIXER_PRESETS.karaoke],
        });

        expect(setStemMixerVocalMode('original')).toBe('ok');

        expect(useStemMixerStore.getState().stemMixerVocalMode).toBe('original');
        expect(useStemMixerStore.getState().stemMixerGains).toEqual(STEM_MIXER_PRESETS.karaoke);
        expect(toHifi).not.toHaveBeenCalled();
    });
});
