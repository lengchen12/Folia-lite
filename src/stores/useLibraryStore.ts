import { create } from 'zustand';
import type React from 'react';

// src/stores/useLibraryStore.ts
// Library-side state. 离线版没有第二个曲库来源了：`navidromeEnabled` 恒为 false，`starredNavidromeSongIds`
// 恒为空，保留这两个字段只是因为外壳与设置页还读它们（删掉要连带改一圈签名，留待 O2e）。

type LibraryState = {
    navidromeEnabled: boolean;
    starredNavidromeSongIds: Set<string>;

    setNavidromeEnabledState: React.Dispatch<React.SetStateAction<boolean>>;
    setStarredNavidromeSongIds: React.Dispatch<React.SetStateAction<Set<string>>>;
};

const resolveNext = <T,>(next: React.SetStateAction<T>, previous: T): T => (
    typeof next === 'function' ? (next as (prev: T) => T)(previous) : next
);

export const useLibraryStore = create<LibraryState>((set, get) => ({
    navidromeEnabled: false,
    starredNavidromeSongIds: new Set(),

    setNavidromeEnabledState: (next) => set({ navidromeEnabled: resolveNext(next, get().navidromeEnabled) }),
    setStarredNavidromeSongIds: (next) => set({ starredNavidromeSongIds: resolveNext(next, get().starredNavidromeSongIds) }),
}));

/** Stable module-level setters, for callers that should not have to be handed one. */
export const setNavidromeEnabledState: React.Dispatch<React.SetStateAction<boolean>> = (next) => (
    useLibraryStore.getState().setNavidromeEnabledState(next)
);
export const setStarredNavidromeSongIds: React.Dispatch<React.SetStateAction<Set<string>>> = (next) => (
    useLibraryStore.getState().setStarredNavidromeSongIds(next)
);
