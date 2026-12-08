import { useEffect, useSyncExternalStore } from 'react';
import type { SongRating } from '../services/ratingNames';
import {
    LOCAL_FAVORITES_CHANGED,
    localFavoritesEmpty,
    readLocalFavorites,
    refreshLocalFavorites,
    subscribeLocalFavorites,
} from '../services/localFavorites';

// src/hooks/useLocalFavorites.ts
// 给任何组件读「我喜欢」用的绑定：模块级快照 + useSyncExternalStore。
// 首次挂载读一次；之后靠 LOCAL_FAVORITES_CHANGED（播放器点红心、列表点红心、导入/扫描）重新读。

/** 每首歌几颗心；列表/队列/历史用它画评级图标。 */
export const useLocalRatings = (): ReadonlyMap<string, SongRating> => {
    const ratings = useSyncExternalStore(
        subscribeLocalFavorites,
        () => readLocalFavorites().ratings,
        () => localFavoritesEmpty().ratings,
    );

    useEffect(() => {
        void refreshLocalFavorites();
        const onChange = () => { void refreshLocalFavorites(); };
        window.addEventListener(LOCAL_FAVORITES_CHANGED, onChange);
        return () => window.removeEventListener(LOCAL_FAVORITES_CHANGED, onChange);
    }, []);

    return ratings;
};

export const useLocalFavorites = (): ReadonlySet<string> => {
    const liked = useSyncExternalStore(
        subscribeLocalFavorites,
        () => readLocalFavorites().liked,
        () => localFavoritesEmpty().liked,
    );

    useEffect(() => {
        void refreshLocalFavorites();
        const onChange = () => { void refreshLocalFavorites(); };
        window.addEventListener(LOCAL_FAVORITES_CHANGED, onChange);
        return () => window.removeEventListener(LOCAL_FAVORITES_CHANGED, onChange);
    }, []);

    return liked;
};
