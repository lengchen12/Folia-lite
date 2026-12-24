import { create } from 'zustand';

// src/stores/useFileReconcilePanelStore.ts
// 「文件对账」面板的开关。从设置里打开时先关设置，面板挂在 AppOverlays 上。

type FileReconcilePanelState = {
    open: boolean;
    openPanel: () => void;
    closePanel: () => void;
};

export const useFileReconcilePanelStore = create<FileReconcilePanelState>()(set => ({
    open: false,
    openPanel: () => set({ open: true }),
    closePanel: () => set({ open: false }),
}));

/** For callers outside React (the settings row). */
export const openFileReconcile = (): void => {
    useFileReconcilePanelStore.getState().openPanel();
};
