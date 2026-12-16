import React, { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { LibraryHomeSurfaceProps } from '../../core/suite/suite.contract';
import type { LibraryHomeTabKey } from '../../core/home/homeModel.contract';
import { useLibraryHomeSources } from '../../core/home/useLibraryHomeSources';
import { useAppNavigation } from '../../../hooks/useAppNavigation';

import { useLibraryHomeActions } from '../../core/home/useLibraryHomeActions';
import { useLibraryHomeDirectory } from '../../core/home/useLibraryHomeDirectory';
import { useLibraryHomeTabsRegistration } from '../../core/home/useLibraryHomeSurfaceRegistration';
import { setBravaisSearchOpen, useBravaisHomeUiStore } from './bravaisHomeUiStore';
import { subscribeBravaisHomeRowRequest, takeBravaisHomeRowRequest } from './bravaisHomeRowRequest';
import { useStateBravaisSearch } from './bravaisSearchStore';
import { applyBravaisSearchRoute, closeBravaisSearchState } from './bravaisSearchRoute';
import { useBravaisHomeChrome } from './useBravaisHomeChrome';
import { BravaisHomeLocal } from './BravaisHomeSources';
import BravaisSearch from './BravaisSearch';
import {
    markStartupHomeRowApplied,
    markStartupSurfaceReady,
    snapshotStartupReadiness,
    subscribeStartupReadiness,
} from '../../../services/startup/startupReadiness';

// src/library/suites/bravais/BravaisHome.tsx
// 首页 surface（B9，设计稿 §10.5）：只有一个本地页签，铺墙。绑定来自 core（来源与页签、首页资源与动作），
// 按当前来源挂一个来源组件（BravaisHomeSources），它把当前页签 / section 的卡片投影成首页层推进 stage store；
// 这里自己只渲染一个不可见的锚点。
// 切页签 = 换首页层（`home:<页签>`）：stage 整墙出场 → 入场；本地四行、Navidrome 的 section 是缝里的二级切换，不换层。
// 页签条交给首页 surface 句柄（useLibraryHomeTabsRegistration），命令面板的「打开本地…」写的是同一个页签。

const BravaisHome: React.FC<LibraryHomeSurfaceProps> = (props) => {
    const {
        localMusicState,
        setLocalMusicState,
        homeResources,
        directoryActions,
        onOpenGridView,
        isInteractive,
        declaredActions,
    } = props;
    const sources = useLibraryHomeSources();
    const { tab, setTab, tabs } = sources;
    const { scanPercent, snapshot: actionState } = useLibraryHomeActions(homeResources.actions);
    const { directoryKey, hiddenScope } = useLibraryHomeDirectory({
        localRow: localMusicState.activeRow,
    });

    const { navigateToLattice } = useAppNavigation();
    const selectTab = useCallback((key: LibraryHomeTabKey) => {
        // 离线版只剩「本地」一个页签（HomeViewTab 只有 'local'），键永远对得上；这里只挡别人的键。
        const target = tabs.at(0);
        if (!target || target.disabledReason) return false;
        props.onNativeTabSelected?.();
        setBravaisSearchOpen(false);
        setTab(key);
        return true;
    }, [navigateToLattice, setTab, tabs, props.onNativeTabSelected]);

    const chrome = useBravaisHomeChrome({
        tab,
        tabs,
        selectTab,
        scanPercent,
        scanning: Boolean(actionState.scan?.active),
        props,
    });
    // F6 的循环也交给句柄：模组的首页页面盖住首页时墙的按键监听让出，页面里按 F6 经句柄接着循环。
    useLibraryHomeTabsRegistration({ getState: () => ({ active: tab, tabs }), setTab: selectTab, cycleTab: chrome.cycleTab });
    const tabLabel = (key: LibraryHomeTabKey) => tabs.at(0)?.label ?? key;
    // 搜索是首页的一个状态：开着时首页层让位（它不再登记 'home' 槽位），搜索的墙接管这一层。
    // 只有「已经提交过查询」才让位——刚点开搜索框、还没回车时，墙还是原来那面首页墙。
    const searchOpen = useBravaisHomeUiStore(state => state.searchOpen);
    const searchSubmitted = useStateBravaisSearch(state => state.submitted !== null);
    const searchOwnsWall = searchOpen && searchSubmitted;
    // 搜索态的唯一真相是地址（宿主解析成 searchRoute 递下来）：这里只负责把它落到 store，route 变 null 就收掉。
    // 刷新、后退、命令窗口跳进来都走这一条，所以不在别处再写一份搜索状态。
    const searchRoute = props.searchRoute ?? null;
    useEffect(() => {
        if (searchRoute) {
            applyBravaisSearchRoute(searchRoute);
            return;
        }
        closeBravaisSearchState();
    }, [searchRoute]);
    // 别处（中间栏「看板」等）可以把本地区切到某一行：挂载时先消费待办，之后靠订阅。
    useEffect(() => {
        const apply = (row: number) => setLocalMusicState(previous => (previous.activeRow === row
            ? previous
            : { ...previous, activeRow: row as typeof previous.activeRow }));
        const initial = takeBravaisHomeRowRequest();
        if (initial !== null) apply(initial);
        const unsubscribe = subscribeBravaisHomeRowRequest(apply);
        markStartupHomeRowApplied();
        return unsubscribe;
    }, [setLocalMusicState]);
    // 启动门（home 落地面）：曲库首读完成 + 已接收启动行请求 + 首页墙真的画了一帧。
    const readiness = useSyncExternalStore(
        subscribeStartupReadiness,
        snapshotStartupReadiness,
        snapshotStartupReadiness,
    );
    useEffect(() => {
        if (!readiness.libraryLoaded || !readiness.homeRowApplied) return undefined;
        if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
            markStartupSurfaceReady('home');
            return undefined;
        }
        const frame = window.requestAnimationFrame(() => markStartupSurfaceReady('home'));
        return () => window.cancelAnimationFrame(frame);
    }, [readiness.libraryLoaded, readiness.homeRowApplied, localMusicState.activeRow]);
    const common = {
        chrome,
        directoryKey,
        hiddenScope,
        declaredActions,
        isInteractive,
        homeActions: homeResources.actions,
        onOpenGridView,
    };

    return (
        <div
            data-library-home="bravais"
            data-library-surface="home"
            data-ponder-page-scope="bravais-wall"
            aria-hidden
            className="pointer-events-none absolute inset-0"
        >
            <BravaisHomeLocal
                {...common}
                layerRegistration={!searchOwnsWall}
                meta={tabLabel('local')}
                localSongs={props.localSongs}
                localPlaylists={props.localPlaylists}
                catalog={props.localLibraryCatalog}
                activeRow={localMusicState.activeRow}
                setActiveRow={row => setLocalMusicState(previous => ({ ...previous, activeRow: row }))}
                treesResource={homeResources.localDirectoryTrees}
                directoryActions={directoryActions}
            />
            {searchOpen ? (
                <BravaisSearch
                    localSongs={props.localSongs}
                    catalog={props.localLibraryCatalog}
                    isInteractive={isInteractive}
                    search={chrome.search}
                    onOpenGridView={onOpenGridView}
                />
            ) : null}
        </div>
    );
};

export default BravaisHome;
