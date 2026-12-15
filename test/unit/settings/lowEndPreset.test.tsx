// @vitest-environment jsdom
// test/unit/settings/lowEndPreset.test.tsx
// 「低配模式」是一次性动作：按一下把 7 组设置调到省电档，按完变成「撤销」把按之前的值原样放回。
// 它是我计划 W7 里最该钉死的一条：apply 落下的是哪几项、undo 是不是逐项还原，而不是只还原一半。
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
    initReactI18next: { type: '3rdParty', init: () => {} },
}));

import { useLowEndPreset } from '../../../src/components/modal/settings/pages/graphics/LowEndPreset';
import { MOTION_SURFACE_IDS, useMotionSettingsStore } from '../../../src/stores/useMotionSettingsStore';
import { useDesktopSettingsStore } from '../../../src/stores/useDesktopSettingsStore';
import { usePlayerChromeSettingsStore } from '../../../src/stores/usePlayerChromeSettingsStore';
import { useThemeSettingsStore } from '../../../src/stores/useThemeSettingsStore';
import { useVisualizerSettingsStore } from '../../../src/stores/useVisualizerSettingsStore';

type Preset = ReturnType<typeof useLowEndPreset>;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const mount = () => {
    const holder = { current: null as unknown as Preset };
    const Probe: React.FC = () => {
        holder.current = useLowEndPreset();
        return null;
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(<Probe />));
    return holder;
};

/** 一组「用户之前调过」的值，跟低配档每一项都不同，这样 restore 缺一项就会露馅。 */
const seedCustom = () => {
    useThemeSettingsStore.setState({ staticMode: false, disableHomeDynamicBackground: false });
    usePlayerChromeSettingsStore.setState({ enablePlayerPageNativeBlur: false });
    useDesktopSettingsStore.setState({ backgroundThrottling: false });
    useVisualizerSettingsStore.setState({
        visualizerFrameRate: 120,
        lyricRenderQuality: { scale: 1.5, antialias: 'on' },
        visualizerStartupPrewarm: true,
    });
    const surfaces = Object.fromEntries(MOTION_SURFACE_IDS.map((surface, index) => [surface, index % 2 === 0])) as Record<(typeof MOTION_SURFACE_IDS)[number], boolean>;
    useMotionSettingsStore.setState({ reducedMotionSurfaces: surfaces });
    return surfaces;
};

const readAll = () => ({
    staticMode: useThemeSettingsStore.getState().staticMode,
    homeBackgroundOff: useThemeSettingsStore.getState().disableHomeDynamicBackground,
    nativeBlur: usePlayerChromeSettingsStore.getState().enablePlayerPageNativeBlur,
    backgroundThrottling: useDesktopSettingsStore.getState().backgroundThrottling,
    frameRate: useVisualizerSettingsStore.getState().visualizerFrameRate,
    renderQuality: { ...useVisualizerSettingsStore.getState().lyricRenderQuality },
    startupPrewarm: useVisualizerSettingsStore.getState().visualizerStartupPrewarm,
    reducedMotionSurfaces: { ...useMotionSettingsStore.getState().reducedMotionSurfaces },
});

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
});

describe('low-end preset', () => {
    it('applies every low-end value at once and starts unapplied', () => {
        const before = seedCustom();
        const holder = mount();
        expect(holder.current.applied).toBe(false);
        expect(readAll()).toEqual({
            staticMode: false,
            homeBackgroundOff: false,
            nativeBlur: false,
            backgroundThrottling: false,
            frameRate: 120,
            renderQuality: { scale: 1.5, antialias: 'on' },
            startupPrewarm: true,
            reducedMotionSurfaces: before,
        });

        act(() => holder.current.apply());
        expect(holder.current.applied).toBe(true);
        const after = readAll();
        expect(after.staticMode).toBe(true);
        expect(after.homeBackgroundOff).toBe(true);
        expect(after.nativeBlur).toBe(true);
        expect(after.backgroundThrottling).toBe(true);
        expect(after.frameRate).toBe(60);
        expect(after.renderQuality).toEqual({ scale: 0.75, antialias: 'off' });
        expect(after.startupPrewarm).toBe(false);
        expect(after.reducedMotionSurfaces).toEqual(Object.fromEntries(MOTION_SURFACE_IDS.map(surface => [surface, true])));
    });

    it('undo restores exactly the snapshot it took, field by field, and drops back to unapplied', () => {
        const before = seedCustom();
        const holder = mount();

        act(() => holder.current.apply());
        act(() => holder.current.undo());

        expect(holder.current.applied).toBe(false);
        expect(readAll()).toEqual({
            staticMode: false,
            homeBackgroundOff: false,
            nativeBlur: false,
            backgroundThrottling: false,
            frameRate: 120,
            renderQuality: { scale: 1.5, antialias: 'on' },
            startupPrewarm: true,
            reducedMotionSurfaces: before,
        });
    });

    it('restores from a second snapshot, not from the first press', () => {
        seedCustom();
        const holder = mount();

        act(() => holder.current.apply());
        act(() => holder.current.undo());
        // 用户改成了另外一组值，再按一次低配 + 撤销：必须回到第二组。
        useVisualizerSettingsStore.setState({ visualizerFrameRate: 90, visualizerStartupPrewarm: false });
        useThemeSettingsStore.setState({ staticMode: true });
        act(() => holder.current.apply());
        expect(readAll().frameRate).toBe(60);
        act(() => holder.current.undo());
        expect(readAll()).toMatchObject({ frameRate: 90, startupPrewarm: false, staticMode: true });
    });

    it('undo before any apply is a no-op that leaves the settings alone', () => {
        seedCustom();
        const holder = mount();
        const before = readAll();

        act(() => holder.current.undo());
        expect(holder.current.applied).toBe(false);
        expect(readAll()).toEqual(before);
    });

    it('unmounting an applied preset leaves the applied values in place (state is a session action, not a rollback on close)', () => {
        seedCustom();
        const holder = mount();
        act(() => holder.current.apply());
        act(() => root!.unmount());
        root = null;
        expect(readAll()).toMatchObject({ staticMode: true, frameRate: 60, startupPrewarm: false });
    });
});
