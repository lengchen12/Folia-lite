import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import type { HomeViewTab } from '../../../types';
import type { LibraryHomeTabView } from './homeModel.contract';
import { resolveHomeTabs, translateHomeTabs } from './homeSources';
import { useHomeViewTabStore } from '../../../stores/useHomeViewTabStore';
import { getLocalLibraryAvailability } from '../../../services/localLibraryAvailability';

// src/library/core/home/useLibraryHomeSources.ts
// 首页的来源与一级页签：当前页签（首页页签 store 持有）、页签列表与不可用原因（规则在 core/home/homeSources，这里翻译）。
// 离线版只剩本地曲库一个来源，不再有在线账户 / 私人 FM / 探索 / Navidrome。
// 只订阅页签；别的 store 写入不会让首页重渲染。

export type LibraryHomeSources = {
    tab: HomeViewTab;
    setTab: (tab: HomeViewTab) => void;
    tabs: LibraryHomeTabView[];
};

export const useLibraryHomeSources = (): LibraryHomeSources => {
    const { t } = useTranslation();
    const { tab, setTab } = useHomeViewTabStore(useShallow(state => ({
        tab: state.homeViewTab,
        setTab: state.setHomeViewTab,
    })));

    const localAvailability = getLocalLibraryAvailability();
    const tabs = useMemo(() => translateHomeTabs(resolveHomeTabs({
        localAvailability: { supported: localAvailability.supported, reason: localAvailability.reason },
    }), t), [localAvailability.reason, localAvailability.supported, t]);

    return { tab, setTab, tabs };
};
