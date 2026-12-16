// src/utils/appSplash.ts
// 控制 index.html 内联的首屏加载遮罩：启动门确认 F 淡入播完且落地页就绪后淡出，淡出结束再从 DOM 摘掉。
import { markStartupOnce } from '../services/debug/startupTrace';

const SPLASH_ELEMENT_ID = 'app-splash';
// 与 index.html 中 #app-splash 的 transition 时长保持一致。
const FADE_OUT_MS = 320;

/** 与 index.html 的 app-splash-in 对齐：180ms 延迟 + 420ms 淡入，F 至少完整播一遍。 */
export const SPLASH_MIN_VISIBLE_MS = 600;
/** 看门狗：到时仍未就绪也强制淡出，绝不把窗口永久盖住。 */
export const SPLASH_MAX_WAIT_MS = 8000;

type SplashWindow = Window & { __FOLIA_SPLASH_START__?: number };

/** 从 index.html 解析遮罩起经过的毫秒数；无 DOM 环境返回 0，缺起点记录时按导航起点估算。 */
export const splashElapsedMs = (): number => {
    if (typeof window === 'undefined' || typeof performance === 'undefined') return 0;
    const start = (window as SplashWindow).__FOLIA_SPLASH_START__;
    if (typeof start !== 'number' || !Number.isFinite(start)) return Math.max(0, performance.now());
    return Math.max(0, performance.now() - start);
};

let hideStarted = false;

// 淡出并移除首屏加载遮罩；遮罩不存在（OBS 源已提前移除、或已经调用过）时是空操作。
export const hideAppSplash = (): void => {
    if (hideStarted) {
        return;
    }
    const splash = document.getElementById(SPLASH_ELEMENT_ID);
    if (!splash) {
        return;
    }
    hideStarted = true;
    splash.classList.add('is-hiding');
    window.setTimeout(() => {
        splash.remove();
        // D1：遮罩真正从 DOM 摘掉 = 首屏不再被挡；在淡出结束那一刻记。
        markStartupOnce('splashHidden');
    }, FADE_OUT_MS);
};

/** 仅测试：重置幂等守卫。 */
export const resetSplashHideForTests = (): void => {
    hideStarted = false;
};
