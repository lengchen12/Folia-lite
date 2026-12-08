import { create } from 'zustand';
import type { SongResult } from '../types';

// src/stores/useSectionWhyStore.ts
// 「为什么看到这些歌」浮层要回答的那一组歌。
//
// 它不属于视图状态（关掉面板就没了），也不该存进 discover 的 store：面板在 App 里渲染，
// 打开它的地方是墙面上的一个标题按钮，两者之间只该有一个字符串数组的距离。
// 面板自己读每首歌的打分与计数，这里只留「问的是哪一批」。

type SectionWhyState = {
    /** The songs the panel explains; null when it is closed. */
    songs: SongResult[] | null;
    /** Where they came from (the playlist's name), so the panel can say what it is explaining. */
    playlistTitle: string | null;
    /** The text the section's heading card shows, when it has one: the panel prints it in full. */
    note: string | null;
    openSectionWhy: (songs: SongResult[], playlistTitle: string, note?: string | null) => void;
    closeSectionWhy: () => void;
};

export const useSectionWhyStore = create<SectionWhyState>()(set => ({
    songs: null,
    playlistTitle: null,
    note: null,
    openSectionWhy: (songs, playlistTitle, note = null) => set({ songs, playlistTitle, note }),
    closeSectionWhy: () => set({ songs: null, playlistTitle: null, note: null }),
}));

export const openSectionWhy = (songs: SongResult[], playlistTitle: string, note?: string | null) => (
    useSectionWhyStore.getState().openSectionWhy(songs, playlistTitle, note)
);
