import { useEffect, useMemo, useRef, useState } from 'react';

// src/library/suites/bravais/useProgressiveReveal.ts
// 一次把几十张磁贴推上墙，第一帧就要为每一张解封面、量尺寸、排翻牌，实测在结果墙上要 130–170ms。
// 这里把入场拆成「先铺满一屏、再多批补齐」，让第一帧只承担首屏那几张，剩下的在随后几帧里长出来——
// 观感是一面墙逐步展开，而不是按完回车先顿一下再整面出现。
// key 变化（换查询 / 换范围 / 换排序 / 结果数变了）就回到首屏重新展开。

export type ProgressiveRevealOptions = {
    /** 第一帧就上屏的张数，默认一屏多一点。 */
    first?: number;
    /** 之后每帧补几张。 */
    batch?: number;
    /** 批与批之间隔多久，留出一帧给绘制。 */
    delayMs?: number;
};

export function useProgressiveReveal<T>(
    items: readonly T[],
    key: string,
    { first = 8, batch = 8, delayMs = 32 }: ProgressiveRevealOptions = {},
): readonly T[] {
    const total = items.length;
    const [shown, setShown] = useState(() => Math.min(first, total));
    const keyRef = useRef(key);

    // 换一批结果：回到首屏。同一批结果里条数变少（过滤后）就夹住，不回头重新展开。
    useEffect(() => {
        if (keyRef.current !== key) {
            keyRef.current = key;
            setShown(Math.min(first, total));
            return;
        }
        setShown(current => Math.min(Math.max(current, Math.min(first, total)), total));
    }, [key, total, first]);

    // 还有没上屏的：隔一会儿补一批，直到补齐。
    useEffect(() => {
        if (shown >= total) return undefined;
        const timer = window.setTimeout(() => {
            setShown(current => Math.min(current + batch, total));
        }, delayMs);
        return () => window.clearTimeout(timer);
    }, [shown, total, batch, delayMs]);

    return useMemo(() => (shown >= total ? items : items.slice(0, shown)), [items, shown, total]);
}
