// src/components/app/pressVeil.ts
// 按下即反馈（M2-21，docs/plans/motion-continuity.md §4.2）：把一次很重的 React 提交藏在合成器动画底下。
//
// 这一段 opacity 一旦开播就交给合成器线程按 vsync 推进：主线程随后卡 150–300ms（换层的那次 commit），
// 它也照走。iOS 把渲染交给 render server、鸿蒙把 UI 线程与 render 线程分开，在 Electron 里唯一能拿到的
// 就是这条缝。2026-11-15 那版幕布挂在 commit 上（99cdb109），起手比卡顿还晚，观感是「一顿 + 一闪」；
// 这一版由 pointerdown 直接起手，只碰 opacity 与纯色，不读任何 store / React state。
//
// 规矩（改之前先看计划 §4.2）：
// - 只允许纯色 + opacity。backdrop-filter 每次改都要重建合成层，2026-11 实测 6/6 更慢，不要加回来。
// - 它不是加载遮罩：点下去 90ms 内压到 7.5%，内容就位就淡走；拖走、滚轮、pointercancel 都算没走成。
// - 降低动态效果（lattice 面）时整层不出现。

import { MOTION_MS } from '../../motion/tokens';

export const PRESS_VEIL_PEAK = 0.075;
const FADE_IN_MS = MOTION_MS.press;
const FADE_OUT_MS = MOTION_MS.pressOut;
const CANCEL_MS = MOTION_MS.pressCancel;
/** pointerup 之后等 click 的宽限：click 会立刻 endPressVeil，点在外面的情况由它兜底退场。 */
const CLICK_GRACE_MS = MOTION_MS.clickGrace;
/** 兜底：任何情况下不让这一层挂着这么久。 */
const SAFETY_MS = 3000;
/** 按下后位移超过这个数就算拖动（与墙的拖动判定同一个量级）。 */
const DRAG_SLOP_PX = 8;
/** 压在弹窗、面板之上，但让出 middleBar.css 里那个 2147483000 的调试层。 */
const Z_INDEX = '2147482000';

let layer: HTMLDivElement | null = null;
let animation: Animation | null = null;
let pressing = false;
let pressOrigin: { x: number; y: number } | null = null;
let releaseTimer = 0;
let safetyTimer = 0;

/** 与 bravaisCoverFlight 读降级状态的方式保持一致：属性选择器那边用的是同一个词。 */
const reducedMotion = () => (document.documentElement.dataset.reduceMotion ?? '').split(/\s+/).includes('lattice');

const ensureLayer = (): HTMLDivElement => {
    if (layer?.isConnected) return layer;
    const element = document.createElement('div');
    element.setAttribute('aria-hidden', 'true');
    // 内联样式而不是 CSS 文件：这一层不参与主题、不参与布局，也不想被任何 `* { transition }` 扫到。
    // 不写 will-change：WAAPI 的 opacity 本来就走合成器，常驻一个全屏提升层只是白占显存。
    element.style.cssText = [
        'position:fixed',
        'inset:0',
        'pointer-events:none',
        'background:#000',
        'opacity:0',
        `z-index:${Z_INDEX}`,
        'contain:layout paint style',
    ].join(';');
    document.body.append(element);
    layer = element;
    return element;
};

/** 当前实际不透明度：动画在跑时 getComputedStyle 给的是合成前的动画值，所以接手不会跳。 */
const currentOpacity = (element: HTMLDivElement) => {
    const value = Number.parseFloat(getComputedStyle(element).opacity);
    return Number.isFinite(value) ? value : 0;
};

const fadeTo = (element: HTMLDivElement, target: number, durationMs: number) => {
    const from = currentOpacity(element);
    animation?.cancel();
    if (from === target) {
        // 已经在目标值：只把最终值落到 style 上，别为一次 0 → 0 的空跑建动画。
        element.style.opacity = String(target);
        animation = null;
        return;
    }
    const next = element.animate(
        [{ opacity: from }, { opacity: target }],
        {
            duration: durationMs,
            easing: target > from ? 'cubic-bezier(.2,.7,.3,1)' : 'cubic-bezier(.4,0,.2,1)',
            fill: 'forwards',
        },
    );
    animation = next;
    next.onfinish = () => {
        if (animation !== next) return;
        // 先把最终值写进 style 再 cancel：否则 cancel 的那一帧会回到 style 里的旧值，闪一下。
        element.style.opacity = String(target);
        next.cancel();
        animation = null;
    };
};

const dropGuards = () => {
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('pointercancel', onPointerCancel, true);
    window.removeEventListener('wheel', onWheel, true);
    window.clearTimeout(releaseTimer);
    window.clearTimeout(safetyTimer);
    releaseTimer = 0;
    safetyTimer = 0;
};

function onPointerMove(event: PointerEvent) {
    if (!pressOrigin) return;
    if (Math.hypot(event.clientX - pressOrigin.x, event.clientY - pressOrigin.y) > DRAG_SLOP_PX) cancelPressVeil();
}

function onPointerUp() {
    if (!pressing) return;
    // click 一般在 pointerup 之后的同一个任务里就到；先给一个宽限，点在外面的情况由它退场。
    releaseTimer = window.setTimeout(() => endPressVeil(), CLICK_GRACE_MS);
}

function onPointerCancel() {
    cancelPressVeil();
}

function onWheel() {
    cancelPressVeil();
}

/** 手指 / 鼠标按下：立刻压暗，不等任何 state。origin 用来判「这是拖动还是点击」。 */
export const startPressVeil = (origin?: { x: number; y: number }) => {
    if (typeof document === 'undefined' || reducedMotion()) return;
    const element = ensureLayer();
    // 上一段还没收干净（连点）：清掉守卫与计时，重新起一段，不叠两层。
    dropGuards();
    pressing = true;
    pressOrigin = origin ?? null;
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: true });
    safetyTimer = window.setTimeout(() => endPressVeil(), SAFETY_MS);
    fadeTo(element, PRESS_VEIL_PEAK, FADE_IN_MS);
};

/** 内容就位（或点击已经落地）：反向淡出。合成器继续走，主线程该忙什么忙什么。 */
export const endPressVeil = () => {
    if (!pressing) return;
    pressing = false;
    pressOrigin = null;
    dropGuards();
    if (layer) fadeTo(layer, 0, FADE_OUT_MS);
};

/** 没走成（拖走、滚轮、pointercancel）：比正常淡出更快地退回去。 */
export const cancelPressVeil = () => {
    if (!pressing) return;
    pressing = false;
    pressOrigin = null;
    dropGuards();
    if (layer) fadeTo(layer, 0, CANCEL_MS);
};

/**
 * 手势接管（M2-23 的 scrub）：把这一层停在给定的不透明度上，不再自己淡走。
 * 拖出磁贴时由手指逐帧决定压暗多深，所以这里要把「拖走就取消」的守卫全部摘掉——拖动正是它要的形状。
 * 松手之后照旧调 endPressVeil / cancelPressVeil，从当前值接着退。
 */
export const holdPressVeil = (opacity: number) => {
    if (!layer) return;
    pressing = true;
    pressOrigin = null;
    dropGuards();
    animation?.cancel();
    animation = null;
    layer.style.opacity = String(Math.min(1, Math.max(0, opacity)));
    // 守卫都摘了，手上这一层得有个兜底：手势丢了（窗口失焦、指针消失）也不会一直挂着。
    safetyTimer = window.setTimeout(() => endPressVeil(), SAFETY_MS);
};
