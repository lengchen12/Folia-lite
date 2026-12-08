import { create } from 'zustand';

// src/library/suites/bravais/useBravaisPlaylistOrderStore.ts
// M2-09 刀 B：歌单条目被上下移之后、写盘返回之前的那一小段，墙与列表都按这份草稿排。
// 只存 songId 顺序（不是 key），因为落盘写的就是 songIds；写完由调用方清掉，让快照自己接管。
// 失败时必须清掉——留着就会出现「界面顺序变了、磁盘没变」的假象。

type PlaylistOrderDraft = Record<string, string[]>;

type BravaisPlaylistOrderState = {
    orders: PlaylistOrderDraft;
    setOrder: (playlistId: string, songIds: string[]) => void;
    clearOrder: (playlistId: string) => void;
};

export const useBravaisPlaylistOrderStore = create<BravaisPlaylistOrderState>()((set, get) => ({
    orders: {},
    setOrder: (playlistId, songIds) => {
        set({ orders: { ...get().orders, [playlistId]: songIds } });
    },
    clearOrder: (playlistId) => {
        const { orders } = get();
        if (!(playlistId in orders)) return;
        const { [playlistId]: _dropped, ...rest } = orders;
        set({ orders: rest });
    },
}));
