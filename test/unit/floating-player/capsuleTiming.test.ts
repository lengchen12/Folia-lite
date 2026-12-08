import { describe, expect, it } from 'vitest';
import { CAPSULE_TIMING } from '../../../src/components/floating-player/capsuleTiming';
import { CAPSULE_ACTIVE_WINDOW_MS } from '../../../src/components/floating-player/resolveCapsuleMode';

// src/components/floating-player/capsuleTiming.ts
// 这几个数是手感（docs/plans/capsule-states.md §三/§五 P2）。散在三个文件里的时候，
// 注释写着 1 秒、代码还是 250，改了也没人发现；所以这里钉死值，改的时候必须同时改测试。
describe('胶囊的时间常量', () => {
    it('悬停 1 秒才浮出快捷行（原来是 250 ms）', () => {
        expect(CAPSULE_TIMING.quickDwellMs).toBe(1000);
    });

    it('在时间轴槽位上停满 500 ms 才进时间线', () => {
        expect(CAPSULE_TIMING.timelineHoverMs).toBe(500);
    });

    it('活跃窗口 20 秒，判定函数用的是同一个数', () => {
        expect(CAPSULE_TIMING.activeWindowMs).toBe(20_000);
        expect(CAPSULE_ACTIVE_WINDOW_MS).toBe(CAPSULE_TIMING.activeWindowMs);
    });

    it('进/出的窗帘延迟仍是 20 / 100 ms（路过的指针不该撑开）', () => {
        expect(CAPSULE_TIMING.expandEnterDelayMs).toBe(20);
        expect(CAPSULE_TIMING.collapseGraceMs).toBe(100);
    });
});
