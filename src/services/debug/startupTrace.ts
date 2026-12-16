// src/services/debug/startupTrace.ts
//
// D1：启动观测。渲染层在关键点打一个 performance.mark，并把同样的名字经 preload 发给主进程，
// 写进 `<data>/logs/startup-trace.log`（和主进程自己的 moduleLoaded / whenReady / 窗口 / did-finish-load
// 在同一条时间线上）。同时挂一个 PerformanceObserver，把 first-paint / first-contentful-paint 与
// >50 ms 的 longtask 也记进去。
//
// 页面没有 Electron 桥（浏览器构建、测试）时只打 performance.mark，不发 IPC；观测失败不影响启动。

type StartupTracePayload = { name: string; at: number; detail?: string };

const hasWindow = (): boolean => typeof window !== 'undefined';

let observersInstalled = false;
const onceNames = new Set<string>();

const send = (payload: StartupTracePayload): void => {
    if (!hasWindow()) return;
    try {
        window.electron?.startupTrace?.(payload);
    } catch {
        // 观测通道坏了不该影响启动。
    }
};

/** 打一个启动时间线上的点；同一个名字可以多次（例如 longtask），需要一次的用 markStartupOnce。 */
export const markStartup = (name: string, detail?: string): void => {
    try {
        if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
            if (detail === undefined) performance.mark(name);
            else performance.mark(name, { detail });
        }
    } catch {
        // 重复 mark 或 detail 不被认都无所谓。
    }
    send(detail === undefined ? { name, at: Date.now() } : { name, at: Date.now(), detail });
};

/** 只记第一次：启动里程碑（首屏、首封面、首首 HiFi 就绪…）。 */
export const markStartupOnce = (name: string, detail?: string): void => {
    if (onceNames.has(name)) return;
    onceNames.add(name);
    markStartup(name, detail);
};

const round = (value: number): string => `${Math.round(value)}ms`;

const observe = (type: string, callback: (entries: PerformanceEntry[]) => void): void => {
    if (typeof PerformanceObserver === 'undefined') return;
    try {
        const observer = new PerformanceObserver(list => callback(list.getEntries()));
        observer.observe({ type, buffered: true });
    } catch {
        // 这个环境不认该条目类型（Node 里跑测试时常见）。
    }
};

/** 在入口最早处调一次。 */
export const installStartupTraceObservers = (): void => {
    if (observersInstalled) return;
    observersInstalled = true;
    observe('paint', entries => {
        for (const entry of entries) {
            if (entry.name === 'first-paint') markStartupOnce('firstPaint', round(entry.startTime));
            else if (entry.name === 'first-contentful-paint') markStartupOnce('firstContentfulPaint', round(entry.startTime));
        }
    });
    observe('longtask', entries => {
        for (const entry of entries) {
            const duration = entry.duration;
            if (duration < 50) continue;
            markStartup('longtask', `${round(duration)} at ${round(entry.startTime)}`);
        }
    });
};
