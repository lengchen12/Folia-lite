import type { Theme } from '../types';

// src/utils/animationIntensity.ts
// 歌词动画强度只有三档，面板里那条芯片与命令面板的 animation-intensity-cycle 走同一条循环：
// calm -> normal -> chaotic -> calm。

export const ANIMATION_INTENSITIES: Theme['animationIntensity'][] = ['calm', 'normal', 'chaotic'];

export const nextAnimationIntensity = (
    current: Theme['animationIntensity'],
): Theme['animationIntensity'] => {
    const index = ANIMATION_INTENSITIES.indexOf(current);
    return ANIMATION_INTENSITIES[(index + 1) % ANIMATION_INTENSITIES.length];
};
