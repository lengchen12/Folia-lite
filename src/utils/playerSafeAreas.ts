import { COMPACT_CAPSULE_HEIGHT_PX } from './playerBottomBarLayout';

// src/utils/playerSafeAreas.ts
// 播放页的上下安全区。
//
// 在这之前，播放页没有「哪里是内容区」的说法：可视层是一个铺满的绝对定位 div，歌词由各套可视化样式
// 自己决定留多少白，底部只靠 `usePlayerBottomBarBottomPx` 抬一层。于是上边各写各的、下边统一管一半。
// 这个文件只回答两个数：顶部让出多少、底部让出多少。它不画东西、不读 DOM，纯函数，好在单测里钉死。

/**
 * 顶部安全区：标题栏（macOS 红绿灯 / Windows 窗口按钮都在这条带上）加一点呼吸。
 * 96 与「胶囊底距 32 + 净空 80」那一组数同级，都是量出来的而非猜的。
 */
export const PLAYER_SAFE_TOP_PX = 96;

/** 胶囊顶边与内容之间至少留这么多，任何形态都不例外。 */
export const PLAYER_SAFE_BOTTOM_GAP_PX = 32;

/** 胶囊此刻是哪一态。与 `DockCapsuleState` 同集合；放在这里免得 utils 反向依赖 stores。 */
export type PlayerCapsuleState = 'none' | 'rest' | 'expanded' | 'quick';

/** 桌面档的底部布局，和 `src/utils/playerBottomBarLayout.ts` 的 `BottomLayout` 同义。 */
export type PlayerBottomLayout = 'compact' | 'desktop';

const CAPSULE_HEIGHTS: Record<Exclude<PlayerCapsuleState, 'none'>, number> = {
    // 这几颗数来自 capsule.css 的 --capsule-rest-h / --capsule-expanded-h / --capsule-quick-h。
    // CSS 改了这里也要改；值是外框高度，不含外边距。
    rest: 32,
    expanded: 72,
    quick: 104,
};

/** 胶囊不在时占 0。 */
const CAPSULE_ABSENT = 0;

/**
 * 当前胶囊占多高。
 *
 * 紧凑档只有一颗收起的胶囊，高度由 `COMPACT_CAPSULE_HEIGHT_PX` 一处定义（56），这里直接引用，
 * 不在别处再写一份；紧凑档没有展开/时间线这些形态。
 */
export const capsuleHeightPx = (
    state: PlayerCapsuleState,
    layout: PlayerBottomLayout = 'desktop',
): number => {
    if (state === 'none') {
        return CAPSULE_ABSENT;
    }
    if (layout === 'compact') {
        return COMPACT_CAPSULE_HEIGHT_PX;
    }
    return CAPSULE_HEIGHTS[state];
};

export interface PlayerSafeAreas {
    /** 内容可以从这个高度往下画。 */
    top: number;
    /** 内容必须停在这个高度以上。 */
    bottom: number;
}

/**
 * 播放页的上下安全区。底部 = 胶囊高度 + 净空，不是「胶囊高度」——
 * 否则歌词正好贴着胶囊顶边。
 */
export const playerSafeAreas = (
    state: PlayerCapsuleState,
    layout: PlayerBottomLayout = 'desktop',
): PlayerSafeAreas => ({
    top: PLAYER_SAFE_TOP_PX,
    bottom: capsuleHeightPx(state, layout) + PLAYER_SAFE_BOTTOM_GAP_PX,
});

export interface SubtitleSafeEdgesInput {
    /** 是否在播放页那棵树里（预览与 OBS 走原路径）。 */
    onPlayerPage: boolean;
    /** 胶囊此刻占多高，来自布局层发布的那颗数。 */
    capsuleHeightPx: number;
    /** 字幕层自己算出来的底距（`usePlayerSubtitleBottomPx`）。 */
    currentBottomPx: number;
}

export interface SubtitleSafeEdges {
    /** null 表示不设上界（预览与 OBS 不进这套）。 */
    top: number | null;
    bottom: number;
}

/**
 * 字幕层要落在哪两条线之间。
 *
 * 底部取「自己算出来的」与「胶囊顶边 + 净空」的较大值，**不相加**：字幕自己那 112 里已经含了
 * 桌面胶囊的净空，再叠一次胶囊高度就会凭空上移一截。只有胶囊比那个净空更高时（时间线 210）
 * 才需要往上抬。
 */
export const resolveSubtitleSafeEdges = ({
    onPlayerPage,
    capsuleHeightPx: capsuleHeight,
    currentBottomPx,
}: SubtitleSafeEdgesInput): SubtitleSafeEdges => {
    if (!onPlayerPage) {
        return { top: null, bottom: currentBottomPx };
    }
    return {
        top: PLAYER_SAFE_TOP_PX,
        bottom: Math.max(currentBottomPx, capsuleHeight + PLAYER_SAFE_BOTTOM_GAP_PX),
    };
};
