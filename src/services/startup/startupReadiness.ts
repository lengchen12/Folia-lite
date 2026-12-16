// src/services/startup/startupReadiness.ts
// 启动就绪信号（启动门 §2.1）：每个落地面 / 曲库首读 / 会话恢复各自报告「就绪」，
// 只有第一次生效；React 侧用 useSyncExternalStore 订阅。无 React/store 依赖，可单测。

import { markStartupOnce } from '../debug/startupTrace';

export type StartupSurface = 'home' | 'discover' | 'queue' | 'player';

export type StartupReadinessSnapshot = {
    surfaces: Record<StartupSurface, boolean>;
    /** 曲库首读完成（成功或失败都算）。 */
    libraryLoaded: boolean;
    /** 恢复流程已给出「有没有队列」的结论。 */
    restoreQueueKnown: boolean;
    restoreHasQueue: boolean;
    /** restoreSession() 走到 finally（或整段被跳过）。 */
    restoreSettled: boolean;
    /** 首页已接收启动行请求（没有待办也算）。 */
    homeRowApplied: boolean;
};

const surfaces: Record<StartupSurface, boolean> = {
    home: false,
    discover: false,
    queue: false,
    player: false,
};
let libraryLoaded = false;
let restoreQueueKnown = false;
let restoreHasQueue = false;
let restoreSettled = false;
let homeRowApplied = false;

const snapshotOf = (): StartupReadinessSnapshot => ({
    surfaces: { ...surfaces },
    libraryLoaded,
    restoreQueueKnown,
    restoreHasQueue,
    restoreSettled,
    homeRowApplied,
});

let snapshot: StartupReadinessSnapshot = snapshotOf();
const listeners = new Set<() => void>();

const emit = (): void => {
    snapshot = snapshotOf();
    for (const listener of listeners) listener();
};

export const snapshotStartupReadiness = (): StartupReadinessSnapshot => snapshot;

export const subscribeStartupReadiness = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const markStartupSurfaceReady = (surface: StartupSurface, detail?: string): void => {
    if (surfaces[surface]) return;
    surfaces[surface] = true;
    emit();
    markStartupOnce(`startupReady.${surface}`, detail);
};

export const markStartupLibraryLoaded = (detail?: 'ok' | 'error'): void => {
    if (libraryLoaded) return;
    libraryLoaded = true;
    emit();
    markStartupOnce('startupReady.libraryLoaded', detail);
};

export const markStartupHomeRowApplied = (): void => {
    if (homeRowApplied) return;
    homeRowApplied = true;
    emit();
    markStartupOnce('startupReady.homeRowApplied');
};

/** 只认第一次：队列初态一旦定下就不再改口。 */
export const markStartupRestoreQueueDecided = (hasQueue: boolean): void => {
    if (restoreQueueKnown) return;
    restoreQueueKnown = true;
    restoreHasQueue = hasQueue;
    emit();
    markStartupOnce('startupReady.restoreQueue', hasQueue ? 'queue' : 'empty');
};

/** 只认第一次。 */
export const markStartupRestoreSettled = (detail?: string): void => {
    if (restoreSettled) return;
    restoreSettled = true;
    emit();
    markStartupOnce('startupReady.restoreSettled', detail);
};

/** 仅测试：清空所有就绪状态。 */
export const resetStartupReadinessForTests = (): void => {
    const hadAny = surfaces.home || surfaces.discover || surfaces.queue || surfaces.player
        || libraryLoaded || restoreQueueKnown || restoreHasQueue || restoreSettled || homeRowApplied;
    surfaces.home = false;
    surfaces.discover = false;
    surfaces.queue = false;
    surfaces.player = false;
    libraryLoaded = false;
    restoreQueueKnown = false;
    restoreHasQueue = false;
    restoreSettled = false;
    homeRowApplied = false;
    if (hadAny) emit();
};
