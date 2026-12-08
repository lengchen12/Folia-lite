import type { HifiFallbackReason, HifiFallbackScope, HifiOutputMode } from '../../types/hifi';

// src/services/hifi/outputRecovery.ts
// 输出恢复的纯策略 + 薄记账（M3-14 S3）。
// 这里**不自己发起任何重建**：什么时候重建由既有的 mpvSession 路径决定（换歌要回独占、设备丢了重开输出、
// 降级后的会话策略），本模块只回答「此刻还允不允许一次受控恢复」，并把原因 / 作用域 / 冷却记清楚。
// 这样恢复判断不再是散在各处的隐式条件（rearmedGeneration、deviceReconnectAt 等），而是可测的一张表。

/** 设备级恢复冷却：同一台设备降级后至少等这么久，避免一有失败就反复拆建输出。 */
export const DEVICE_RECOVERY_COOLDOWN_MS = 30_000;

/** 每个代次最多允许的受控重建次数（计划书 §四：每代次一次）。 */
export const TRACK_REBUILD_LIMIT = 1;

export type OutputRecoveryState = {
    /** 当前代次；没有曲目时为 undefined。 */
    trackGeneration: number | undefined;
    /** 配置上要不要独占（意图）；不要独占就不存在「恢复」。 */
    exclusiveRequested: boolean | undefined;
    /** 证据算出来的实际输出模式。 */
    outputMode: HifiOutputMode | undefined;
    fallbackReason: HifiFallbackReason | undefined;
    fallbackScope: HifiFallbackScope | undefined;
    /** 上一次受控重建发生在哪一代；null = 还没有。 */
    rebuiltGeneration: number | null;
    /** 上一次设备级动作的时刻（ms）；null = 没有。 */
    deviceActionAt: number | null;
    now: number;
};

export type OutputRecoveryDecision =
    | {
        kind: 'none';
        reason:
              | 'not-requested'
              | 'established'
              | 'no-failure'
              | 'session-scope'
              | 'no-generation'
              | 'rebuilt-this-generation'
              | 'device-cooldown';
    }
    | { kind: 'rebuild'; scope: 'track'; reason: HifiFallbackReason };

/**
 * 恢复策略表（计划书 §四）：只判定「允许不允许」，不执行。
 * - 不要独占 / 已经是独占 / 没有降级原因 → 不动（其余路径照常）。
 * - session 作用域：本会话已经决定留在共享，等到这次会话结束（重启 / 重新来得及），不再自动重建。
 * - device 作用域：先看「这一代是不是已经重建过」，再看设备冷却；冷却期内一律不动。
 * - track 作用域：每个代次最多一次。
 */
export const decideOutputRecovery = (state: OutputRecoveryState): OutputRecoveryDecision => {
    if (state.exclusiveRequested !== true) return { kind: 'none', reason: 'not-requested' };
    if (state.outputMode === 'exclusive') return { kind: 'none', reason: 'established' };
    if (state.fallbackReason === undefined || state.fallbackReason === 'none') return { kind: 'none', reason: 'no-failure' };
    if (state.fallbackScope === 'session') return { kind: 'none', reason: 'session-scope' };
    if (state.trackGeneration === undefined) return { kind: 'none', reason: 'no-generation' };
    // 每代次一次：设备级也一样，冷却不是「可以无限重试」的许可。
    if (state.rebuiltGeneration === state.trackGeneration) return { kind: 'none', reason: 'rebuilt-this-generation' };
    if (state.fallbackScope === 'device'
        && state.deviceActionAt !== null
        && state.now - state.deviceActionAt < DEVICE_RECOVERY_COOLDOWN_MS) {
        return { kind: 'none', reason: 'device-cooldown' };
    }
    return { kind: 'rebuild', scope: 'track', reason: state.fallbackReason };
};

export type OutputRecoveryClock = {
    now?: () => number;
    /** 只写诊断日志，不影响任何行为。 */
    logInfo?: (message: string) => void;
};

export type OutputRecoveryCoordinator = {
    /**
     * 每次引擎状态变化来一次：只判定 + 记账 + 在结论变化时写一行日志，不发起动作。
     * 真正的重建仍由既有路径执行；执行完调用 noteRebuild。
     */
    observe: (state: Omit<OutputRecoveryState, 'rebuiltGeneration' | 'deviceActionAt' | 'now'>) => OutputRecoveryDecision;
    /** 既有路径真的完成了这一次受控重建：这一代不再允许第二次。 */
    noteRebuild: (trackGeneration: number | undefined) => void;
    /** 既有路径真的动过设备（重开输出、跟默认设备）：设备冷却从这一刻起算。 */
    noteDeviceAction: () => void;
    reset: () => void;
};

export const createOutputRecoveryCoordinator = ({ now = Date.now, logInfo = () => {} }: OutputRecoveryClock = {}): OutputRecoveryCoordinator => {
    let rebuiltGeneration: number | null = null;
    let deviceActionAt: number | null = null;
    let lastLogged = '';

    const observe: OutputRecoveryCoordinator['observe'] = state => {
        const decision = decideOutputRecovery({ ...state, rebuiltGeneration, deviceActionAt, now: now() });
        // 只在结论变化时写一行：状态推送很密，日志不能跟着刷。
        const key = decision.kind === 'rebuild' ? `rebuild:${decision.reason}` : `none:${decision.reason}`;
        if (key !== lastLogged) {
            lastLogged = key;
            if (decision.kind === 'rebuild') {
                logInfo(`[HiFi] output recovery: one controlled rebuild allowed (reason: ${decision.reason}, scope: ${decision.scope})`);
            } else {
                logInfo(`[HiFi] output recovery: no rebuild (${decision.reason})`);
            }
        }
        return decision;
    };

    return {
        observe,
        noteRebuild: trackGeneration => {
            rebuiltGeneration = trackGeneration ?? null;
        },
        noteDeviceAction: () => {
            deviceActionAt = now();
        },
        reset: () => {
            rebuiltGeneration = null;
            deviceActionAt = null;
            lastLogged = '';
        },
    };
};
