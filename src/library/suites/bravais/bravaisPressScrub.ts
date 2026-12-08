// src/library/suites/bravais/bravaisPressScrub.ts
// 手势即进度（M2-23，docs/plans/motion-continuity.md §4.4）：按下之后不松手，把「要不要进这一层」交给手指决定。
//
// iOS 的交互式转场和鸿蒙的跟手动画都不是「点一下、再播一段」：进度是手指的函数，松手那一刻才决定完成还是
// 回弹，中途随时可以反悔。墙上的磁贴已经有「按下即压暗」（M2-21，合成器上的纯色），这里再让位移接管进度：
//   按下 → 压暗照旧；竖着拖过 8px → 先把墙这一次的拖动摘掉（否则同一个手势会一边抬起磁贴一边平移墙面）；
//   过 12px → 进入 scrub，进度 = (|dy| - 12) / 240，磁贴抬到 1.02 + 0.06 × 进度；
//   松手 → 进度 ≥ 0.35 或向下的末速 > 0.6px/ms 就提交（activate），否则 80ms 回弹。
//
// 规矩（改之前先看计划 §4.4）：
// - 只挂在「点了会换层」的磁贴上。歌曲磁贴是「单击=播放、长按=进」，按下即 scrub 会和它打架。
// - 每帧只写两条：磁贴的 transform 与那层纯色的 opacity。不读 store、不进 React state。
// - 12px 之前什么都不画：手抖不该把一次点击变成转场。
// - 拒绝这次手势（松手没到阈值）也要把随后的 click 吞掉（didDragRef），否则拖动结束会当成一次点击。

import { endPressVeil, holdPressVeil, PRESS_VEIL_PEAK } from '../../../components/app/pressVeil';
import { MOTION_MS } from '../../../motion/tokens';

/** 认领这次按下、摘掉墙的拖动判定。比 scrub 的 12px 早一点，免得相机先跟着走了 4px。 */
const TAKEOVER_PX = 8;
/** 真正的 scrub 起点：低于这里仍算一次点击。 */
const SCRUB_START_PX = 12;
/** 走满全程的位移。240px 大约是一张磁贴的高度，不要求拖到屏幕底。 */
const FULL_TRAVEL_PX = 240;
/** 按下时的抬起量（与 M2-21 的压暗同一个意图：这张卡被拿起来了）。 */
const LIFT_SCALE = 0.02;
/** 走满全程再多抬这么多。只抬一点点：磁贴还在自己的格子里，父层会裁掉超出的边。 */
const LIFT_DEPTH = 0.06;
/** 走满全程时压暗加深的量：整面墙往后退，被拿起来的那张往前。 */
const VEIL_DEPTH = 0.10;
/** 松手时进度过这里就提交。 */
const COMMIT_PROGRESS = 0.35;
/** 或者是向下的末速过这里（px/ms）：甩出去也算数。 */
const COMMIT_VELOCITY = 0.6;
/** 回弹。计划里 ≤80ms。 */
const SETTLE_MS = MOTION_MS.scrubSettle;
/** 提交时把最后那段走完，再交给换层的那次提交。 */
const FINISH_MS = MOTION_MS.scrubFinish;
/** 末速的平滑系数：最后一两个 pointermove 往往都是同一个位置。 */
const VELOCITY_SMOOTHING = 0.4;

type ScrubHandlers = {
    /** 松手且判定为「进」。调用方在这里 activate。 */
    onCommit: () => void;
    /** 这次手势算拖动：让随后的 click 被吞掉。 */
    markDragged: () => void;
};

type ScrubPress = ScrubHandlers & {
    element: HTMLElement;
    pointerId: number;
    startX: number;
    startY: number;
    lastY: number;
    lastAt: number;
    /** 向下的末速，px/ms；向上为负。 */
    velocity: number;
    engaged: boolean;
    progress: number;
};

let press: ScrubPress | null = null;
/** 由舞台注册：把墙这一次的按下从 useWallPointerPan 手里拿走。 */
let panRelease: (() => void) | null = null;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

const paint = (current: ScrubPress) => {
    // 抬起量是「在 1 的基础之上加」，漏掉这个 1 就是「缩到 2%」的塌缩（2026-11-25 探针揪出来的）。
    const scale = 1 + LIFT_SCALE + LIFT_DEPTH * current.progress;
    current.element.style.transform = `scale(${scale.toFixed(4)})`;
    holdPressVeil(PRESS_VEIL_PEAK + VEIL_DEPTH * current.progress);
};

/** 从当前抬起量收到目标，收完把内联 transform 清掉（磁贴要回到没有 transform 的状态，翻牌才干净）。 */
const tweenScale = (element: HTMLElement, from: number, to: number, durationMs: number, done?: () => void) => {
    element.style.transform = `scale(${to.toFixed(4)})`;
    const animation = element.animate(
        [{ transform: `scale(${from.toFixed(4)})` }, { transform: `scale(${to.toFixed(4)})` }],
        {
            duration: durationMs,
            easing: to > from ? 'cubic-bezier(.2,.7,.3,1)' : 'cubic-bezier(.4,0,.2,1)',
            fill: 'forwards',
        },
    );
    animation.onfinish = () => {
        animation.cancel();
        element.style.transform = '';
        element.style.willChange = '';
        element.style.transition = '';
        done?.();
    };
};

const detach = () => {
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('pointercancel', onPointerCancel, true);
};

/** 收干净：不提交也不回弹（手势被系统取消、或者这一次根本没拖动）。 */
const abandon = () => {
    detach();
    press = null;
    endPressVeil();
};

function onPointerMove(event: PointerEvent) {
    const current = press;
    if (!current || event.pointerId !== current.pointerId) return;
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    const elapsed = event.timeStamp - current.lastAt;
    if (elapsed > 0) {
        const sample = (event.clientY - current.lastY) / elapsed;
        current.velocity = current.velocity * (1 - VELOCITY_SMOOTHING) + sample * VELOCITY_SMOOTHING;
        current.lastY = event.clientY;
        current.lastAt = event.timeStamp;
    }

    if (!current.engaged) {
        // 竖着拖才算 scrub；横着拖是墙的事，什么都不碰。
        if (Math.abs(dy) < TAKEOVER_PX || Math.abs(dy) <= Math.abs(dx) * 1.2) return;
        current.engaged = true;
        // 同一个手势不能既抬磁贴又平移墙面：把墙的那一次按下摘掉，相机停在这里。
        panRelease?.();
        current.element.style.transformOrigin = 'center center';
        current.element.style.willChange = 'transform';
        // 磁贴面上有一条 300ms 的 transform 过渡：逐帧写 transform 时必须关掉，否则每帧都在「追」自己。
        current.element.style.transition = 'none';
    }

    current.progress = clamp01((Math.abs(dy) - SCRUB_START_PX) / FULL_TRAVEL_PX);
    paint(current);
}

function onPointerUp(event: PointerEvent) {
    const current = press;
    if (!current || event.pointerId !== current.pointerId) return;
    detach();
    press = null;

    if (!current.engaged) {
        // 只是一次点击：压暗照旧留着，交给随后的 click（veil 自己的 pointerup 宽限也会兜底）。
        return;
    }

    current.markDragged();
    const commit = current.progress >= COMMIT_PROGRESS || current.velocity > COMMIT_VELOCITY;
    // 抬起量是「在 1 的基础之上加」，漏掉这个 1 就是「缩到 2%」的塌缩（2026-11-25 探针揪出来的）。
    const scale = 1 + LIFT_SCALE + LIFT_DEPTH * current.progress;

    if (commit) {
        // 走到终点再换层：手指松开时画面不能先弹回去。
        tweenScale(current.element, scale, 1 + LIFT_SCALE + LIFT_DEPTH, FINISH_MS, () => {
            endPressVeil();
            current.onCommit();
        });
        return;
    }

    tweenScale(current.element, scale, 1, SETTLE_MS, () => endPressVeil());
}

function onPointerCancel(event: PointerEvent) {
    if (!press || event.pointerId !== press.pointerId) return;
    const current = press;
    detach();
    press = null;
    if (current.engaged) {
        tweenScale(current.element, 1 + LIFT_SCALE + LIFT_DEPTH * current.progress, 1, SETTLE_MS, () => endPressVeil());
        return;
    }
    endPressVeil();
}

/**
 * 由舞台注册「把这个手势从墙手里摘掉」的能力。卸载时传 null。
 * 用模块级注册而不是往下传 prop：磁贴在墙的最深处（墙 → 磁贴 → 聚焦卡），而一次只可能有一个手指在 scrub。
 */
export const registerScrubPanRelease = (release: (() => void) | null) => {
    panRelease = release;
};

/**
 * 在 pointerdown 时调用。不拖动就什么都不会发生；拖动过 12px 才开始改画面。
 * `origin` 是按下那一点的坐标（与压暗同一个起手点）。
 */
export const startPressScrub = (
    element: HTMLElement,
    origin: { x: number; y: number; pointerId: number },
    handlers: ScrubHandlers,
) => {
    if (typeof window === 'undefined') return;
    if (press) abandon();
    press = {
        ...handlers,
        element,
        pointerId: origin.pointerId,
        startX: origin.x,
        startY: origin.y,
        lastY: origin.y,
        lastAt: performance.now(),
        velocity: 0,
        engaged: false,
        progress: 0,
    };
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
};

/** 这张卡现在能不能被拖出去（调用方用它决定要不要起手）。 */
export const canScrubTile = (input: { kind: string | undefined; heading: boolean; window: boolean; seeThrough: boolean }) => (
    Boolean(input.kind) && input.kind !== 'track' && !input.heading && !input.window && !input.seeThrough
);
