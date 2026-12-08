import { create } from 'zustand';

// src/stores/useStemMixerPanelStore.ts
// 「分轨调音台」浮层：以前它只是音效窗口里的一节，用户找不到（M2-36 的结论）。
// 现在它有自己的壳与入口（音量胶囊、命令面板、设置页都只翻这个开关），
// 并和其它临时浮层共用「最多开一个」的规则。

type StemMixerPanelState = {
    open: boolean;
    openStemMixerPanel: () => void;
    closeStemMixerPanel: () => void;
    toggleStemMixerPanel: () => void;
};

export const useStemMixerPanelStore = create<StemMixerPanelState>((set) => ({
    open: false,
    openStemMixerPanel: () => set({ open: true }),
    closeStemMixerPanel: () => set({ open: false }),
    toggleStemMixerPanel: () => set(state => ({ open: !state.open })),
}));

/** For callers outside React: the volume capsule, the palette and the settings row all go through here. */
export const openStemMixerPanel = () => useStemMixerPanelStore.getState().openStemMixerPanel();
export const closeStemMixerPanel = () => useStemMixerPanelStore.getState().closeStemMixerPanel();
export const toggleStemMixerPanel = () => useStemMixerPanelStore.getState().toggleStemMixerPanel();
