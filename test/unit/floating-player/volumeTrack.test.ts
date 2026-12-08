import { describe, expect, it } from 'vitest';

import {
    formatVolumePercent,
    VOLUME_KEY_STEP,
    volumeRatioFromPointer,
} from '../../../src/components/floating-player/volumeTrack';

// test/unit/floating-player/volumeTrack.test.ts
// 音量条的读数只会在边界上出错：指针跑到轨道外面、元素还没布局（宽度 0）、
// 以及百分比取整。这三种都写成表，改手感时先看这里有没有被碰坏。

describe('volumeRatioFromPointer', () => {
    const rect = { left: 100, width: 200 };

    it('把轨道内的 clientX 换成 0..1 的比例', () => {
        expect(volumeRatioFromPointer(rect, 100)).toBe(0);
        expect(volumeRatioFromPointer(rect, 150)).toBe(0.25);
        expect(volumeRatioFromPointer(rect, 200)).toBe(0.5);
        expect(volumeRatioFromPointer(rect, 300)).toBe(1);
    });

    it('拖过两端时钳在 0 和 1，不会返回负数或大于 1', () => {
        expect(volumeRatioFromPointer(rect, 40)).toBe(0);
        expect(volumeRatioFromPointer(rect, -900)).toBe(0);
        expect(volumeRatioFromPointer(rect, 640)).toBe(1);
    });

    it('宽度为 0 或非有限值时回退，音量不接受 NaN', () => {
        expect(volumeRatioFromPointer({ left: 0, width: 0 }, 50)).toBe(0);
        expect(volumeRatioFromPointer({ left: 0, width: 0 }, 50, 0.4)).toBe(0.4);
        expect(volumeRatioFromPointer({ left: 0, width: Number.NaN }, 50)).toBe(0);
        expect(volumeRatioFromPointer({ left: 0, width: Number.POSITIVE_INFINITY }, 50)).toBe(0);
    });

    it('clientX 不是有限值时也回退', () => {
        expect(volumeRatioFromPointer(rect, Number.NaN)).toBe(0);
        expect(volumeRatioFromPointer(rect, Number.NaN, 0.8)).toBe(0.8);
    });
});

describe('formatVolumePercent', () => {
    it('取整成 0..100 的百分比', () => {
        expect(formatVolumePercent(0)).toBe('0%');
        expect(formatVolumePercent(0.004)).toBe('0%');
        expect(formatVolumePercent(0.256)).toBe('26%');
        expect(formatVolumePercent(1)).toBe('100%');
    });

    it('越界值先钳位再取整', () => {
        expect(formatVolumePercent(-0.5)).toBe('0%');
        expect(formatVolumePercent(3)).toBe('100%');
    });
});

describe('VOLUME_KEY_STEP', () => {
    it('键盘一次走 5%', () => {
        expect(VOLUME_KEY_STEP).toBe(0.05);
    });
});
