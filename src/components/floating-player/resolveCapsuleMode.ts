// src/components/floating-player/resolveCapsuleMode.ts
// 胶囊四态的唯一判定入口。契约见 docs/plans/capsule-states.md 的 §三（决策表）与 §四（状态机）。
//
// 这是纯函数：不读 store、不读 window、不看时钟，输入全从参数来。谁都能在没有 DOM 的地方测它。
// 它也不在 capsule/ 里 —— 那个目录是纯展示层，只认 props，不认业务判定。

/** 胶囊此刻的样子。none 是看不见（控制条被关掉、正在变成命令面板），不是「收起来了」。 */
import { CAPSULE_TIMING } from './capsuleTiming';

export type CapsuleMode = 'none' | 'rest' | 'expanded' | 'quick';

export type CapsuleModeInput = {
    /** 用哪套皮。 */
    layout: 'desktop' | 'compact';
    /** 外部要求整条控件消失（播放页自动隐藏、纯歌词页）。优先级最高。 */
    controlBarHidden: boolean;
    /** chrome 已隐藏，或胶囊正在变成命令面板：看不见，但不能让字幕让位。 */
    chromeHidden: boolean;
    /** 触屏点开后的 4 秒窗口。 */
    isTouchRevealed: boolean;
    /** 指针在胶囊上。 */
    pointerInside: boolean;
    /** 指针挂在胶囊右端的挂件上（挂件也算「在胶囊上」）。 */
    companionHovered: boolean;
    /** 最近一次活跃的时刻（进入、点击、拖动、浮层开合）。20 秒窗口的唯一来源。 */
    lastActivityAt: number;
    /** 当前时刻，由调用方给，函数自己不取。 */
    now: number;
    /** 指针在胶囊上停满 1000 ms。 */
    quickDwelled: boolean;
    /** 正在拖胶囊（定位模式）。 */
    isPositioning: boolean;
    /** 槽位浮层或建议条开着。 */
    overlayOpen: boolean;
    /** 被迫展开：暂停时自动张开、刚换完槽位按钮要让人看见结果这类，与指针无关。 */
    autoExpanded?: boolean;
};

/** 进入 expanded 之后的活跃窗口：窗口内没有新的活跃就回 rest。数字的出处是 capsuleTiming。 */
export const CAPSULE_ACTIVE_WINDOW_MS = CAPSULE_TIMING.activeWindowMs;

/**
 * 判定顺序（从高到低，改顺序就会改产品行为，别顺手调）：
 *
 * 1. `controlBarHidden`        → `none`：外部说消失，谁说都别拦。
 * 2. `chromeHidden`            → `rest`：看不见，但也不能让字幕以为板子在。
 * 3. `isPositioning`           → `expanded`：拖胶囊时得看得见整条（时间线正显示也不抢）。
 * 4. `overlayOpen`             → `expanded`：换槽位的浮层要贴着展开态。
 * 5. 指针在胶囊上 / 触屏窗口 / 停满 1 s → 停满 1 s 给 `quick`，否则 `expanded`。
 * 6. `autoExpanded`            → `expanded`：暂停时自动张开这类，指针不在也展开。
 * 7. 距上次活跃不到 20 s       → `expanded`：窗口内不回落。
 * 8. 否则                      → `rest`。
 */
export const resolveCapsuleMode = (input: CapsuleModeInput): CapsuleMode => {
    if (input.controlBarHidden) return 'none';
    if (input.chromeHidden) return 'rest';
    if (input.isPositioning) return 'expanded';
    if (input.overlayOpen) return 'expanded';

    const pointerHere = input.pointerInside || input.companionHovered;
    if (pointerHere || input.isTouchRevealed) {
        return input.quickDwelled ? 'quick' : 'expanded';
    }

    if (input.autoExpanded) return 'expanded';

    if (input.now - input.lastActivityAt < CAPSULE_ACTIVE_WINDOW_MS) return 'expanded';

    return 'rest';
};
