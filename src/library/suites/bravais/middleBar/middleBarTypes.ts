import type { ReactNode } from 'react';
// src/library/suites/bravais/middleBar/middleBarTypes.ts
//
// 中间控制栏的数据契约。**这一层不认识播放器、不认识 seam**：
// 上层（BravaisSeamHome / BravaisSeamHomeRow）把它手里的东西摊成这些结构，
// 组件只负责画。所以换播放器实现不会波及这里。

/** 四向控制盘的四种模式，互斥——由 store 里单个字段保证，不是四个布尔。 */
export type MiddleBarMode = 'familiar' | 'queue' | 'stranger' | 'shuffle';

/** 主导航四项。歌单是主入口（视觉权重更高），但键名与库的 sections 键一致。 */
export type MiddleBarNavKey = 'folders' | 'artists' | 'albums' | 'playlists' | 'dashboard' | 'queue';

/** 问候区要的全部数据。生成方式见 useDailyLine（本地池 / AI / 在线 API 三选一，默认本地池）。 */
export type HeroChrome = {
    /** 当前曲目封面；null 时退回纯色玻璃，不画 `<img>`。 */
    coverUrl: string | null;
    /** 2–6 字，如「晚上好」。 */
    greeting: string;
    /** 14–68 字，可含 `\n`（硬换行，渲染靠 `white-space: pre-line`）。 */
    quote: string;
};

export type MiddleBarNavItem = {
    key: MiddleBarNavKey;
    label: string;
};

/**
 * 交互出口。组件不自己调播放器、不开面板，只把「用户点了什么」交回去：
 * - 纯本地动作（切模式、切导航高亮）由 middleBarStore 内部消化；
 * - 碰业务的一律走这里，保证 Renderer 侧只有薄薄一层接线。
 */
export type MiddleBarActions = {
    /** 播放键：按当前模式执行（熟悉 → 熟悉的歌；队列 → 打开队列；陌生/随机 → 对应播放）。 */
    onPlayPause: () => void;
    /** 上一曲 / 下一曲。没有可跳的目标时由调用方传 undefined，按钮自动置灰。 */
    onPrev?: () => void;
    onNext?: () => void;
    /**
     * 四个节点被点中（不含队列，队列走 onOpenQueue）。
     * 可用来「点一下就开始放这一类」，也可以留着不管——模式本身已经在 store 里了。
     */
    onModeChange?: (mode: MiddleBarMode) => void;
    /**
     * 模式节点被长按（或右键 / 焦点上 Shift+Enter）：打开该模式的「随机探索」页。
     * 单击仍然走 onModeChange，两个入口互不替代。
     */
    onDiscover?: (mode: MiddleBarMode) => void;
    /** 队列节点：打开队列面板（不是切模式后就完事）。 */
    onOpenQueue: () => void;
    /** 歌单节点被长按：打开「智能歌单」页（不挑模式，沿用上次那一档）。 */
    onOpenSmartPlaylists?: () => void;
    /** 点圆盘底部定时扇区：选挡位并启动（与设置页同一个 store）。 */
    onTimer: (minutes: number) => void;
    onNavigate: (key: MiddleBarNavKey) => void;
    onSearch: () => void;
    onOpenSettings: () => void;
    onOpenMore: () => void;
    /** 收成书脊（64px）。 */
    onCollapse?: () => void;
    /** 从书脊展开回宽版。 */
    onExpand?: () => void;
};

/** 两个版式共用的入参。 */
export type MiddleBarProps = {
    /** 「更多」弹层的锚点：由接线层注入，外壳只负责把它挂在「更多」按钮旁边。 */
    moreDock?: ReactNode;
    hero: HeroChrome;
    nav: readonly MiddleBarNavItem[];
    /** 当前高亮的主导航；null 表示在首页（没有选中项）。 */
    activeNav: MiddleBarNavKey | null;
    /** 播放中与否：唯一真相在播放器，这里只是传下来的快照。 */
    playing: boolean;
    /** 播放队列为空（启动默认态）：模式节点不点亮。 */
    queueEmpty: boolean;
    labels: MiddleBarLabels;
    /** 睡眠定时器当前挡位（分钟）；null = 没开。和设置页是同一份状态。 */
    timerMinutes: number | null;
    /** 设置 › Bravais 墙面 ›「信息条始终透明」：开时是毛玻璃，关时吃下面的材质。 */
    seamClear: boolean;
    /** 设置里的信息条材质预设（seamClear 关掉时生效）。 */
    seamStyle: string;
    /** 设置 ›「墙后画面模糊」：只影响透明模式的 backdrop-filter。 */
    seamBlur: boolean;
    /** 透明档的底有多实（40–100，%）。 */
    seamOpacity: number;
    /** 模糊半径（2–30，px）。 */
    seamBlurPx: number;
    actions: MiddleBarActions;
};

/** 文案一律走 props，落地时换成 `t('middleBar.*')`；默认值只是让组件能单独渲染。 */
export type MiddleBarLabels = {
    modes: Record<MiddleBarMode, string>;
    /** 圆盘节点的解释性 tooltip：横条里不画文字，只给 title。 */
    modeHints: Record<MiddleBarMode, string>;
    play: string;
    pause: string;
    prev: string;
    next: string;
    search: string;
    settings: string;
    more: string;
    collapse: string;
    expand: string;
};

export const DEFAULT_LABELS: MiddleBarLabels = {
    modes: { familiar: '熟悉', queue: '列表', stranger: '陌生', shuffle: '随机' },
    modeHints: {
        familiar: '熟悉：播放你爱听的',
        queue: '列表：查看播放队列',
        stranger: '陌生：播放你没听过的',
        shuffle: '随机：打散着播',
    },
    play: '播放',
    pause: '暂停',
    prev: '上一曲',
    next: '下一曲',
    search: '搜索',
    settings: '设置',
    more: '更多',
    collapse: '收起',
    expand: '展开',
};
