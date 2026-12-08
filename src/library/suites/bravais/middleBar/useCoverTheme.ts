// src/library/suites/bravais/middleBar/useCoverTheme.ts
//
// 高亮色（--mb-accent）不许写死紫色：它必须来自当前这张专辑封面。
//
// 取色直接用仓库现成的 extractColors（鲜艳优先 · 50×50 采样），再按「够艳、别太黑也别太白」
// 打分挑一个当主色，然后按明暗两套主题各推一支：
//   暗色：亮度抬到 0.56–0.74、饱和 0.42–0.92 —— 压在深色玻璃上要能亮起来
//   亮色：亮度压到 0.38–0.52 —— 压在纸色上要能沉下去
// 两支都算好一起挂到 CSS 变量上，切日光时不用重新取色。
//
// 约束与 useCoverTone 一致：同一张封面只算一次（模块级 Map）、不发网络请求、失败退回默认紫。

import { useEffect, useState } from 'react';
import { extractColors } from '../../../../utils/colorExtractor';
import { clamp01, hexToHsl, hslToHex } from '../../../../utils/themeColorMath';

export type CoverAccent = {
    accent: string;
    deep: string;
    arc: string;
};

export type CoverTheme = {
    dark: CoverAccent;
    light: CoverAccent;
};

const cache = new Map<string, CoverTheme>();
const pending = new Map<string, Promise<CoverTheme | null>>();

/** 一支色的「可用度」：越艳、越靠近中亮度越像主色。太灰的（接近黑白）直接淘汰。 */
function scoreColor(hex: string): number {
    const hsl = hexToHsl(hex);
    if (!hsl || !Number.isFinite(hsl.h) || hsl.s < 0.18) return -1;
    return hsl.s * Math.max(0, 1 - Math.abs(hsl.l - 0.5) * 1.2);
}

function buildAccent(h: number, s: number, l: number): CoverAccent {
    const hue = Number.isFinite(h) ? h : 265;
    return {
        accent: hslToHex({ h: hue, s: clamp01(s), l: clamp01(l) }),
        deep: hslToHex({ h: hue, s: clamp01(s * 0.92), l: clamp01(l - 0.14) }),
        arc: hslToHex({ h: hue, s: clamp01(s * 0.8), l: clamp01(l + 0.12) }),
    };
}

function toTheme(hex: string): CoverTheme | null {
    const hsl = hexToHsl(hex);
    if (!hsl || !Number.isFinite(hsl.h)) return null;
    return {
        dark: buildAccent(hsl.h, Math.min(0.92, Math.max(0.42, hsl.s)), Math.min(0.74, Math.max(0.56, hsl.l))),
        light: buildAccent(hsl.h, Math.min(0.9, Math.max(0.45, hsl.s)), Math.min(0.52, Math.max(0.38, hsl.l))),
    };
}

function resolveTheme(url: string): Promise<CoverTheme | null> {
    const cached = cache.get(url);
    if (cached) return Promise.resolve(cached);
    const inflight = pending.get(url);
    if (inflight) return inflight;

    const task = extractColors(url, 6)
        .then((colors) => {
            let best: string | null = null;
            let bestScore = 0;
            for (const color of colors) {
                const score = scoreColor(color);
                if (score > bestScore) {
                    bestScore = score;
                    best = color;
                }
            }
            if (!best) {
                pending.delete(url);
                return null;
            }
            const theme = toTheme(best);
            pending.delete(url);
            if (theme) cache.set(url, theme);
            return theme;
        })
        .catch(() => {
            pending.delete(url);
            return null;
        });

    pending.set(url, task);
    return task;
}

/** 没有封面 / 还在算 / 取不到够艳的色：返回 null，CSS 退回默认强调色。 */
export function useCoverTheme(url: string | null): CoverTheme | null {
    const [theme, setTheme] = useState<CoverTheme | null>(() => (url ? cache.get(url) ?? null : null));

    useEffect(() => {
        if (!url) {
            setTheme(null);
            return undefined;
        }
        const known = cache.get(url);
        if (known) {
            setTheme(known);
            return undefined;
        }
        let alive = true;
        void resolveTheme(url).then((next) => {
            if (alive) setTheme(next);
        });
        return () => {
            alive = false;
        };
    }, [url]);

    return theme;
}

/** 摊成六个内联 CSS 变量（挂在外壳上，.mb-root 继承）。亮暗两支都写，切主题不必重算。 */
export function coverThemeVars(theme: CoverTheme | null): Record<string, string> {
    if (!theme) return {};
    return {
        '--mb-accent-dark': theme.dark.accent,
        '--mb-accent-dark-deep': theme.dark.deep,
        '--mb-arc-dark': theme.dark.arc,
        '--mb-accent-light': theme.light.accent,
        '--mb-accent-light-deep': theme.light.deep,
        '--mb-arc-light': theme.light.arc,
    };
}
