import { removeFromCache } from '../../../../services/db';
import type { CollectionMutationDeps, CollectionMutationOmni } from './collectionMutations.service';
import { useDailyRecommendationModeStore } from '../useDailyRecommendationModeStore';

// src/library/core/collection/mutations/collectionMutationDeps.service.ts
// 变更动作层的默认装配。离线版没有在线集合（没有平台、没有账号），`omni` 这一半的每个方法都不可能被调到：
// 控制器里全部调用点都以 `descriptor.source === 'online'` 为前提，而这样的 descriptor 已经无处产生。
// 所以这里不提供「答空的假实现」，而是掷出——真被调到就是有代码在造在线集合，应该立刻暴露。
// 缓存与每日推荐偏好照旧。单测直接注入假的依赖，不经过这里。

const offlineOnly = (name: string) => (): never => {
    throw new Error(`[LibraryUi] ${name} needs an online collection, and this build has none`);
};

const noOnlineCollections: CollectionMutationOmni = {
    canEditCollectionTracks: () => false,
    canSubscribeCollection: () => false,
    canDislikeCollectionSongs: () => false,
    getSubscriptionStatus: offlineOnly('getSubscriptionStatus'),
    subscribe: offlineOnly('subscribe'),
    likeSong: offlineOnly('likeSong'),
    updateCollectionTracks: offlineOnly('updateCollectionTracks'),
    dislikeSong: offlineOnly('dislikeSong'),
    getRecommendationHistoryDates: offlineOnly('getRecommendationHistoryDates'),
    getRecommendationHistorySongs: offlineOnly('getRecommendationHistorySongs'),
    getDailySongs: offlineOnly('getDailySongs'),
};

export const collectionMutationDeps: CollectionMutationDeps = {
    omni: noOnlineCollections,
    removeCacheEntry: removeFromCache,
    dailyMode: {
        read: () => {
            const { mode, styleSelection } = useDailyRecommendationModeStore.getState();
            return { prefersStyle: mode === 'style', styleSelection };
        },
        setPrefersStyle: prefersStyle => useDailyRecommendationModeStore.getState().setMode(prefersStyle ? 'style' : 'default'),
        noteStyleSelection: selection => useDailyRecommendationModeStore.getState().noteStyleSelection(selection),
        subscribe: listener => useDailyRecommendationModeStore.subscribe(listener),
    },
};
