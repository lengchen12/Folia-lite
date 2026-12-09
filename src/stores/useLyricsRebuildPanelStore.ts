import { create } from 'zustand';
import type { LocalSong } from '../types';

// src/stores/useLyricsRebuildPanelStore.ts
//
// 「重构歌词」面板的开关。面板挂在 AppOverlays 上而不是挂在设置里：从设置打开时我们要先把
// 设置关掉，如果面板是设置的子节点，关设置会连它一起卸载。放在全局还有一个好处：执行期间
// 关掉面板不会打断任务（任务本身在 useLyricsRebuildJobStore 里跑）。

type LyricsRebuildPanelState = {
    open: boolean;
    /** 只扫这几首（歌词工作台的单曲入口）；null = 全库。 */
    scopeSongs: LocalSong[] | null;
    openRebuild: (songs?: LocalSong[]) => void;
    closeRebuild: () => void;
};

export const useLyricsRebuildPanelStore = create<LyricsRebuildPanelState>()(set => ({
    open: false,
    scopeSongs: null,
    openRebuild: (songs) => set({ open: true, scopeSongs: songs ?? null }),
    closeRebuild: () => set({ open: false }),
}));

/** For callers outside React (command palette, menu actions). */
export const openLyricsRebuild = (songs?: LocalSong[]): void => {
    useLyricsRebuildPanelStore.getState().openRebuild(songs);
};
