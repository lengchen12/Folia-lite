// src/stores/useImmersiveGlassStore.ts
// 「沉浸光感」——真正按边缘法线弯折 backdrop 的光学玻璃，用来取代
// 「半透明底色 + 高斯模糊」这种亚克力材质。
//
// 现在是悬浮播放胶囊的皮，但定位是全局材质：键名不带 capsule，设置项放在「外观」页。
// 只有三个参数对外，都是「调一下立刻看得出来」的：折射强度、玻璃厚度、底色浓淡。
// 色温、倒角曲线、位移图分辨率这些是工程参数，不给用户。

import { create } from 'zustand';
import { getStoredJson, setStoredJson } from './storagePrimitives';

/** 开关与三个参数存在同一个 JSON 值里，一个键就够，也方便随外观配置一起搬。 */
export const IMMERSIVE_GLASS_STORAGE_KEY = 'immersive_glass_v1';

export const IMMERSIVE_GLASS_STRENGTH = { min: 0, max: 100, defaultValue: 50 } as const;
export const IMMERSIVE_GLASS_BEVEL = { min: 6, max: 20, defaultValue: 14 } as const;
export const IMMERSIVE_GLASS_TINT = { min: 0, max: 60, defaultValue: 18 } as const;
export const IMMERSIVE_GLASS_BLUR = { min: 0, max: 6, defaultValue: 2 } as const;
export const IMMERSIVE_GLASS_WARP = { min: 0, max: 100, defaultValue: 45 } as const;
export const IMMERSIVE_GLASS_ECHO = { min: 0, max: 100, defaultValue: 0 } as const;

const clampTo = (value: unknown, range: { min: number; max: number; defaultValue: number }) => {
    const numeric = typeof value === 'number' && Number.isFinite(value) ? value : range.defaultValue;
    return Math.min(range.max, Math.max(range.min, Math.round(numeric)));
};

interface PersistedImmersiveGlass {
    enabled: boolean;
    strength: number;
    bevel: number;
    tint: number;
    blur: number;
    warp: number;
    echo: number;
}

const readPersisted = (): PersistedImmersiveGlass => {
    const saved = getStoredJson<Partial<PersistedImmersiveGlass>>('immersive_glass_v1', {});

    return {
        enabled: typeof saved.enabled === 'boolean' ? saved.enabled : true,
        strength: clampTo(saved.strength, IMMERSIVE_GLASS_STRENGTH),
        bevel: clampTo(saved.bevel, IMMERSIVE_GLASS_BEVEL),
        tint: clampTo(saved.tint, IMMERSIVE_GLASS_TINT),
        blur: clampTo(saved.blur, IMMERSIVE_GLASS_BLUR),
        warp: clampTo(saved.warp, IMMERSIVE_GLASS_WARP),
        echo: clampTo(saved.echo, IMMERSIVE_GLASS_ECHO),
    };
};

const initial = readPersisted();

const writePersisted = (next: PersistedImmersiveGlass) => {
    setStoredJson('immersive_glass_v1', next);
};

export interface ImmersiveGlassState extends PersistedImmersiveGlass {
    setImmersiveGlass: (enabled: boolean) => void;
    setImmersiveStrength: (strength: number) => void;
    setImmersiveBevel: (bevel: number) => void;
    setImmersiveTint: (tint: number) => void;
    setImmersiveBlur: (blur: number) => void;
    setImmersiveWarp: (warp: number) => void;
    setImmersiveEcho: (echo: number) => void;
}

const commit = (patch: Partial<PersistedImmersiveGlass>) => {
    const next: PersistedImmersiveGlass = {
        enabled: patch.enabled ?? useImmersiveGlassStore.getState().enabled,
        strength: clampTo(patch.strength ?? useImmersiveGlassStore.getState().strength, IMMERSIVE_GLASS_STRENGTH),
        bevel: clampTo(patch.bevel ?? useImmersiveGlassStore.getState().bevel, IMMERSIVE_GLASS_BEVEL),
        tint: clampTo(patch.tint ?? useImmersiveGlassStore.getState().tint, IMMERSIVE_GLASS_TINT),
        blur: clampTo(patch.blur ?? useImmersiveGlassStore.getState().blur, IMMERSIVE_GLASS_BLUR),
        warp: clampTo(patch.warp ?? useImmersiveGlassStore.getState().warp, IMMERSIVE_GLASS_WARP),
        echo: clampTo(patch.echo ?? useImmersiveGlassStore.getState().echo, IMMERSIVE_GLASS_ECHO),
    };

    writePersisted(next);
    useImmersiveGlassStore.setState(next);
};

export const useImmersiveGlassStore = create<ImmersiveGlassState>(() => ({
    ...initial,
    setImmersiveGlass: (enabled) => commit({ enabled }),
    setImmersiveStrength: (strength) => commit({ strength }),
    setImmersiveBevel: (bevel) => commit({ bevel }),
    setImmersiveTint: (tint) => commit({ tint }),
    setImmersiveBlur: (blur) => commit({ blur }),
    setImmersiveWarp: (warp) => commit({ warp }),
    setImmersiveEcho: (echo) => commit({ echo }),
}));
