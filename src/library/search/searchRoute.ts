import {
    DEFAULT_SEARCH_MODE,
    DEFAULT_SEARCH_SORT,
    DEFAULT_SEARCH_VIEW,
    isSearchMode,
    isSearchSort,
    isSearchView,
    type SearchMode,
    type SearchSort,
    type SearchView,
} from './searchLocalLibrary';
import type { SearchRoute } from '../core/search/search.contract';

// src/library/search/searchRoute.ts
// 首页搜索态的地址形态（M2-08 D）。搜索从一张独立页面收成首页的一个状态之后，地址是这份状态唯一的真相
// 来源：刷新、前进后退、从命令窗口跳进来都走同一条恢复路线，宿主不必再往 history.state 里塞一份平行的
// 搜索快照——旧 SearchNavigationState.search 和 store 对不上时，没人说得清哪一份是真的。
//
// 形态：`#search/<encodeURIComponent(词)>?mode=&sort=&view=`。三个范围字段总是写全，读的时候缺了或坏了
// 就落回默认值，这样手改地址、老链接都不会把首页弄崩。

export type { SearchRoute };

/**
 * 只给词的调用（命令窗口的「搜索歌曲」）：范围按默认值补齐。
 * 从缝里提交时套件给的是完整的一份，用户刚选的模式 / 排序不会在这里被抹掉。
 */
export type SearchRouteInput = {
    query: string;
    mode?: SearchMode;
    sort?: SearchSort;
    view?: SearchView;
    lyrics?: boolean;
};

export const SEARCH_ROUTE_PREFIX = '#search/';

const MODE_PARAM = 'mode';
const SORT_PARAM = 'sort';
const VIEW_PARAM = 'view';
const LYRICS_PARAM = 'lyrics';

export const buildSearchHash = (route: SearchRoute): string => {
    const params = new URLSearchParams({
        [MODE_PARAM]: route.mode,
        [SORT_PARAM]: route.sort,
        [VIEW_PARAM]: route.view,
    });
    // 只在打开时写这一位：老地址（没有 lyrics=）读出来仍然是关，已有链接的字节不用变。
    if (route.lyrics) params.set(LYRICS_PARAM, '1');
    return `${SEARCH_ROUTE_PREFIX}${encodeURIComponent(route.query)}?${params.toString()}`;
};

/** 不是搜索地址（或者词是空的）时为 null：调用方据此判断「现在有没有搜索态」，不必再看别的地方。 */
export const parseSearchHash = (hash: string): SearchRoute | null => {
    if (typeof hash !== 'string' || !hash.startsWith(SEARCH_ROUTE_PREFIX)) return null;
    const rest = hash.slice(SEARCH_ROUTE_PREFIX.length);
    const separator = rest.indexOf('?');
    const encodedQuery = separator === -1 ? rest : rest.slice(0, separator);
    const params = new URLSearchParams(separator === -1 ? '' : rest.slice(separator + 1));
    let query: string;
    try {
        query = decodeURIComponent(encodedQuery).trim();
    } catch {
        // 手改坏了的百分号编码当作没有搜索态：地址解析不该让首页挂掉。
        return null;
    }
    if (!query) return null;
    const mode = params.get(MODE_PARAM);
    const sort = params.get(SORT_PARAM);
    const view = params.get(VIEW_PARAM);
    const lyrics = params.get(LYRICS_PARAM) === '1';
    return {
        query,
        mode: isSearchMode(mode) ? mode : DEFAULT_SEARCH_MODE,
        sort: isSearchSort(sort) ? sort : DEFAULT_SEARCH_SORT,
        view: isSearchView(view) ? view : DEFAULT_SEARCH_VIEW,
        // 关着的时候不写这一位：与 buildSearchHash 的「只在打开时写」对称，往返比较不会多出一个键。
        ...(lyrics ? { lyrics: true } : {}),
    };
};

/**
 * 补齐一次搜索的四个字段。fallback 是「上一次」的那份：命令窗口只给词时，沿用墙上正开着的范围，
 * 而不是每次打回默认值（用户选了「专辑」之后从命令窗口再搜一次，还是看专辑）。
 */
export const resolveSearchRoute = (
    input: SearchRouteInput,
    fallback: SearchRoute | null = null,
): SearchRoute | null => {
    const query = input.query.trim();
    if (!query) return null;
    // 显式的 false 与「没提」不一样：缝里关掉开关时走的是同一条 resolve（先拼一份、导航层再拼一次），
    // 如果这里把 false 抹成「没提」，上一次的 lyrics: true 会从 fallback 里回来，开关就关不掉了。
    const lyrics = input.lyrics ?? fallback?.lyrics ?? false;
    return {
        query,
        mode: input.mode ?? fallback?.mode ?? DEFAULT_SEARCH_MODE,
        sort: input.sort ?? fallback?.sort ?? DEFAULT_SEARCH_SORT,
        view: input.view ?? fallback?.view ?? DEFAULT_SEARCH_VIEW,
        ...(lyrics ? { lyrics: true } : input.lyrics === false ? { lyrics: false } : {}),
    };
};
