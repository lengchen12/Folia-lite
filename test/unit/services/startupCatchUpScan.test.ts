// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scheduleStartupCatchUpScan } from '@/services/startupCatchUpScan';

// 启动补扫的等待规则：首屏后 10 s 等一个空闲槽就扫一次，不再等「没在播放/没停在设置页」。
// 这里注入 whenIdle，用假定时器把等待压成一次 advance。

describe('startupCatchUpScan', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    const immediateIdle = (run: () => void): (() => void) => {
        run();
        return () => {};
    };

    it('首屏后先等 10 s，空闲时开扫', async () => {
        const run = vi.fn();
        const cancel = scheduleStartupCatchUpScan({ run, whenIdle: immediateIdle });

        await vi.advanceTimersByTimeAsync(9_000);
        expect(run).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1_000);
        expect(run).toHaveBeenCalledTimes(1);
        cancel();
    });

    it('取消之后不再开扫', async () => {
        const run = vi.fn();
        const cancel = scheduleStartupCatchUpScan({ run, whenIdle: immediateIdle });
        cancel();

        await vi.advanceTimersByTimeAsync(10_000);
        expect(run).not.toHaveBeenCalled();
    });

    it('空闲回调来晚时仍然执行，但只执行一次', async () => {
        const run = vi.fn();
        const idleCallbacks: Array<() => void> = [];
        const cancel = scheduleStartupCatchUpScan({
            run,
            whenIdle: (callback) => {
                idleCallbacks.push(callback);
                return () => {};
            },
        });

        await vi.advanceTimersByTimeAsync(10_000);
        expect(idleCallbacks).toHaveLength(1);
        expect(run).not.toHaveBeenCalled();

        idleCallbacks.shift()?.();
        idleCallbacks.shift()?.();
        expect(run).toHaveBeenCalledTimes(1);
        cancel();
    });
});
