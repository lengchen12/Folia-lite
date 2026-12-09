import { create } from 'zustand';

// src/stores/useSongMatchPanelStore.ts
//
// 「匹配旧歌曲」面板的开关。挂法照 useLyricsRebuildPanelStore：面板挂在 AppOverlays 上，
// 从设置打开时先把设置关掉；如果面板是设置的子节点，关设置会连它一起卸载。
//
// 这里只有开/关，没有待匹配的曲目——面板一打开自己读两列，谁选的、选了哪条都属于组件自己的事。

type SongMatchPanelState = {
    open: boolean;
    openMatch: () => void;
    closeMatch: () => void;
};

export const useSongMatchPanelStore = create<SongMatchPanelState>()(set => ({
    open: false,
    openMatch: () => set({ open: true }),
    closeMatch: () => set({ open: false }),
}));

/** For callers outside React (the settings row). */
export const openSongMatch = (): void => {
    useSongMatchPanelStore.getState().openMatch();
};
