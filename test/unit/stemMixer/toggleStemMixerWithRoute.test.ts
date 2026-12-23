// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setPlaybackRoute } from '@/stores/usePlaybackStore';
import { useHifiSettingsStore } from '@/stores/useHifiSettingsStore';
import { useStemMixerStore } from '@/stores/useStemMixerStore';
import { toggleStemMixerWithRoute } from '@/components/hifi/toggleStemMixerWithRoute';
import { installHifiRouteSwap } from '@/components/hifi/hifiRouteTransport';

// test/unit/stemMixer/toggleStemMixerWithRoute.test.ts
// 分轨开关的唯一入口：开在 HiFi 路线上先挪到 Web，关在 Web 路线上且设置仍要 HiFi 时再送回 HiFi；
// 音效窗口、控制条「伴奏」格和命令面板都经由它，路线与开关不再各说各话。

describe('toggling the stem mixer with the route', () => {
    let uninstall: () => void = () => {};
    const toWeb = vi.fn(() => true);
    const toHifi = vi.fn(() => true);

    beforeEach(() => {
        setPlaybackRoute('web');
        useHifiSettingsStore.setState({ enabled: true });
        useStemMixerStore.setState({ stemMixerEnabled: false });
        toWeb.mockReset().mockReturnValue(true);
        toHifi.mockReset().mockReturnValue(true);
        uninstall = installHifiRouteSwap({ toWeb, toHifi });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        uninstall();
        vi.restoreAllMocks();
    });

    it('moves the song to Web before turning the mixer on while on the HiFi route', () => {
        setPlaybackRoute('hifi');

        expect(toggleStemMixerWithRoute(true)).toBe('ok');

        expect(toWeb).toHaveBeenCalledWith('the stem mixer was turned on');
        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(true);
    });

    it('turns the mixer on without touching the route when already on Web', () => {
        expect(toggleStemMixerWithRoute(true)).toBe('ok');

        expect(toWeb).not.toHaveBeenCalled();
        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(true);
    });

    it('refuses to turn the mixer on when the current song cannot be moved to Web', () => {
        setPlaybackRoute('hifi');
        toWeb.mockReturnValue(false);

        expect(toggleStemMixerWithRoute(true)).toBe('swap-failed');
        expect(toWeb).toHaveBeenCalledTimes(1);
        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(false);
    });

    it('reports a failed move when the swap throws and leaves the mixer off', () => {
        setPlaybackRoute('hifi');
        toWeb.mockImplementation(() => { throw new Error('boom'); });

        expect(toggleStemMixerWithRoute(true)).toBe('swap-failed');
        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(false);
        expect(console.warn).toHaveBeenCalledWith('[stems] moving the song to the Web engine failed', expect.any(Error));
    });

    it('turns the mixer off and moves the song back to HiFi when the route is Web and HiFi is still enabled', () => {
        useStemMixerStore.setState({ stemMixerEnabled: true });

        expect(toggleStemMixerWithRoute(false)).toBe('ok');

        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(false);
        expect(toHifi).toHaveBeenCalledWith('the stem mixer was turned off');
    });

    it('does not send the song back to HiFi when the HiFi setting is off', () => {
        useHifiSettingsStore.setState({ enabled: false });
        useStemMixerStore.setState({ stemMixerEnabled: true });

        expect(toggleStemMixerWithRoute(false)).toBe('ok');

        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(false);
        expect(toHifi).not.toHaveBeenCalled();
    });

    it('does not touch the route when turning the mixer off on the HiFi route', () => {
        setPlaybackRoute('hifi');
        useStemMixerStore.setState({ stemMixerEnabled: true });

        expect(toggleStemMixerWithRoute(false)).toBe('ok');

        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(false);
        expect(toHifi).not.toHaveBeenCalled();
    });
});
