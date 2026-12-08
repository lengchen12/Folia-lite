import { resolveSearchRoute, type SearchRoute } from '../../search/searchRoute';
import {
    bravaisSearchState,
    clearBravaisSearch,
    setBravaisSearchLyrics,
    setBravaisSearchMode,
    setBravaisSearchSort,
    setBravaisSearchView,
    submitBravaisSearch,
} from './bravaisSearchStore';
import { setBravaisSearchOpen } from './bravaisHomeUiStore';
import { useBravaisSeamStore } from './bravaisSeamLevel';

// src/library/suites/bravais/bravaisSearchRoute.ts
// 地址 → 首页搜索态的唯一写入口（M2-08 D）。宿主（useAppNavigation）只认地址，不认套件的 store：
// 它把解析出来的 SearchRoute 当 props 递下来，这里再落到 bravaisSearchStore，墙（BravaisSearch）随之重算。
// 反过来，缝里回车时这里把 store 里的词与范围拼回一份 SearchRoute，交回宿主去压历史。
//
// 三个函数刻意写成「幂等」：地址不变、重复调用也只写同样的值，恢复（刷新 / 后退 / 前进）与首次进入走同一条路。

/** 把地址里的搜索态落到 store：范围先写，提交时才算得出同一组 mode / sort。 */
export const applyBravaisSearchRoute = (route: SearchRoute): void => {
    setBravaisSearchMode(route.mode);
    setBravaisSearchSort(route.sort);
    setBravaisSearchView(route.view);
    setBravaisSearchLyrics(route.lyrics === true);
    submitBravaisSearch(route.query);
    setBravaisSearchOpen(true);
    // 搜索框长在缝里：缝停在上次折叠的 hidden 上时，刷新出来的搜索结果没有输入位可改范围。
    const seam = useBravaisSeamStore.getState();
    if (seam.level === 'hidden') seam.restore();
};

/**
 * 缝里此刻的词 + 范围（提交前的模式 / 排序也算），宿主据此压一条新地址。
 * 开关带上「关」这一位：只写 true 的话，宿主的第二次 resolve 会从上一次的地址里把 true 捡回来。
 */
export const composeBravaisSearchRoute = (query: string): SearchRoute | null => {
    const state = bravaisSearchState();
    return resolveSearchRoute({
        query,
        mode: state.mode,
        sort: state.sort,
        view: state.view,
        lyrics: state.lyrics,
    });
};

/** 退出搜索：地址由宿主退回搜索前的页面，套件这边把墙与结果一起收掉。 */
export const closeBravaisSearchState = (): void => {
    setBravaisSearchOpen(false);
    clearBravaisSearch();
};
