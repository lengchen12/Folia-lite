import { useEffect } from 'react';
import { create } from 'zustand';

// src/components/glass/useGlassPause.ts
//
// 「动画期间先别画折射」的全局开关。面板进出场、胶囊形变、拖拽这些阶段
// 玻璃的采样基准一直在动，画出来只会闪；统一暂停，停下来再开。
//
// 用计数器而不是布尔：可能同时有进出场和拖拽两处要求暂停。

type GlassPauseState = {
    count: number;
    begin: () => void;
    end: () => void;
};

export const useGlassPauseStore = create<GlassPauseState>()((set) => ({
    count: 0,
    begin: () => set(state => ({ count: state.count + 1 })),
    end: () => set(state => ({ count: Math.max(0, state.count - 1) })),
}));

/** 全局是否处于暂停期（供 useGlassSurface 读取）。 */
export const useGlassPaused = (): boolean => useGlassPauseStore(state => state.count > 0);

/** 面板侧：`useGlassPause(isAnimating)` 期间这块面板退回普通模糊。 */
export const useGlassPause = (active: boolean): void => {
    const begin = useGlassPauseStore(state => state.begin);
    const end = useGlassPauseStore(state => state.end);
    useEffect(() => {
        if (!active) return undefined;
        begin();
        return () => end();
    }, [active, begin, end]);
};

/** For code outside React: pause for a fixed window (e.g. a one-shot transition). */
export const pauseGlassFor = (ms: number): void => {
    const store = useGlassPauseStore.getState();
    store.begin();
    window.setTimeout(() => useGlassPauseStore.getState().end(), ms);
};
