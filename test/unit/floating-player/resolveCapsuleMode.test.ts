import { describe, expect, it } from 'vitest';
import {
    CAPSULE_ACTIVE_WINDOW_MS,
    resolveCapsuleMode,
    type CapsuleModeInput,
} from '../../../src/components/floating-player/resolveCapsuleMode';

// 逐行对照 docs/plans/capsule-states.md §三。改这里的期望值等于改产品行为，先改那张表。

const IDLE = 1_000_000;

const base = (patch: Partial<CapsuleModeInput> = {}): CapsuleModeInput => ({
    layout: 'desktop',
    controlBarHidden: false,
    chromeHidden: false,
    isTouchRevealed: false,
    pointerInside: false,
    companionHovered: false,
    lastActivityAt: 0,
    now: IDLE,
    quickDwelled: false,
    isPositioning: false,
    overlayOpen: false,
    ...patch,
});

describe('resolveCapsuleMode', () => {
    it('鼠标停着不动、歌在播：rest', () => {
        expect(resolveCapsuleMode(base())).toBe('rest');
    });

    it('指针进入胶囊：expanded', () => {
        expect(resolveCapsuleMode(base({ pointerInside: true }))).toBe('expanded');
    });

    it('指针挂在胶囊右端的挂件上也算在里面：expanded', () => {
        expect(resolveCapsuleMode(base({ companionHovered: true }))).toBe('expanded');
    });

    it('触屏点开的 4 秒窗口里：expanded', () => {
        expect(resolveCapsuleMode(base({ isTouchRevealed: true }))).toBe('expanded');
    });

    it('指针停满 1 秒：quick', () => {
        expect(resolveCapsuleMode(base({ pointerInside: true, quickDwelled: true }))).toBe('quick');
    });

    it('停满 1 秒但指针已经离开：按窗口规则回落，不是 quick', () => {
        expect(resolveCapsuleMode(base({ quickDwelled: true }))).toBe('rest');
    });

    it('拖动胶囊时是 expanded', () => {
        expect(resolveCapsuleMode(base({ isPositioning: true }))).toBe('expanded');
    });

    it('槽位浮层开着时是 expanded', () => {
        expect(resolveCapsuleMode(base({ overlayOpen: true }))).toBe('expanded');
    });

    it('自动隐藏控制条时 none 优先于一切', () => {
        expect(resolveCapsuleMode(base({
            controlBarHidden: true,
            chromeHidden: true,
            isPositioning: true,
            overlayOpen: true,
            pointerInside: true,
        }))).toBe('none');
    });

    it('chrome 隐藏时是 rest：看不见，但不能让字幕让位', () => {
        expect(resolveCapsuleMode(base({ chromeHidden: true, pointerInside: true }))).toBe('rest');
    });

    it('活跃窗口边界：19.9 秒还在窗口里 → expanded', () => {
        expect(resolveCapsuleMode(base({
            lastActivityAt: IDLE - (CAPSULE_ACTIVE_WINDOW_MS - 100),
        }))).toBe('expanded');
    });

    it('活跃窗口边界：20.1 秒已经超了 → rest', () => {
        expect(resolveCapsuleMode(base({
            lastActivityAt: IDLE - (CAPSULE_ACTIVE_WINDOW_MS + 100),
        }))).toBe('rest');
    });

    it('指针在胶囊上：expanded（停满 1 秒则 quick）', () => {
        expect(resolveCapsuleMode(base({ pointerInside: true }))).toBe('expanded');
        expect(resolveCapsuleMode(base({ pointerInside: true, quickDwelled: true }))).toBe('quick');
    });

    it('被迫展开（暂停自动张开）时指针不在也是 expanded', () => {
        expect(resolveCapsuleMode(base({ autoExpanded: true }))).toBe('expanded');
    });

    it('指针停满 1 秒时 quick 优先于被迫展开', () => {
        expect(resolveCapsuleMode(base({ autoExpanded: true, pointerInside: true, quickDwelled: true }))).toBe('quick');
    });

    it('控制条被关掉时，被迫展开也不作数', () => {
        expect(resolveCapsuleMode(base({ autoExpanded: true, controlBarHidden: true }))).toBe('none');
    });
});
