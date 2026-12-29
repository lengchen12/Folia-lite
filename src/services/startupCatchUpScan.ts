import { whenIdle as requestIdleSlot } from '../utils/whenIdle';

// src/services/startupCatchUpScan.ts
// 启动时的那一次「关闭期间有什么变化」补扫：首屏稳定后先等一段，再等一个空闲时段开扫。
// 不在播放/设置页时等条件——用户一直播放时补扫永远不跑，库里关闭期间的改动就永远不进来；
// 整库遍历会让出主线程，和首屏的加载错开即可。

export interface StartupCatchUpScanDeps {
    /** 真正开扫。 */
    run: () => void;
    /** 页面空闲时跑一次；默认是 `whenIdle`，测试可注入。 */
    whenIdle?: (run: () => void, timeoutMs: number) => () => void;
    /** 首屏之后先等多久（默认 10 s）。 */
    startDelayMs?: number;
    /** 定时器工厂；测试可注入。 */
    schedule?: (run: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
    cancel?: (timer: ReturnType<typeof setTimeout>) => void;
}

const DEFAULT_START_DELAY_MS = 10_000;
const IDLE_TIMEOUT_MS = 5_000;

/**
 * 安排一次补扫，返回取消函数。重复调用前请先取消上一次（调用方负责）。
 */
export const scheduleStartupCatchUpScan = (deps: StartupCatchUpScanDeps): (() => void) => {
    const {
        run,
        whenIdle = requestIdleSlot,
        startDelayMs = DEFAULT_START_DELAY_MS,
        schedule = (callback, delayMs) => setTimeout(callback, delayMs),
        cancel = timer => clearTimeout(timer),
    } = deps;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelIdle: (() => void) | null = null;
    let cancelled = false;
    let started = false;

    const waitForIdleThenRun = (): void => {
        cancelIdle = whenIdle(() => {
            cancelIdle = null;
            if (cancelled || started) return;
            started = true;
            run();
        }, IDLE_TIMEOUT_MS);
    };

    timer = schedule(() => {
        timer = null;
        if (cancelled) return;
        waitForIdleThenRun();
    }, startDelayMs);

    return () => {
        cancelled = true;
        if (timer) {
            cancel(timer);
            timer = null;
        }
        cancelIdle?.();
        cancelIdle = null;
    };
};
