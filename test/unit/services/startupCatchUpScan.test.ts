// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scheduleStartupCatchUpScan } from '@/services/startupCatchUpScan';

// 启动补扫的等待规则：首屏后 60 s 看一次，不安静就 20 s 一次地等，直到安静（没有放弃时间）。
// 这里注入 isQuiet 和 whenIdle，用假定时器把「等多久」压成一次 advance。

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

    it('首屏后先等 60 s，安静时才开扫', async () => {
        const run = vi.fn();
        const cancel = scheduleStartupCatchUpScan({ isQuiet: () => true, run, whenIdle: immediateIdle });

        await vi.advanceTimersByTimeAsync(59_000);
        expect(run).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1_000);
        expect(run).toHaveBeenCalledTimes(1);
        cancel();
    });

    it('在播放时不扫，暂停后下一次检查点才扫', async () => {
        let quiet = false;
        const run = vi.fn();
        const cancel = scheduleStartupCatchUpScan({ isQuiet: () => quiet, run, whenIdle: immediateIdle });

        await vi.advanceTimersByTimeAsync(60_000);
        expect(run).not.toHaveBeenCalled();

        // 20 s 一次的检查点：还在播放就一直推迟。
        await vi.advanceTimersByTimeAsync(20_000);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(run).not.toHaveBeenCalled();

        quiet = true;
        await vi.advanceTimersByTimeAsync(20_000);
        expect(run).toHaveBeenCalledTimes(1);
        cancel();
    });

    it('没有放弃时间：等再久也会在安静后执行', async () => {
        let quiet = false;
        const run = vi.fn();
        const report = vi.fn();
        const cancel = scheduleStartupCatchUpScan({
            isQuiet: () => quiet,
            run,
            whenIdle: immediateIdle,
            reportWaiting: report,
        });

        // 二十分钟：远超旧的 10 分钟死线。
        await vi.advanceTimersByTimeAsync(20 * 60_000);
        expect(run).not.toHaveBeenCalled();
        // 「还在等」只记一次，不刷屏。
        expect(report).toHaveBeenCalledTimes(1);

        quiet = true;
        await vi.advanceTimersByTimeAsync(20_000);
        expect(run).toHaveBeenCalledTimes(1);
        cancel();
    });

    it('取消之后不再开扫', async () => {
        const run = vi.fn();
        const cancel = scheduleStartupCatchUpScan({ isQuiet: () => true, run, whenIdle: immediateIdle });
        cancel();

        await vi.advanceTimersByTimeAsync(60_000);
        expect(run).not.toHaveBeenCalled();
    });

    it('空闲回调来晚、期间又开始播放时，回到等待而不是硬扫', async () => {
        let quiet = true;
        const run = vi.fn();
        const idleCallbacks: Array<() => void> = [];
        const cancel = scheduleStartupCatchUpScan({
            isQuiet: () => quiet,
            run,
            whenIdle: (callback) => {
                idleCallbacks.push(callback);
                return () => {};
            },
        });

        await vi.advanceTimersByTimeAsync(60_000);
        expect(idleCallbacks).toHaveLength(1);

        // 空闲槽到了，但那时用户又按了播放。
        quiet = false;
        idleCallbacks.shift()?.();
        expect(run).not.toHaveBeenCalled();

        // 回到安静后，下一个检查点执行。
        quiet = true;
        await vi.advanceTimersByTimeAsync(20_000);
        idleCallbacks.shift()?.();
        expect(run).toHaveBeenCalledTimes(1);
        cancel();
    });
});
