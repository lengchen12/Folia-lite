import { whenIdle as requestIdleSlot } from '../utils/whenIdle';

// src/services/startupCatchUpScan.ts
// 启动时的那一次「关闭期间有什么变化」补扫要等一个安静时段：整库遍历会和首屏、书墙和播放抢主线程，
// 所以首屏稳定后再等一段，然后每隔一会儿看一次：没在播放、没停在设置页、页面空闲才真正开扫。
//
// 没有放弃时间：等到安静就扫，用户在播放就一直等（暂停的那一刻是下一个检查点），
// 大不了这次会话不扫，库本身不会因此损坏。这一点和「运行期 watcher 的变更立即扫」是两条路。

export interface StartupCatchUpScanDeps {
    /** 现在是否适合开扫：没在播放、没停在设置页。 */
    isQuiet: () => boolean;
    /** 真正开扫。 */
    run: () => void;
    /** 页面空闲时跑一次；默认是 `whenIdle`，测试可注入。 */
    whenIdle?: (run: () => void, timeoutMs: number) => () => void;
    /** 首屏之后先等多久（默认 60 s）。 */
    startDelayMs?: number;
    /** 不安静时多久重试一次（默认 20 s）。 */
    retryMs?: number;
    /** 等这么久还没等到安静，就记一行日志说明「还在等」，之后不再重复（默认 10 分钟）。 */
    nagAfterMs?: number;
    /** 记录「还在等」的方式；默认 `console.info`，测试可注入。 */
    reportWaiting?: (waitedMs: number) => void;
    /** 定时器工厂；测试可注入。 */
    schedule?: (run: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
    cancel?: (timer: ReturnType<typeof setTimeout>) => void;
}

const DEFAULT_START_DELAY_MS = 60_000;
const DEFAULT_RETRY_MS = 20_000;
const DEFAULT_NAG_AFTER_MS = 10 * 60_000;
const IDLE_TIMEOUT_MS = 5_000;

/**
 * 安排一次补扫，返回取消函数。重复调用前请先取消上一次（调用方负责）。
 */
export const scheduleStartupCatchUpScan = (deps: StartupCatchUpScanDeps): (() => void) => {
    const {
        isQuiet,
        run,
        whenIdle = requestIdleSlot,
        startDelayMs = DEFAULT_START_DELAY_MS,
        retryMs = DEFAULT_RETRY_MS,
        nagAfterMs = DEFAULT_NAG_AFTER_MS,
        reportWaiting = (waitedMs: number) => {
            console.info(`[LocalLibraryWatch] the catch-up scan is still waiting for a quiet moment (${Math.round(waitedMs / 60_000)} min); it will run as soon as the app is idle and not playing.`);
        },
        schedule = (callback, delayMs) => setTimeout(callback, delayMs),
        cancel = timer => clearTimeout(timer),
    } = deps;

    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelIdle: (() => void) | null = null;
    let cancelled = false;
    let reportedWaiting = false;

    const clearTimer = (): void => {
        if (timer) {
            cancel(timer);
            timer = null;
        }
    };

    const waitForIdleThenRun = (): void => {
        cancelIdle = whenIdle(() => {
            cancelIdle = null;
            if (cancelled) return;
            if (!isQuiet()) {
                // 空闲回调来晚了一点，等下一个检查点。
                retry();
                return;
            }
            clearTimer();
            run();
        }, IDLE_TIMEOUT_MS);
    };

    const attempt = (): void => {
        timer = null;
        if (cancelled) return;
        if (!isQuiet()) {
            const waited = Date.now() - startedAt;
            if (waited >= nagAfterMs && !reportedWaiting) {
                reportedWaiting = true;
                reportWaiting(waited);
            }
            retry();
            return;
        }
        waitForIdleThenRun();
    };

    const retry = (): void => {
        clearTimer();
        if (cancelled) return;
        timer = schedule(attempt, retryMs);
    };

    timer = schedule(attempt, startDelayMs);

    return () => {
        cancelled = true;
        clearTimer();
        cancelIdle?.();
        cancelIdle = null;
    };
};
