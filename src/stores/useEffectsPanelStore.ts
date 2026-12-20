import { create } from 'zustand';

// src/stores/useEffectsPanelStore.ts
// 「歌词可视化」浮层：场景、歌词样式、背景类型与声音那几块从播放面板里搬出来以后，
// 由它自己的一只壳承载。命令面板与悬浮播放器的槽位都只翻这个开关。

type EffectsPanelState = {
    open: boolean;
    openEffectsPanel: () => void;
    closeEffectsPanel: () => void;
    toggleEffectsPanel: () => void;
};

export const useEffectsPanelStore = create<EffectsPanelState>((set) => ({
    open: false,
    openEffectsPanel: () => set({ open: true }),
    closeEffectsPanel: () => set({ open: false }),
    toggleEffectsPanel: () => set(state => ({ open: !state.open })),
}));

/** For callers outside React: the slot row and the palette command both go through here. */
export const openEffectsPanel = () => useEffectsPanelStore.getState().openEffectsPanel();
export const closeEffectsPanel = () => useEffectsPanelStore.getState().closeEffectsPanel();
export const toggleEffectsPanel = () => useEffectsPanelStore.getState().toggleEffectsPanel();
