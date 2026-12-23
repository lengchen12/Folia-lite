import { create } from 'zustand';

// src/stores/useLanRemotePanelStore.ts
// 「局域网遥控器」专用浮层：标题栏右上角的手机入口直接开这里，不再跳设置页；
// 设置页里的遥控器分组仍然保留，两处操作的是同一个主进程 hub。

type LanRemotePanelState = {
    open: boolean;
    openLanRemotePanel: () => void;
    closeLanRemotePanel: () => void;
};

export const useLanRemotePanelStore = create<LanRemotePanelState>((set) => ({
    open: false,
    openLanRemotePanel: () => set({ open: true }),
    closeLanRemotePanel: () => set({ open: false }),
}));

export const openLanRemotePanel = () => useLanRemotePanelStore.getState().openLanRemotePanel();
export const closeLanRemotePanel = () => useLanRemotePanelStore.getState().closeLanRemotePanel();
