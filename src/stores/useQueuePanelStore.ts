import { create } from 'zustand';
import type { SongResult } from '../types';

// src/stores/useQueuePanelStore.ts
// 「播放队列」浮层的开合状态。
//
// 队列曾挂在播放面板的页签里，2026-11-21 那次改造把它掏出来做成独立浮层：
// 面板改成「歌曲信息」，队列有自己的窗口、自己的键盘规则（空格、上下、左右、Esc），
// 并且从任何视图都能打开（以前在首页点它会被「非播放页关面板」的 effect 立刻关掉）。
//
// 2026-11-26：智能歌单页的「列表展示这些歌」借用同一个浮层，所以这里多一个 preview。
// 有 preview 时面板读的是那一串歌，不是队列：没有正在播放的行，删除/拖动/保存一律不出现。

type QueuePanelState = {
    open: boolean;
    /** A list the panel is showing instead of the queue (the smart playlist page's section). */
    preview: SongResult[] | null;
    openQueuePanel: (preview?: SongResult[] | null) => void;
    closeQueuePanel: () => void;
    toggleQueuePanel: () => void;
};

export const useQueuePanelStore = create<QueuePanelState>()((set) => ({
    open: false,
    preview: null,
    openQueuePanel: (preview = null) => set({ open: true, preview }),
    closeQueuePanel: () => set({ open: false, preview: null }),
    toggleQueuePanel: () => set(state => ({ open: !state.open, preview: null })),
}));

export const openQueuePanel = (preview?: SongResult[] | null) => useQueuePanelStore.getState().openQueuePanel(preview);
export const closeQueuePanel = () => useQueuePanelStore.getState().closeQueuePanel();
