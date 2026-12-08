import { useLocalFavorites } from '../../../hooks/useLocalFavorites';
import {
    LOCAL_FAVORITES_CHANGED,
    refreshLocalFavorites,
    toggleLocalFavorite,
} from '../../../services/localFavorites';

// src/library/suites/bravais/useBravaisFavorites.ts
// 列表行上的那颗红心：读写「我喜欢」歌单（本地曲库），与悬浮播放器、悬浮队列里那颗是同一份数据。
//
// 实现搬到 src/services/localFavorites.ts + src/hooks/useLocalFavorites.ts 了：
// 那两处不属于任何 suite，播放器与队列面板也要用同一份快照。这里只留旧名字，
// 免得集合页/歌手页/搜索页三处的 import 全部改写。

export { LOCAL_FAVORITES_CHANGED };
export const refreshBravaisFavorites = refreshLocalFavorites;
export const toggleBravaisFavorite = toggleLocalFavorite;
export const useBravaisFavorites = useLocalFavorites;
