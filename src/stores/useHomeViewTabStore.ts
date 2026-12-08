import { create } from 'zustand';
import { setStoredString } from './storagePrimitives';
import type { HomeViewTab } from '../types';

const LAST_HOME_VIEW_TAB_KEY = 'last_home_view_tab';

// src/stores/useHomeViewTabStore.ts
// 首页选中的页签。它原先寄在 useSearchNavigationStore 里，只因为两者都是「首页的导航状态」；
// M2-08 D 把搜索收成首页的一个状态之后，那个 store 只剩搜索一件事，页签搬到这里单独一个 store
// （`src/library/core/home/useLibraryHomeSources` 与命令面板的「选首页页签」都读它）。
// 离线版只有一个页签：老版本存在这个键里的 'playlist' / 'navidrome' 等值一律读成 'local'，不回写。

interface HomeViewTabState {
    homeViewTab: HomeViewTab;
    setHomeViewTab: (tab: HomeViewTab) => void;
}

export const useHomeViewTabStore = create<HomeViewTabState>(set => ({
    homeViewTab: 'local',
    setHomeViewTab: tab => {
        setStoredString(LAST_HOME_VIEW_TAB_KEY, tab);
        set({ homeViewTab: tab });
    },
}));
