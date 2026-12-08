import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTimeline } from '@/motion/timeline';

// 时间表是「先压暗、换内容、再亮回来」这类阶段唯一的时钟：它得按时间顺序放，不按写出顺序；
// 取消、暂停、变速都得真的停住，否则串起来的阶段会在别处补一个魔法数来对齐。

describe('the motion timeline', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('runs the stages in time order, not in the order they were written', () => {
        const clock = createTimeline();
        const seen: string[] = [];
        clock.at(200, () => seen.push('later'));
        clock.at(100, () => seen.push('sooner'));

        vi.advanceTimersByTime(150);
        expect(seen).toEqual(['sooner']);

        vi.advanceTimersByTime(60);
        expect(seen).toEqual(['sooner', 'later']);
        expect(clock.pending()).toBe(0);
    });

    it('lets a stage schedule the next one from the moment it ran', () => {
        const clock = createTimeline();
        const seen: string[] = [];
        clock.at(100, () => {
            seen.push('content swapped');
            clock.at(50, () => seen.push('light back'));
        });

        vi.advanceTimersByTime(120);
        expect(seen).toEqual(['content swapped']);

        vi.advanceTimersByTime(40);
        expect(seen).toEqual(['content swapped', 'light back']);
    });

    it('cancels one stage without touching the others', () => {
        const clock = createTimeline();
        const seen: string[] = [];
        const cover = clock.at(100, () => seen.push('covered'));
        clock.at(200, () => seen.push('entrance over'));

        cover.cancel();
        vi.advanceTimersByTime(300);

        expect(seen).toEqual(['entrance over']);
    });

    it('stops while paused and picks the stage up again on resume', () => {
        const clock = createTimeline();
        let ran = 0;
        clock.at(100, () => { ran += 1; });

        vi.advanceTimersByTime(60);
        clock.pause();
        vi.advanceTimersByTime(500);
        expect(ran).toBe(0);

        clock.resume();
        vi.advanceTimersByTime(45);
        expect(ran).toBe(1);
    });

    it('runs twice as fast at speed 2 and stops dead at speed 0', () => {
        const clock = createTimeline();
        let ran = 0;
        clock.at(200, () => { ran += 1; });

        clock.setSpeed(2);
        vi.advanceTimersByTime(100);
        expect(ran).toBe(1);

        const stopped = createTimeline();
        let never = 0;
        stopped.at(10, () => { never += 1; });
        stopped.setSpeed(0);
        vi.advanceTimersByTime(1000);
        expect(never).toBe(0);
    });
});
