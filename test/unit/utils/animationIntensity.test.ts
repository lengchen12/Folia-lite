import { describe, expect, it } from 'vitest';
import { ANIMATION_INTENSITIES, nextAnimationIntensity } from '../../../src/utils/animationIntensity';

// test/unit/utils/animationIntensity.test.ts
// 面板里那条动画强度芯片删掉后，命令面板的 animation-intensity-cycle 与主题持久化共用这一条循环；
// 顺序一旦改了，用户点两下就回不到原来的档位，所以在单元层钉住它。

describe('animation intensity cycle', () => {
    it('keeps the three intensities in their stored order', () => {
        expect(ANIMATION_INTENSITIES).toEqual(['calm', 'normal', 'chaotic']);
    });

    it('advances calm -> normal -> chaotic and wraps back to calm', () => {
        expect(nextAnimationIntensity('calm')).toBe('normal');
        expect(nextAnimationIntensity('normal')).toBe('chaotic');
        expect(nextAnimationIntensity('chaotic')).toBe('calm');
    });
});
