// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 队列模块带模块级状态（started / tasks），每条测试重新 import 一次拿到干净实例。
const loadQueue = () => {
    vi.resetModules();
    return import('../../../src/services/startupIdleQueue');
};

describe('startupIdleQueue', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        // 固定走 whenIdle 的定时器兜底路径（jsdom 没有 requestIdleCallback）。
        const idleWindow = window as unknown as { requestIdleCallback?: unknown; cancelIdleCallback?: unknown };
        idleWindow.requestIdleCallback = undefined;
        idleWindow.cancelIdleCallback = undefined;
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('整体推迟 30 s，然后一条一条按顺序跑', async () => {
        const { enqueueStartupIdleTask, startStartupIdleQueue } = await loadQueue();
        const order: string[] = [];
        enqueueStartupIdleTask('first', () => {
            order.push('first');
        });
        enqueueStartupIdleTask('second', () => {
            order.push('second');
        });

        startStartupIdleQueue();
        await vi.advanceTimersByTimeAsync(29_000);
        expect(order).toEqual([]);

        await vi.advanceTimersByTimeAsync(1_100);
        expect(order).toEqual(['first']);

        await vi.advanceTimersByTimeAsync(400);
        expect(order).toEqual(['first', 'second']);
    });

    it('一条失败不影响后面的任务', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { enqueueStartupIdleTask, startStartupIdleQueue } = await loadQueue();
        const order: string[] = [];
        enqueueStartupIdleTask('broken', () => {
            throw new Error('boom');
        });
        enqueueStartupIdleTask('fine', () => {
            order.push('fine');
        });

        startStartupIdleQueue();
        await vi.advanceTimersByTimeAsync(31_000);
        await vi.advanceTimersByTimeAsync(400);

        expect(order).toEqual(['fine']);
        expect(warn).toHaveBeenCalledWith('[StartupIdle] "broken" failed', expect.any(Error));
    });


    it('正在播放时不动手：暂停后（下一个检查点）才跑', async () => {
        const { enqueueStartupIdleTask, startStartupIdleQueue } = await loadQueue();
        const { usePlaybackStore } = await import('../../../src/stores/usePlaybackStore');
        const { PlayerState } = await import('../../../src/types');
        usePlaybackStore.setState({ playerState: PlayerState.PLAYING });
        const run = vi.fn();
        enqueueStartupIdleTask('while playing', run);

        startStartupIdleQueue();
        await vi.advanceTimersByTimeAsync(31_000);
        // 30 s 到了，但首屏那会儿正在放歌：先不跑。
        expect(run).not.toHaveBeenCalled();

        usePlaybackStore.setState({ playerState: PlayerState.PAUSED });
        // 播放状态的轮询是 2 s 一次，等到它 + 空闲兜底的 50 ms。
        await vi.advanceTimersByTimeAsync(2_100);
        await vi.advanceTimersByTimeAsync(200);
        expect(run).toHaveBeenCalledTimes(1);
    });

    it('重复调用只排水一次', async () => {
        const { enqueueStartupIdleTask, startStartupIdleQueue } = await loadQueue();
        const run = vi.fn();
        enqueueStartupIdleTask('once', run);
        startStartupIdleQueue();
        startStartupIdleQueue();

        await vi.advanceTimersByTimeAsync(31_000);
        expect(run).toHaveBeenCalledTimes(1);
    });
});
