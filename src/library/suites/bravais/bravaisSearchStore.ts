import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { SearchMode, SearchResults, SearchSort, SearchView } from '../../search/searchLocalLibrary';
import { DEFAULT_SEARCH_MODE, DEFAULT_SEARCH_SORT, DEFAULT_SEARCH_VIEW } from '../../search/searchLocalLibrary';

// src/library/suites/bravais/bravaisSearchStore.ts
// 墙里的搜索状态（M2-08 B/C）：草稿词、已提交的那次查询（词 + 范围 + 排序）、以及结果的读法（墙 / 列表）。
// 搜索是 home 的一个状态而非 overlay：层里只存「提交过什么」，结果本身每次由 searchLocalLibrary 现算——
// 输入框逐键打字不进这里，回车才写 submitted（任务书：不逐键重排）。
// 模块作用域，缝（BravaisSeamSearch）、墙（BravaisSearch）、列表（BravaisListPanel）共用同一份。

export type BravaisSearchSubmission = {
    query: string;
    mode: SearchMode;
    sort: SearchSort;
    /** 也搜歌词（M3-07）：只在「全部 / 单曲」范围下有意义。 */
    lyrics: boolean;
};

type BravaisSearchState = {
    /** 输入框里的草稿词（逐键写，不触发查询）。 */
    draft: string;
    /** 回车提交过的那一次；null = 还没搜过（缝的搜索态未开始）。 */
    submitted: BravaisSearchSubmission | null;
    /** 范围：全部 / 单曲 / 专辑 / 艺术家。草稿阶段也能改，下一次提交才生效（改了就当作新查询）。 */
    mode: SearchMode;
    sort: SearchSort;
    /** 结果的读法：图片墙 / 列表。 */
    view: SearchView;
    /** 也搜歌词（M3-07）：提交时钉进 submitted，翻墙片不改它。 */
    lyrics: boolean;
    /** 最近一次算出来的结果（墙与列表共用，避免两处各算一遍）。 */
    results: SearchResults | null;
};

export const useBravaisSearchStore = createStore<BravaisSearchState>(() => ({
    draft: '',
    submitted: null,
    mode: DEFAULT_SEARCH_MODE,
    sort: DEFAULT_SEARCH_SORT,
    view: DEFAULT_SEARCH_VIEW,
    lyrics: false,
    results: null,
}));

export const useStateBravaisSearch = <T,>(selector: (state: BravaisSearchState) => T): T => (
    useStore(useBravaisSearchStore, selector)
);

export const bravaisSearchState = () => useBravaisSearchStore.getState();

/** 打字：只动草稿。 */
export const setBravaisSearchDraft = (draft: string) => {
    if (useBravaisSearchStore.getState().draft !== draft) useBravaisSearchStore.setState({ draft });
};

/** 范围 / 排序：改了就不再是「已提交的那次」，但结果留着，等下一次回车重算。 */
export const setBravaisSearchMode = (mode: SearchMode) => {
    if (useBravaisSearchStore.getState().mode !== mode) useBravaisSearchStore.setState({ mode });
};

export const setBravaisSearchSort = (sort: SearchSort) => {
    if (useBravaisSearchStore.getState().sort !== sort) useBravaisSearchStore.setState({ sort });
};

export const setBravaisSearchView = (view: SearchView) => {
    if (useBravaisSearchStore.getState().view !== view) useBravaisSearchStore.setState({ view });
};

/** 也搜歌词的开关：改了就当作新查询，下一次提交（或地址重写）才生效。 */
export const setBravaisSearchLyrics = (lyrics: boolean) => {
    if (useBravaisSearchStore.getState().lyrics !== lyrics) useBravaisSearchStore.setState({ lyrics });
};

/**
 * 回车：把草稿词与此刻的范围 / 排序钉成一次提交。空词的提交等于「退回没搜过」，墙随之退回首页。
 * 返回是否真的产生了一次新查询（重复回车同一词同范围同排序时返回 false，调用方据此决定要不要重算）。
 */
export const submitBravaisSearch = (query: string): boolean => {
    const state = useBravaisSearchStore.getState();
    const trimmed = query.trim();
    if (!trimmed) {
        if (!state.submitted && !state.results) return false;
        useBravaisSearchStore.setState({ submitted: null, results: null, draft: '' });
        return false;
    }
    const next: BravaisSearchSubmission = { query: trimmed, mode: state.mode, sort: state.sort, lyrics: state.lyrics };
    const same = state.submitted !== null
        && state.submitted.query === next.query
        && state.submitted.mode === next.mode
        && state.submitted.sort === next.sort
        && state.submitted.lyrics === next.lyrics;
    useBravaisSearchStore.setState({ draft: trimmed, submitted: next });
    return !same;
};

/** 把算好的结果放回 store（墙与列表都从这里读）。 */
export const setBravaisSearchResults = (results: SearchResults | null) => {
    if (useBravaisSearchStore.getState().results !== results) useBravaisSearchStore.setState({ results });
};

/** 退出搜索：草稿、提交、结果一起清掉（缝随之收起，墙回到首页）。 */
export const clearBravaisSearch = () => {
    const state = useBravaisSearchStore.getState();
    if (!state.draft && !state.submitted && !state.results) return;
    useBravaisSearchStore.setState({ draft: '', submitted: null, results: null });
};
