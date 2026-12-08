// src/library/suites/bravais/middleBarSeamPanel.tsx
//
// 首页中间控制栏（竖版 380 / 横版）的接线层：
// 把 seam 手里的 `layer.seam.home` 摊成 MiddleBar 的 props。组件本身不认识 seam，也不认识播放器。
//
// 分工：
// - 文案：问候 / 一言来自 useDailyLine()（本地池，零出网）；导航与工具名沿用 seam 已经翻译好的 label。
// - 播放：`playing` 读播放器的显示状态（与聚焦卡同一套选择器），`onPlayPause` 走宿主给舞台的开关。
// - 四向模式：熟悉 / 陌生 / 随机交给 useModePress（单击抽队起播，本模式已点亮时单击会提示
//   「再点一次清空」，两秒内第二下清空并停播）；队列节点照常打开队列，不走这套。
// - 「更多」复用首页原有的工具菜单：把 BravaisSeamHomeTools 挂在右下角的一格隐形 dock 上，
//   只借用它的菜单（菜单本身有 Esc、点外收起、aria 与样式），工具格本体 CSS 隐掉。

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppViewStore } from '../../../stores/useAppViewStore';
import { createPortal } from 'react-dom';
import { useGlassDaylight } from '../../../components/glass/useGlassDaylight';
import { useGlassSurface } from '../../../components/glass/useGlassSurface';
import { PlayerState } from '../../../types';
import { selectDisplayPlayerState, usePlaybackStore } from '../../../stores/usePlaybackStore';
import { useLibraryWallLookStore } from '../../../stores/useLibraryWallLookStore';
import { useAudioSettingsStore } from '../../../stores/useAudioSettingsStore';
import { setStatusMessage } from '../../../stores/useStatusMessageStore';
import { useModePress } from '../../../player/useModePress';
import { SHUFFLE_QUEUE_SIZES, SHUFFLE_QUEUE_TARGETS } from '../../../services/shuffleQueue';
import type { BravaisLayer } from './bravaisLayer';
import type { BravaisHomeSeam } from './bravaisHomeModels';
import BravaisSeamHomeTools from './BravaisSeamHomeTools';
import { setBravaisHomePopover, useBravaisHomeUiStore } from './bravaisHomeUiStore';
import { requestBravaisHomeRow } from './bravaisHomeRowRequest';
import { requestDiscoverOpen, requestSmartPlaylistsOpen } from '../../../stores/discoverRequest';
import { buildMiddleBarProps, DEFAULT_NAV } from './middleBar/middleBarAdapter';
import { MiddleBarPanel } from './middleBar/MiddleBarPanel';
import { MiddleBarSpine } from './middleBar/MiddleBarSpine';
import { MiddleBarRow } from './middleBar/MiddleBarRow';
import { MiddleBarSlim } from './middleBar/MiddleBarSlim';
import { useCoverTone } from './middleBar/useCoverTone';
import { coverThemeVars, useCoverTheme } from './middleBar/useCoverTheme';
import { useDailyLine } from './middleBar/useDailyLine';
import { TIMER_STEPS } from './middleBar/art';
import type { MiddleBarMode, MiddleBarNavItem, MiddleBarNavKey, MiddleBarProps } from './middleBar/middleBarTypes';
// 四个板块在控制栏里统一两个字：seam 的 label（文件夹 / 艺术家）太长，和「队列」对不齐。
const NAV_LABELS: Record<MiddleBarNavKey, string> = {
    folders: '目录',
    artists: '歌手',
    albums: '专辑',
    playlists: '歌单',
    dashboard: '看板',
    queue: '队列',
};


// 窄条只有 64px，[data-tip] 的 ::after 一定会被墙卡片盖住（跨层叠上下文，z-index 救不了）。
// 这里把提示搬到 body 上的一个 fixed 层——和「更多」菜单同一个思路，只是用命令式 DOM，
// 免得每次 hover 都触发一次 React 渲染。
let seamTooltipInstalled = false;

function useSeamTooltip(): void {
    useEffect(() => {
        if (seamTooltipInstalled || typeof document === 'undefined') return;
        seamTooltipInstalled = true;
        const layer = document.createElement('div');
        layer.className = 'mb-tip-layer';
        layer.setAttribute('aria-hidden', 'true');
        document.body.appendChild(layer);

        const hide = () => {
            layer.classList.remove('is-on');
            layer.textContent = '';
        };

        const show = (target: Element) => {
            const text = target.getAttribute('data-tip');
            if (!text) return;
            layer.textContent = text;
            layer.classList.add('is-on');
            const box = target.getBoundingClientRect();
            const tip = layer.getBoundingClientRect();
            const gap = 8;
            const left = Math.max(8, Math.min(box.left + box.width / 2 - tip.width / 2, window.innerWidth - tip.width - 8));
            const top = box.top - tip.height - gap < 8 ? box.bottom + gap : box.top - tip.height - gap;
            layer.style.left = `${Math.round(left)}px`;
            layer.style.top = `${Math.round(top)}px`;
        };

        const onOver = (event: Event) => {
            const origin = event.target;
            if (!(origin instanceof Element)) return;
            // 墙（Lattice）自己用 CSS 画 data-tip 气泡（middleBar.css 的 [data-tip]::after）。
            // 这一层是缝自己的浮层，也听整个文档，两边都画就会出现两个同样的提示。
            if (origin.closest('.lattice-root')) {
                hide();
                return;
            }
            const target = origin.closest('[data-tip]');
            if (target) show(target);
            else hide();
        };

        document.addEventListener('pointerover', onOver, true);
        document.addEventListener('pointerdown', hide, true);
        window.addEventListener('blur', hide);
        return () => {
            document.removeEventListener('pointerover', onOver, true);
            document.removeEventListener('pointerdown', hide, true);
            window.removeEventListener('blur', hide);
        };
    }, []);
}

const NAV_KEYS: readonly MiddleBarNavKey[] = ['folders', 'artists', 'albums', 'playlists'];

/** seam 的工具表里按 id 取一个「点了就跑」的函数；没有或禁用时给个空操作。 */
function useToolRunners(home: BravaisHomeSeam | undefined) {
    return useMemo(() => {
        const tools = home?.tools ?? [];
        const run = (id: string) => {
            const tool = tools.find(candidate => candidate.id === id);
            return tool && !tool.disabled ? tool.run : () => {};
        };
        return { search: run('search'), settings: run('settings'), queue: run('queue') };
    }, [home]);
}

/** 首页缝与横条共用的一份 props。 */
type FoldActions = { onCollapse?: () => void; onExpand?: () => void };

function useMiddleBarProps(layer: BravaisLayer, onTogglePlayback?: () => void, fold: FoldActions = {}): { props: MiddleBarProps; tone: 'light' | 'dark' | null; accent: ReturnType<typeof useCoverTheme> } {
    const daily = useDailyLine();
    const playingCover = usePlaybackStore(state => state.cachedCoverUrl);
    // 没在放歌时退回墙上的一张封面：按「天」挑一张，同一天内不跳（设计稿：背景是随机专辑封面）。
    const fallbackCover = useMemo(() => {
        const covers = layer.items.map(item => item.coverUrl).filter((url): url is string => Boolean(url));
        if (covers.length === 0) return null;
        const day = Math.floor(Date.now() / 86_400_000);
        return covers[(day * 2_654_435_761 >>> 0) % covers.length];
    }, [layer.items]);
    const coverUrl = playingCover ?? fallbackCover;
    const playing = usePlaybackStore(state => selectDisplayPlayerState(state) === PlayerState.PLAYING);
    // 启动默认态：队列还空着，三个模式没有可播的东西。
    const queueEmpty = usePlaybackStore(state => state.playQueue.length === 0);
    const home = layer.seam.home;
    const runners = useToolRunners(home);

    const sections = home?.sections ?? null;
    const nav: readonly MiddleBarNavItem[] = useMemo(() => {
        // 「队列」不是板块、没有 section，所以固定追加在四个板块之后。
        const queueItem: MiddleBarNavItem = { key: 'queue', label: '队列' };
        // 「看板」也不是板块（没有 section、没有封面），固定挂在歌单与队列之间。
        const dashboardItem: MiddleBarNavItem = { key: 'dashboard', label: '看板' };
        if (!sections) return [...DEFAULT_NAV];
        // 控制栏里四个板块都是两个字，和「队列」一起才能对齐；seam 的 label 是三个字，这里覆盖掉。
        const known = sections
            .filter(section => NAV_KEYS.includes(section.key as MiddleBarNavKey))
            .map(section => ({
                key: section.key as MiddleBarNavKey,
                label: NAV_LABELS[section.key as MiddleBarNavKey],
            }));
        return known.length > 0 ? [...known, dashboardItem, queueItem] : [...DEFAULT_NAV];
    }, [sections]);
    const activeNav = useMemo(() => {
        const active = sections?.find(section => section.active);
        return active && NAV_KEYS.includes(active.key as MiddleBarNavKey) ? (active.key as MiddleBarNavKey) : null;
    }, [sections]);

    const onNavigate = useCallback(
        (key: MiddleBarNavKey) => {
            // 队列不是「板块」，它打开的是排队面板；其余四个切 seam 的二级页签。
            if (key === 'dashboard') {
            // 看板是首页的历史那一行（墙上是门卡），不是播放面板里的历史页签：
            // 回首页、收掉面板，再把本地区切到历史行。
                const view = useAppViewStore.getState();
                view.setView('home');
                view.setIsPanelOpen(false);
                requestBravaisHomeRow(4);
                return;
            }
            if (key === 'queue') { runners.queue(); return; }
            home?.onSelectSection?.(key);
        },
        [home, runners],
    );
    // 圆盘底部那五档 = 随机播放「自组歌单」的长度（不是定时关闭）。
    const queueSize = useAudioSettingsStore(state => state.shuffleQueueSize);
    const setQueueSize = useAudioSettingsStore(state => state.handleSetShuffleQueueSize);
    const DEFAULT_TIMER_MINUTES = TIMER_STEPS[0];
    const mappedMinutes = SHUFFLE_QUEUE_TARGETS[queueSize].minutes;
    // 显示的分钟数永远等于「当前档位真正映射到的分钟」。
    const timerMinutes = (TIMER_STEPS as readonly number[]).includes(mappedMinutes)
        ? mappedMinutes
        : DEFAULT_TIMER_MINUTES;
    const onTimer = useCallback((minutes: number) => {
        const size = SHUFFLE_QUEUE_SIZES.find(key => SHUFFLE_QUEUE_TARGETS[key].minutes === minutes);
        if (size) setQueueSize(size);
    }, [setQueueSize]);

    const { t } = useTranslation();
    const queueLength = usePlaybackStore(state => state.playQueue.length);
    // 播放键只管「有队列时的起停」；队列空的时候按提示去挑一个模式，而不是假装在播。
    const onPlayPause = useCallback(() => {
        if (queueLength === 0) {
            setStatusMessage({ type: 'info', text: t('status.modeNoQueue'), nonce: Date.now(), durationMs: 2400 });
            return;
        }
        onTogglePlayback?.();
    }, [onTogglePlayback, queueLength, t]);
    const { pressMode } = useModePress();
    const onModeChange = useCallback((mode: MiddleBarMode) => {
        // 队列节点自己打开队列面板，不是「模式」。
        if (mode === 'queue') return;
        void pressMode(mode).then(outcome => {
            // 抽到队列就顺手把它摊开：模式节点的意思本来就是「按这个模式放一批」，
            // 停在同一面墙上会让人以为没反应。
            if (outcome.kind === 'started' || outcome.kind === 'cleared-and-started') {
                runners.queue();
            }
            if (outcome.kind === 'armed') {
                setStatusMessage({ type: 'info', text: t('status.modeClearArmed'), nonce: Date.now(), durationMs: 2200 });
                return;
            }
            if (outcome.kind === 'empty-library') {
                setStatusMessage({ type: 'error', text: t('status.modeEmptyLibrary'), nonce: Date.now(), durationMs: 3000 });
                return;
            }
            if (outcome.kind === 'nothing-drawn') {
                setStatusMessage({ type: 'error', text: t('status.modeNothingDrawn'), nonce: Date.now(), durationMs: 3000 });
                return;
            }
            if (outcome.kind === 'cleared') {
                setStatusMessage({ type: 'info', text: t('status.modeCleared'), nonce: Date.now(), durationMs: 1600 });
            }
        });
    }, [pressMode, runners, t]);
    // 长按 / 右键 / Shift+Enter：同一个节点上的第二入口，交给 App 打开随机探索页。
    // 探索页只读数据、不动队列，所以这里不需要先清队列或模式。
    const onDiscover = useCallback((mode: MiddleBarMode) => {
        if (mode === 'queue') return;
        // The three nodes keep their own playlists: 随机 opens the mix, 熟悉 and 陌生 their own page.
        requestDiscoverOpen(mode === 'familiar' || mode === 'stranger' ? mode : 'today');
    }, []);
    // 「歌单」节点长按：打开智能歌单页，沿用上次那一档（不因为长按就把模式改掉）。
    const onOpenSmartPlaylists = useCallback(() => {
        requestSmartPlaylistsOpen();
    }, []);
    // 收起交给菜单自己（点外 / Esc），这里只负责打开——外面那层 pointerdown 会先把状态清掉，
    // 所以「再点一次收起」在这里做不成，与其半开半关不如恒定打开。
    // 菜单本体是旧首页那套 absolute 规则（left/right:-6、bottom:100%+8，相对宿主往上弹），
    // 所以只要把 portal 出去的 dock 摆到「更多」按钮正上方一行，剩下交给菜单自己。
    const onOpenMore = useCallback(() => {
        const place = () => {
            const anchor = document.querySelector<HTMLElement>('.mb-more-anchor');
            const dock = document.querySelector<HTMLElement>('.mb-more-dock');
            if (!anchor || !dock) return false;
            const a = anchor.getBoundingClientRect();
            const width = 200;
            const left = Math.min(Math.max(8, a.left + a.width / 2 - width / 2), window.innerWidth - width - 8);
            dock.style.width = `${width}px`;
            dock.style.left = `${Math.round(left)}px`;
            dock.style.top = `${Math.round(a.top)}px`;
            // 菜单里的颜色用的是缝上的变量，portal 之后拿不到了，这里搬一份过来。
            const stage = document.querySelector<HTMLElement>('.bravais-root');
            if (stage) {
                // 菜单 portal 到了 body，脱离了 .bravais-root 的作用域，亮色主题的 .is-daylight
                // 与那几个颜色变量都得「抄」过来，否则它永远按暗色渲染。
                dock.classList.toggle('is-daylight', stage.classList.contains('is-daylight'));
                const cs = getComputedStyle(stage);
                for (const key of ['--text-primary', '--text-accent', '--bg-color', '--bravais-seam-paper', '--bravais-seam-surface', '--bravais-seam-print-ink', '--bravais-seam-ink-soft']) {
                    const value = cs.getPropertyValue(key);
                    if (value) dock.style.setProperty(key, value.trim());
                }
            }
            return true;
        };
        if (!place()) requestAnimationFrame(() => { place(); });
        setBravaisHomePopover('menu');
        requestAnimationFrame(() => { place(); });
    }, []);

    const seamClear = useLibraryWallLookStore(state => state.seamClear);
    const seamStyle = useLibraryWallLookStore(state => state.seamStyle);
    const seamBlur = useLibraryWallLookStore(state => state.backdropBlur);
    const seamOpacity = useLibraryWallLookStore(state => state.seamOpacity);
    const seamBlurPx = useLibraryWallLookStore(state => state.seamBlurPx);

    const tone = useCoverTone(coverUrl);
    const accent = useCoverTheme(coverUrl);

    return { tone, accent, props: buildMiddleBarProps({
        coverUrl,
        daily,
        nav,
        activeNav,
        playing,
        queueEmpty,
        timerMinutes,
        seamClear,
        seamStyle,
        seamBlur,
        seamOpacity,
        seamBlurPx,
        actions: {
            onPlayPause,
            onTimer,
            onModeChange,
            onDiscover,
            onOpenSmartPlaylists,
            onOpenQueue: runners.queue,
            onNavigate,
            onSearch: runners.search,
            onOpenSettings: runners.settings,
            onOpenMore,
            onCollapse: fold.onCollapse,
            onExpand: fold.onExpand,
        },
    }) };
}

/**
 * 「更多」菜单：锚点留在「更多」按钮那一行里（0×0，不占位），
 * 菜单本体 portal 到 document.body 再 fixed 定位。
 *
 * 为什么必须 portal：信息条这条祖先链上，`.bravais-seam{overflow:hidden}`、
 * `.mb-shell{transform}`、`.mb-root{backdrop-filter + overflow:hidden}` 三层
 * 任何一层都会把 absolute/fixed 子元素裁掉或改掉包含块——实测菜单算出来的
 * 位置落在面板裁切区之外，于是「点了没反应」。挂到 body 上就没有这些约束了。
 */
const MoreDock: React.FC<{ layer: BravaisLayer; bar?: boolean }> = ({ layer }) => {
    const home = layer.seam.home;
    const [host, setHost] = useState<HTMLElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);
    // 菜单本体是在 AnimatePresence 里后挂上的：不订阅这个开关，宿主就不会再渲染一次，
    // 玻璃的 ref 永远停在 null（表现为 reason=unmeasured、背景全实心）。
    useBravaisHomeUiStore(state => state.popover === 'menu');
    const daylight = useGlassDaylight();
    // 菜单本体那块玻璃：portal 到 body 之后它已经不在信息条的玻璃里了，得自己有一块。
    const glass = useGlassSurface({ preset: 'overlay-panel', targetRef: menuRef, daylight });
    useEffect(() => setHost(document.body), []);
    if (!home) return null;
    return (
        <>
            <span className="mb-more-anchor" aria-hidden />
            {host
                ? createPortal(
                    <div className="mb-more-dock" role="presentation">
                        <BravaisSeamHomeTools
                            home={home}
                            compact={false}
                            onExpand={() => {}}
                            surface={{
                                on: glass.on,
                                style: glass.style,
                                defs: glass.defs,
                                ref: menuRef, reason: glass.reason,
                            }}
                        />
                    </div>,
                    host,
                )
                : null}
        </>
    );
};

type SeamPanelProps = {
    layer: BravaisLayer;
    onTogglePlayback?: () => void;
    onCollapse?: () => void;
    onExpand?: () => void;
};

export const BravaisSeamHomePanel: React.FC<SeamPanelProps> = ({ layer, onTogglePlayback, onCollapse, onExpand }) => {
    useSeamTooltip();
    const { props, tone, accent } = useMiddleBarProps(layer, onTogglePlayback, { onCollapse, onExpand });
    return (
        <div className="mb-shell mb-shell--panel" data-cover-tone={tone ?? undefined} style={coverThemeVars(accent)}>
            <MiddleBarPanel {...props} moreDock={<MoreDock layer={layer} />} />
        </div>
    );
};

export const BravaisSeamHomeRowPanel: React.FC<SeamPanelProps> = ({ layer, onTogglePlayback, onCollapse, onExpand }) => {
    const { props, tone, accent } = useMiddleBarProps(layer, onTogglePlayback, { onCollapse, onExpand });
    return (
        <div className="mb-shell mb-shell--row" data-cover-tone={tone ?? undefined} style={coverThemeVars(accent)}>
            <MiddleBarRow {...props} moreDock={<MoreDock layer={layer} bar />} />
        </div>
    );
};

/**
 * 横条最窄那一档（信息条横向 + 缝收成书脊，52 高）：一整行图标。
 * 和宽条、书脊共用 middleBarStore，模式状态一路跟着走。
 */
export const BravaisSeamRowSlimPanel: React.FC<SeamPanelProps> = ({ layer, onTogglePlayback, onCollapse, onExpand }) => {
    const { props, accent } = useMiddleBarProps(layer, onTogglePlayback, { onCollapse, onExpand });
    return (
        <div className="mb-shell mb-shell--slim" style={coverThemeVars(accent)}>
            <MiddleBarSlim {...props} moreDock={<MoreDock layer={layer} bar />} />
        </div>
    );
};

/**
 * 书脊（64px 竖条）上的小控制条。窗口窄到圆盘放不下时它顶上来，
 * 状态与宽版共用 middleBarStore，拉宽窗口选中的模式原样跟过去。
 */
export const BravaisSeamSpinePanel: React.FC<SeamPanelProps> = ({ layer, onTogglePlayback, onCollapse, onExpand }) => {
    const { props, tone, accent } = useMiddleBarProps(layer, onTogglePlayback, { onCollapse, onExpand });

    return (
        <div className="mb-shell mb-shell--spine" data-cover-tone={tone ?? undefined} style={coverThemeVars(accent)}>
            <MiddleBarSpine
                heroCover={props.hero.coverUrl}
                greeting={props.hero.greeting}
                playing={props.playing}
                nav={props.nav}
                activeNav={props.activeNav}
                labels={props.labels}
                onTogglePlayback={props.actions.onPlayPause}
                onOpenQueue={props.actions.onOpenQueue}
                onDiscover={props.actions.onDiscover}
                onNavigate={props.actions.onNavigate}
                onOpenSmartPlaylists={props.actions.onOpenSmartPlaylists}
                onSearch={props.actions.onSearch}
                onOpenSettings={props.actions.onOpenSettings}
                onOpenMore={props.actions.onOpenMore}
                onCollapse={onCollapse}
                onExpand={onExpand}
                moreDock={<MoreDock layer={layer} />}
            />
        </div>
    );
};
