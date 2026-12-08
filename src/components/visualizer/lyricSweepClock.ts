import { useEffect, useMemo } from 'react';
import { motionValue, type MotionValue } from 'framer-motion';

// src/components/visualizer/lyricSweepClock.ts
// 扫字遮罩的时钟。
//
// `mask-image` 与 `background-clip: text` 每变一次，浏览器就要把整行文字重新栅格化一遍；
// 在 240 Hz 屏幕上，逐帧驱动等于每秒重画 240 次，而人眼看到的只是遮罩边缘挪了一点。
// 把喂给扫字的时钟按 30 Hz 量化后，遮罩字符串一秒最多变 30 次（重画少 8 倍），
// 边缘仍是柔和的，所以看不出台阶；真正的字色变化（唱过 / 没唱过）不受影响。

/** 扫字几何一秒最多更新多少次。 */
export const LYRIC_SWEEP_STEPS_PER_SECOND = 30;

/**
 * 把时间对齐到 1/N 秒的格点上。
 *
 * 只用小于等于输入的那一格：遮罩不会先于声音走，字不会比唱早了。
 */
export const quantizeSweepTime = (
    time: number,
    stepsPerSecond: number = LYRIC_SWEEP_STEPS_PER_SECOND,
): number => {
    if (!Number.isFinite(time)) return 0;
    const steps = Number.isFinite(stepsPerSecond) ? Math.max(1, Math.round(stepsPerSecond)) : 1;
    return Math.floor(time * steps) / steps;
};

/**
 * 一个跟着 `source` 走、但只在格点上变的时钟。
 *
 * 返回的 motion value 在两次格点之间保持不变，于是下游的 `useTransform` 不会重新算字符串，
 * framer-motion 也就会跳过那次 style 写入。
 */
export const useQuantizedSweepTime = (
    source: MotionValue<number>,
    stepsPerSecond: number = LYRIC_SWEEP_STEPS_PER_SECOND,
): MotionValue<number> => {
    const quantized = useMemo(
        () => motionValue(quantizeSweepTime(source.get(), stepsPerSecond)),
        // 换一个源（比如这一行开始/停止走表）就换一个新的 clock，起点跟着源走。
        [source, stepsPerSecond],
    );

    useEffect(() => {
        const sync = () => {
            const next = quantizeSweepTime(source.get(), stepsPerSecond);
            if (next !== quantized.get()) quantized.set(next);
        };
        sync();
        return source.on('change', sync);
    }, [quantized, source, stepsPerSecond]);

    return quantized;
};
