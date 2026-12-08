import { create } from 'zustand';
import { NO_LYRICS_STATUS, type LyricsStatus } from '../utils/lyrics/lyricsStatus';

// src/stores/useLyricsStatusStore.ts
// 「当前这首歌的歌词是哪一种」的发布点。
//
// 为什么要有它：角标要挂在悬浮播放器（胶囊）上，而胶囊手里没有 LocalSong，也没有解析结果；
// 解析发生在 `usePlayerCore` 里，离胶囊很远。这里做成一个只写一次、读很多次的小 store：
// 解析完成时写一条，切歌/没有本地歌时清空，角标只订阅它。

export interface LyricsStatusState {
    songId: string | null;
    status: LyricsStatus;
    publish: (songId: string, status: LyricsStatus) => void;
    clear: () => void;
}

export const useLyricsStatusStore = create<LyricsStatusState>((set, get) => ({
    songId: null,
    status: NO_LYRICS_STATUS,
    publish: (songId, status) => {
        const current = get();
        if (current.songId === songId
            && current.status.granularity === status.granularity
            && current.status.provenance === status.provenance) {
            return;
        }
        set({ songId, status });
    },
    clear: () => {
        if (get().songId === null && get().status.granularity === null) return;
        set({ songId: null, status: NO_LYRICS_STATUS });
    },
}));

/** 非 React 侧（播放核）用这个写，避免每处都 getState()。 */
export const publishLyricsStatus = (songId: string, status: LyricsStatus): void => {
    useLyricsStatusStore.getState().publish(songId, status);
};

export const clearLyricsStatus = (): void => {
    useLyricsStatusStore.getState().clear();
};
