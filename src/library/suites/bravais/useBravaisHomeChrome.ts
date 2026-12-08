import { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { LibraryHomeSurfaceProps } from '../../core/suite/suite.contract';
import type { LibraryHomeTabKey, LibraryHomeTabView } from '../../core/home/homeModel.contract';
import type { BravaisSeamTab } from './bravaisLayer';
import type { BravaisHomeSearch, BravaisHomeTool } from './bravaisHomeModels';
import { cycleHomeSeamTab, projectHomeSeamTabs } from './bravaisHomeProjection';
import { setBravaisSearchOpen, useBravaisHomeUiStore } from './bravaisHomeUiStore';
import { applyBravaisSearchRoute, composeBravaisSearchRoute } from './bravaisSearchRoute';
import { useBravaisSeamStore } from './bravaisSeamLevel';
import { selectBravaisHasCurrentSong } from './bravaisBack';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';

// src/library/suites/bravais/useBravaisHomeChrome.ts
// 首页缝里与来源无关的那一部分（设计稿 §10.5）：两个一级页签与 F6 的循环、全局搜索框（回车把词与范围交给宿主，
// 搜索态落在 #search/… 上，结果墙回到首页这面墙）、app 级入口（打开队列 = 整墙切到 Lattice、回到播放页、舞台播放器、
// 设置）与扫描进度。各来源的墙（BravaisHomeSources）在它之上补自己的二级切换、「⋯」与刷新。
// 回调身份稳定（latest-ref），层描述不因它们换身份。

export type BravaisHomeChrome = {
    title: string;
    tabs: readonly BravaisSeamTab[];
    onSelectTab: (key: string) => void;
    cycleTab: (delta: 1 | -1) => boolean;
    /** 搜索放最前，app 级入口放最后；来源自己的按钮插在中间。 */
    searchTool: BravaisHomeTool;
    appTools: readonly BravaisHomeTool[];
    search: BravaisHomeSearch;
    /** 本地导入 / 重扫时的扫描进度（没有在扫描时为 null）。 */
    scan: string | null;
};

type ChromeProps = Pick<
    LibraryHomeSurfaceProps,
    | 'onSearchCommitted' | 'onSearchExit' | 'onOpenLattice' | 'onBackToPlayer' | 'onOpenStagePlayer' | 'stageEnabled' | 'stageIsActive' | 'onOpenSettings'
    | 'localSongs' | 'localLibraryCatalog'
    | 'extraTabs'
>;

export const useBravaisHomeChrome = ({
    tab,
    tabs,
    selectTab,
    scanPercent,
    scanning,
    props,
}: {
    tab: LibraryHomeTabKey;
    tabs: readonly LibraryHomeTabView[];
    selectTab: (key: LibraryHomeTabKey) => boolean;
    scanPercent: number;
    scanning: boolean;
    props: ChromeProps;
}): BravaisHomeChrome => {
    const { t } = useTranslation();
    const searchOpen = useBravaisHomeUiStore(state => state.searchOpen);
    const latest = useRef({ tab, tabs, selectTab, props });
    latest.current = { tab, tabs, selectTab, props };

    // 扩展页签（模组的首页页面）交给宿主打开；原生页签走 selectTab（收起搜索框、通知宿主关掉开着的页面）。
    const selectSeamTab = useCallback((key: string): boolean => {
        const extra = latest.current.props.extraTabs?.find(tab => tab.id === key);
        if (!extra) return latest.current.selectTab(key as LibraryHomeTabKey);
        extra.select();
        return true;
    }, []);
    const onSelectTab = useCallback((key: string) => {
        selectSeamTab(key);
    }, [selectSeamTab]);
    // F6 与网格首页的 Tab 循环一样把扩展页签也排进来（在原生页签后面）。
    const cycleTab = useCallback((delta: 1 | -1) => {
        const { tab: current, tabs: all, props: host } = latest.current;
        const next = cycleHomeSeamTab(all, current, host.extraTabs ?? [], delta);
        return next ? selectSeamTab(next) : false;
    }, [selectSeamTab]);

    const seamTabs = useMemo<BravaisSeamTab[]>(() => projectHomeSeamTabs(tabs, tab, props.extraTabs), [tab, tabs, props.extraTabs]);

    // M2-08 D：回车不再只是往 store 里写词——搜索态在地址里，得由宿主压一条 #search/… 记录。
    // 套件只把「词 + 缝里选好的范围」拼成一份交出去；宿主没接（单独挂载的墙 / 单测）时就地落地，
    // 结果墙照样出来，只是地址不动。
    const submitSearch = useCallback((query: string) => {
        const route = composeBravaisSearchRoute(query);
        if (!route) return;
        const commit = latest.current.props.onSearchCommitted;
        if (commit) {
            commit(route);
            return;
        }
        applyBravaisSearchRoute(route);
    }, []);

    const search = useMemo<BravaisHomeSearch>(() => ({
        title: t('libraryBravaisHome.search'),
        placeholder: t('libraryBravaisHome.searchPlaceholder'),
        hint: t('libraryBravaisHome.searchHint'),
        submitLabel: t('libraryBravaisHome.searchSubmit'),
        closeLabel: t('libraryBravaisHome.searchClose'),
        onSubmit: query => { submitSearch(query); },
        // 有 onExit 才设：缝据此知道「关掉搜索」要连地址一起退回，而不是只收自己的状态。
        ...(props.onSearchExit ? { onExit: () => latest.current.props.onSearchExit?.() } : {}),
    }), [submitSearch, t, props.onSearchExit]);

    const searchTool = useMemo<BravaisHomeTool>(() => ({
        id: 'search',
        // 与「过滤当前页」区分：工具格里的这一格是去在线平台搜索（切到搜索页），不是收窄这面墙。
        label: t('libraryBravaisHome.searchOnline'),
        pressed: searchOpen,
        run: () => {
            const seam = useBravaisSeamStore.getState();
            if (seam.level === 'hidden') seam.restore();
            setBravaisSearchOpen(!useBravaisHomeUiStore.getState().searchOpen);
        },
    }), [searchOpen, t]);

    const { onOpenLattice, onBackToPlayer, onOpenStagePlayer, stageEnabled, stageIsActive, onOpenSettings } = props;
    const stageActive = Boolean(stageIsActive);
    const hasLattice = Boolean(onOpenLattice);
    const hasStage = Boolean(onOpenStagePlayer && stageEnabled);
    const hasSettings = Boolean(onOpenSettings);
    // 「回到播放页」与左上角返回同一个判断：有当前歌曲才显示（没有歌时去的是空的播放页）。
    const hasCurrentSong = usePlaybackStore(selectBravaisHasCurrentSong);
    const hasPlayer = Boolean(onBackToPlayer) && hasCurrentSong;
    const appTools = useMemo<BravaisHomeTool[]>(() => {
        const tools: BravaisHomeTool[] = [];
        if (hasLattice) tools.push({ id: 'queue', label: t('home.lattice'), run: () => latest.current.props.onOpenLattice?.() });
        if (hasPlayer) tools.push({ id: 'player', label: t('libraryBravaisHome.backToPlayer'), run: () => latest.current.props.onBackToPlayer() });
        // fb11：舞台开着时它单独占工具格最上面一行（图标 + 短名「舞台」），active 与 grid 的 data-stage-active 同义。
        if (hasStage) tools.push({ id: 'stage', label: t('libraryBravaisHome.stagePlayer'), shortLabel: t('libraryBravaisHome.stageShort'), active: stageActive, run: () => latest.current.props.onOpenStagePlayer?.() });
        // 新版本说明在设置的「帮助」页（默认页）顶部，打开设置即视为看过。
        if (hasSettings) tools.push({
            id: 'settings',
            label: t('libraryBravaisHome.settings'),
            run: () => latest.current.props.onOpenSettings?.('help'),
        });
        return tools;
    }, [hasLattice, hasPlayer, hasSettings, hasStage, stageActive, t]);

    const scan = scanning ? t('libraryBravaisHome.scanProgress', { percent: scanPercent }) : null;

    return useMemo(() => ({
        title: t('libraryBravais.homeTitle'),
        tabs: seamTabs,
        onSelectTab,
        cycleTab,
        searchTool,
        appTools,
        search,
        scan,
    }), [appTools, cycleTab, onSelectTab, scan, search, searchTool, seamTabs, t]);
};
