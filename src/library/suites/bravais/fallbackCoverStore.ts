import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';

// src/library/suites/bravais/fallbackCoverStore.ts
// 缺图卡片用的回退封面（≤5 张模糊封面）。舞台算一次放进这里，磁贴按 key 取一张——
// 磁贴有几十上百个，不能每个都自己去读队列或曲库。

export type FallbackCoverState = {
    /** 可以用的回退封面，按优先级排好（正在播放、队列、曲库里抽的） */
    urls: readonly string[];
    setUrls: (urls: readonly string[]) => void;
};

export const fallbackCoverStore = createStore<FallbackCoverState>(set => ({
    urls: [],
    setUrls: (urls) => {
        set(state => (sameUrls(state.urls, urls) ? state : { urls }));
    },
}));

const sameUrls = (a: readonly string[], b: readonly string[]): boolean => (
    a.length === b.length && a.every((url, index) => url === b[index])
);

export const setFallbackCovers = (urls: readonly string[]): void => {
    fallbackCoverStore.getState().setUrls(urls);
};

export const useFallbackCovers = (): readonly string[] => useStore(fallbackCoverStore, state => state.urls);
