import { describe, it, expect } from 'vitest';
import {
    AUTOMIX_PROGRESS_DONE,
    resolveAutomixProgress,
} from '../../../../../src/components/floating-player/chrome/automixProgress';

// test/unit/components/floating-player/chrome/automixProgress.test.ts
// 这条进度的两端必须落在音频真的在的地方：起点按已经走过的毫秒折算，剩余时长
// 等于还没播完的那一段，中间不打折扣。

describe('resolveAutomixProgress', () => {
    it('starts at zero and runs the whole length when the blend just began', () => {
        expect(resolveAutomixProgress(60, 0)).toEqual({ fromRatio: 0, remainingSec: 60 });
    });

    it('picks up mid-blend without replaying the part already heard', () => {
        expect(resolveAutomixProgress(60, 15_000)).toEqual({ fromRatio: 0.25, remainingSec: 45 });
    });

    it('is done when the blend is already over', () => {
        expect(resolveAutomixProgress(60, 60_000)).toEqual({
            fromRatio: AUTOMIX_PROGRESS_DONE,
            remainingSec: 0,
        });
        expect(resolveAutomixProgress(60, 90_000)).toEqual({
            fromRatio: AUTOMIX_PROGRESS_DONE,
            remainingSec: 0,
        });
    });

    it('treats a negative or broken start as the beginning', () => {
        expect(resolveAutomixProgress(60, -5_000)).toEqual({ fromRatio: 0, remainingSec: 60 });
        expect(resolveAutomixProgress(60, Number.NaN)).toEqual({ fromRatio: 0, remainingSec: 60 });
    });

    it('has nothing to run without a length', () => {
        for (const seconds of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(resolveAutomixProgress(seconds, 1_000)).toEqual({
                fromRatio: AUTOMIX_PROGRESS_DONE,
                remainingSec: 0,
            });
        }
    });

    it('never reports progress outside 0–1', () => {
        const { fromRatio } = resolveAutomixProgress(0.5, 400);

        expect(fromRatio).toBeGreaterThanOrEqual(0);
        expect(fromRatio).toBeLessThanOrEqual(1);
    });
});
