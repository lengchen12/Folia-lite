import { describe, expect, it, vi } from 'vitest';
import { DEVICE_RECOVERY_COOLDOWN_MS, TRACK_REBUILD_LIMIT, createOutputRecoveryCoordinator, decideOutputRecovery, type OutputRecoveryState } from '@/services/hifi/outputRecovery';

// test/unit/hifi/outputRecovery.test.ts
// 输出恢复的纯策略与薄记账：不要独占 / 已经独占 / 没有降级原因都不动；session 作用域不再自动重建；
// track 与 device 作用域每个代次最多一次；device 作用域还要等满冷却；协调者只在结论变化时写一行日志，
// 冷却与重建记账都由注入的时钟驱动，绝不自己发起重建。

const baseState = (overrides: Partial<OutputRecoveryState> = {}): OutputRecoveryState => ({
    trackGeneration: 3,
    exclusiveRequested: true,
    outputMode: 'shared',
    fallbackReason: 'under-run-storm',
    fallbackScope: 'track',
    rebuiltGeneration: null,
    deviceActionAt: null,
    now: 0,
    ...overrides,
});

describe('hifi output recovery policy', () => {
    it('does nothing when the exclusive output was never requested', () => {
        expect(decideOutputRecovery(baseState({ exclusiveRequested: false, fallbackReason: 'device-busy', fallbackScope: 'device' })))
            .toEqual({ kind: 'none', reason: 'not-requested' });
    });

    it('does nothing while the exclusive output is established', () => {
        expect(decideOutputRecovery(baseState({ outputMode: 'exclusive', fallbackReason: 'none', fallbackScope: null })))
            .toEqual({ kind: 'none', reason: 'established' });
    });

    it('does nothing without a fallback reason', () => {
        expect(decideOutputRecovery(baseState({ outputMode: 'unknown', fallbackReason: 'none', fallbackScope: null })))
            .toEqual({ kind: 'none', reason: 'no-failure' });
    });

    it('never rebuilds on its own for a session-wide fallback', () => {
        expect(decideOutputRecovery(baseState({ fallbackScope: 'session', now: 10 * 60_000 })))
            .toEqual({ kind: 'none', reason: 'session-scope' });
    });

    it('refuses a rebuild when the output no longer belongs to a track generation', () => {
        expect(decideOutputRecovery(baseState({ trackGeneration: undefined })))
            .toEqual({ kind: 'none', reason: 'no-generation' });
    });

    it('allows one controlled rebuild per track generation', () => {
        const coordinator = createOutputRecoveryCoordinator();
        expect(coordinator.observe({ exclusiveRequested: true, outputMode: 'shared', fallbackReason: 'under-run-storm', fallbackScope: 'track', trackGeneration: 3 }))
            .toEqual({ kind: 'rebuild', scope: 'track', reason: 'under-run-storm' });

        coordinator.noteRebuild(3);
        expect(TRACK_REBUILD_LIMIT).toBe(1);
        expect(coordinator.observe({ exclusiveRequested: true, outputMode: 'shared', fallbackReason: 'under-run-storm', fallbackScope: 'track', trackGeneration: 3 }))
            .toEqual({ kind: 'none', reason: 'rebuilt-this-generation' });

        // 换歌之后是新一代，允许再一次受控重建。
        expect(coordinator.observe({ exclusiveRequested: true, outputMode: 'shared', fallbackReason: 'under-run-storm', fallbackScope: 'track', trackGeneration: 4 }))
            .toEqual({ kind: 'rebuild', scope: 'track', reason: 'under-run-storm' });
    });

    it('holds a device-level fallback through its cooldown and still allows only one rebuild per generation', () => {
        let now = 0;
        const coordinator = createOutputRecoveryCoordinator({ now: () => now });
        coordinator.noteDeviceAction();
        const deviceFallback = { exclusiveRequested: true, outputMode: 'unknown' as const, fallbackReason: 'device-busy' as const, fallbackScope: 'device' as const, trackGeneration: 5 };

        expect(coordinator.observe(deviceFallback)).toEqual({ kind: 'none', reason: 'device-cooldown' });

        // 冷却到点后允许一次。
        now = DEVICE_RECOVERY_COOLDOWN_MS;
        expect(coordinator.observe(deviceFallback)).toEqual({ kind: 'rebuild', scope: 'track', reason: 'device-busy' });

        coordinator.noteRebuild(5);
        expect(coordinator.observe(deviceFallback)).toEqual({ kind: 'none', reason: 'rebuilt-this-generation' });
    });

    it('logs only when the decision changes', () => {
        const logInfo = vi.fn();
        let now = 0;
        const coordinator = createOutputRecoveryCoordinator({ now: () => now, logInfo });
        const state = { exclusiveRequested: true, outputMode: 'shared' as const, fallbackReason: 'under-run-storm' as const, fallbackScope: 'track' as const, trackGeneration: 3 };

        coordinator.observe(state);
        coordinator.observe(state);
        expect(logInfo).toHaveBeenCalledTimes(1);
        expect(logInfo.mock.calls[0]?.[0]).toBe('[HiFi] output recovery: one controlled rebuild allowed (reason: under-run-storm, scope: track)');

        coordinator.noteRebuild(3);
        coordinator.observe(state);
        now += 1;
        coordinator.observe(state);
        expect(logInfo).toHaveBeenCalledTimes(2);
        expect(logInfo.mock.calls[1]?.[0]).toBe('[HiFi] output recovery: no rebuild (rebuilt-this-generation)');

        // 同一结论不重复刷屏。
        coordinator.observe(state);
        expect(logInfo).toHaveBeenCalledTimes(2);
    });

    it('drives the device cooldown from the injected clock', () => {
        let now = 1_000;
        const coordinator = createOutputRecoveryCoordinator({ now: () => now });
        coordinator.noteDeviceAction();
        const deviceFallback = { exclusiveRequested: true, outputMode: 'unknown' as const, fallbackReason: 'device-lost' as const, fallbackScope: 'device' as const, trackGeneration: 7 };

        now = 1_000 + DEVICE_RECOVERY_COOLDOWN_MS - 1;
        expect(coordinator.observe(deviceFallback)).toEqual({ kind: 'none', reason: 'device-cooldown' });

        now = 1_000 + DEVICE_RECOVERY_COOLDOWN_MS;
        expect(coordinator.observe(deviceFallback)).toEqual({ kind: 'rebuild', scope: 'track', reason: 'device-lost' });
    });

    it('clears the bookkeeping on reset', () => {
        const coordinator = createOutputRecoveryCoordinator();
        coordinator.noteDeviceAction();
        coordinator.noteRebuild(3);
        coordinator.reset();
        expect(decideOutputRecovery(baseState({ fallbackScope: 'device', rebuiltGeneration: null, deviceActionAt: null })))
            .toEqual({ kind: 'rebuild', scope: 'track', reason: 'under-run-storm' });
        expect(coordinator.observe({ exclusiveRequested: true, outputMode: 'unknown', fallbackReason: 'device-busy', fallbackScope: 'device', trackGeneration: 3 }))
            .toEqual({ kind: 'rebuild', scope: 'track', reason: 'device-busy' });
    });
});
