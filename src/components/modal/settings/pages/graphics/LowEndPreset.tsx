import React, { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MOTION_SURFACE_IDS, useMotionSettingsStore, type MotionSurfaceId } from '../../../../../stores/useMotionSettingsStore';
import { useDesktopSettingsStore } from '../../../../../stores/useDesktopSettingsStore';
import { usePlayerChromeSettingsStore } from '../../../../../stores/usePlayerChromeSettingsStore';
import { useThemeSettingsStore } from '../../../../../stores/useThemeSettingsStore';
import { useVisualizerSettingsStore } from '../../../../../stores/useVisualizerSettingsStore';
import type { LyricRenderQuality, VisualizerFrameRate } from '../../../../../types';
import { Button, Row, type SettingsOptionDef } from '../../kit';

// src/components/modal/settings/pages/graphics/LowEndPreset.tsx
// 「低配模式」这一行：不是开关，而是一次性的动作——按一下把下面几组开关一起调到省电的一组，
// 按完变成「撤销」，把按之前的值放回去。机器转不动的用户不该被迫逐项去猜这 16 个开关。
//
// 为什么不做持久开关：那会跟下面每一个开关抢「谁说了算」，而它本来只是救急。所以状态只活在这次
// 会话里——重启之后设置仍在（开关是持久的），但「撤销」这一层已经没了，这是刻意的。

/** Linux 不提供原生毛玻璃（与 GraphicsPage 的 IS_LINUX 同源）。 */
const IS_LINUX = typeof navigator !== 'undefined' && navigator.userAgent.toLowerCase().includes('linux');

/** 低配档的上限：60，与面板上手选的最低档一致。 */
const LOW_END_FRAME_RATE: VisualizerFrameRate = 60;

/** 低配档的歌词画布：略低于原生分辨率 + 关抗锯齿。 */
const LOW_END_RENDER_QUALITY: LyricRenderQuality = { scale: 0.75, antialias: 'off' };

type LowEndSnapshot = {
    staticMode: boolean;
    homeBackgroundOff: boolean;
    nativeBlur: boolean;
    backgroundThrottling: boolean;
    frameRate: VisualizerFrameRate;
    renderQuality: LyricRenderQuality;
    startupPrewarm: boolean;
    reducedMotionSurfaces: Record<MotionSurfaceId, boolean>;
};

const readSnapshot = (): LowEndSnapshot => ({
    staticMode: useThemeSettingsStore.getState().staticMode,
    homeBackgroundOff: useThemeSettingsStore.getState().disableHomeDynamicBackground,
    nativeBlur: usePlayerChromeSettingsStore.getState().enablePlayerPageNativeBlur,
    backgroundThrottling: useDesktopSettingsStore.getState().backgroundThrottling,
    frameRate: useVisualizerSettingsStore.getState().visualizerFrameRate,
    renderQuality: useVisualizerSettingsStore.getState().lyricRenderQuality,
    startupPrewarm: useVisualizerSettingsStore.getState().visualizerStartupPrewarm,
    reducedMotionSurfaces: { ...useMotionSettingsStore.getState().reducedMotionSurfaces },
});

const restoreSnapshot = (snapshot: LowEndSnapshot) => {
    const theme = useThemeSettingsStore.getState();
    theme.handleToggleStaticMode(snapshot.staticMode);
    theme.handleToggleDisableHomeDynamicBackground(snapshot.homeBackgroundOff);
    usePlayerChromeSettingsStore.getState().handleTogglePlayerPageNativeBlur(snapshot.nativeBlur);
    useDesktopSettingsStore.getState().handleToggleBackgroundThrottling(snapshot.backgroundThrottling);

    const visualizer = useVisualizerSettingsStore.getState();
    visualizer.handleSetVisualizerFrameRate(snapshot.frameRate);
    visualizer.handleSetLyricRenderQuality(snapshot.renderQuality);
    visualizer.handleToggleVisualizerStartupPrewarm(snapshot.startupPrewarm);

    const motion = useMotionSettingsStore.getState();
    for (const surface of MOTION_SURFACE_IDS) {
        motion.handleToggleReducedMotionSurface(surface, snapshot.reducedMotionSurfaces[surface]);
    }
};

const applyLowEnd = () => {
    const theme = useThemeSettingsStore.getState();
    theme.handleToggleStaticMode(true);
    theme.handleToggleDisableHomeDynamicBackground(true);
    if (!IS_LINUX) {
        usePlayerChromeSettingsStore.getState().handleTogglePlayerPageNativeBlur(true);
    }
    useDesktopSettingsStore.getState().handleToggleBackgroundThrottling(true);

    const visualizer = useVisualizerSettingsStore.getState();
    visualizer.handleSetVisualizerFrameRate(LOW_END_FRAME_RATE);
    visualizer.handleSetLyricRenderQuality(LOW_END_RENDER_QUALITY);
    // 启动预热只让启动更慢、显存多占一点；救急档里一并关掉（docs/plans/idle-memory.md §2.1）。
    visualizer.handleToggleVisualizerStartupPrewarm(false);

    const motion = useMotionSettingsStore.getState();
    for (const surface of MOTION_SURFACE_IDS) {
        motion.handleToggleReducedMotionSurface(surface, true);
    }
};

export const useLowEndPreset = () => {
    const [applied, setApplied] = useState(false);
    const snapshotRef = useRef<LowEndSnapshot | null>(null);

    const apply = useCallback(() => {
        snapshotRef.current = readSnapshot();
        applyLowEnd();
        setApplied(true);
    }, []);

    const undo = useCallback(() => {
        if (snapshotRef.current) {
            restoreSnapshot(snapshotRef.current);
            snapshotRef.current = null;
        }
        setApplied(false);
    }, []);

    return { applied, apply, undo };
};

export const LowEndPresetRow: React.FC<{ option: SettingsOptionDef }> = ({ option }) => {
    const { t } = useTranslation();
    const { applied, apply, undo } = useLowEndPreset();

    return (
        <Row option={option} hint={t('options.lowEndPresetDesc')}>
            <Button variant={applied ? 'quiet' : 'primary'} onClick={applied ? undo : apply}>
                {applied ? t('options.lowEndPresetUndo') : t('options.lowEndPresetApply')}
            </Button>
        </Row>
    );
};

export default LowEndPresetRow;
