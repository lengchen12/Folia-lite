import { create } from 'zustand';

// src/stores/useSearchBoxStore.ts
//
// 双击 Ctrl 呼出的那个搜索框的开关。它不属于任何一页，所以状态放在 store 里：
// 快捷键监听、命令面板、将来的其他入口都只调这里的函数，不需要知道谁渲染了它。
//
// 「最多开一个」的约束不在这里，而在 useFloatingLayerStore：搜索框打开时 claim('search')，
// 于是队列浮层、歌词可视化浮层会被它顶掉（反过来也一样）。

type SearchBoxState = {
    open: boolean;
    openSearchBox: () => void;
    closeSearchBox: () => void;
    toggleSearchBox: () => void;
};

export const useSearchBoxStore = create<SearchBoxState>()((set, get) => ({
    open: false,
    openSearchBox: () => set({ open: true }),
    closeSearchBox: () => set({ open: false }),
    toggleSearchBox: () => set({ open: !get().open }),
}));

/** For callers outside React (global hotkey, command palette). */
export const openSearchBox = () => useSearchBoxStore.getState().openSearchBox();
export const closeSearchBox = () => useSearchBoxStore.getState().closeSearchBox();
export const toggleSearchBox = () => useSearchBoxStore.getState().toggleSearchBox();
