// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { readStoredLyricRenderQuality } from '@/stores/visualizerSettingsPersistence';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import {
    AUTO_CANVAS_DPR_CAP,
    AUTO_CANVAS_DPR_MID_CAP,
    CANVAS_DPR_CAP_STORAGE_KEY,
    DEFAULT_CANVAS_DPR_CAP,
    DEFAULT_LYRIC_RENDER_QUALITY,
    LYRIC_RENDER_QUALITY_STORAGE_KEY,
    formatCanvasDprCap,
    isCanvasDprCap,
    normalizeCanvasDprCap,
    normalizeLyricRenderOverride,
    normalizeLyricRenderQuality,
    resolveCanvasPixelCap,
    resolveLyricAntialias,
    resolveLyricPixelRatio,
    resolveLyricRenderQuality,
} from '@/utils/lyricRenderQuality';

// test/unit/visualizer/lyricRenderQuality.test.ts
// 歌词画布的分辨率与抗锯齿（#929）：全局挡位与样式覆盖的读取、合并，渲染倍率的封顶，抗锯齿的「自动」。

describe('lyric render quality', () => {
    afterEach(() => localStorage.removeItem(LYRIC_RENDER_QUALITY_STORAGE_KEY));

    it('reads the stored global setting, falling back field by field', () => {
        expect(readStoredLyricRenderQuality()).toEqual(DEFAULT_LYRIC_RENDER_QUALITY);
        localStorage.setItem(LYRIC_RENDER_QUALITY_STORAGE_KEY, JSON.stringify({ scale: 1.5, antialias: 'off' }));
        expect(readStoredLyricRenderQuality()).toEqual({ scale: 1.5, antialias: 'off' });
        localStorage.setItem(LYRIC_RENDER_QUALITY_STORAGE_KEY, JSON.stringify({ scale: 3, antialias: 'on' }));
        expect(readStoredLyricRenderQuality()).toEqual({ scale: 1, antialias: 'on' });
        localStorage.setItem(LYRIC_RENDER_QUALITY_STORAGE_KEY, '{not json');
        expect(readStoredLyricRenderQuality()).toEqual(DEFAULT_LYRIC_RENDER_QUALITY);
        expect(normalizeLyricRenderQuality(null)).toEqual(DEFAULT_LYRIC_RENDER_QUALITY);
    });

    it('reads a style override, following the global setting where it says nothing', () => {
        expect(normalizeLyricRenderOverride(undefined)).toEqual({ scale: 'global', antialias: 'global' });
        expect(normalizeLyricRenderOverride({ scale: 0.75, antialias: 'off' })).toEqual({ scale: 0.75, antialias: 'off' });
        // 全局挡位才有「自动」，样式覆盖里不认。
        expect(normalizeLyricRenderOverride({ scale: '2', antialias: 'auto' })).toEqual({ scale: 'global', antialias: 'global' });
    });

    it('lets an override win field by field', () => {
        const global = { scale: 2, antialias: 'auto' } as const;
        expect(resolveLyricRenderQuality(global, null)).toEqual(global);
        expect(resolveLyricRenderQuality(global, { scale: 0.5, antialias: 'global' })).toEqual({ scale: 0.5, antialias: 'auto' });
        expect(resolveLyricRenderQuality(global, { scale: 'global', antialias: 'on' })).toEqual({ scale: 2, antialias: 'on' });
    });

    it('multiplies the style base, capping supersampling at 3 but never going below the base', () => {
        expect(resolveLyricPixelRatio(1, 1)).toBe(1);
        expect(resolveLyricPixelRatio(2, 0.5)).toBe(1);
        expect(resolveLyricPixelRatio(1, 2)).toBe(2);
        expect(resolveLyricPixelRatio(2, 1.5)).toBe(3);
        expect(resolveLyricPixelRatio(2, 2)).toBe(3);
        // 默认密度本来就过了上限：不再加，但也不压下来。
        expect(resolveLyricPixelRatio(3.5, 2)).toBe(3.5);
        expect(resolveLyricPixelRatio(Number.NaN, 1)).toBe(1);
        // 非法的 base / cap 当作 1 与不封顶。
        expect(resolveLyricPixelRatio(0, 2, 1.5)).toBe(2);
        expect(resolveLyricPixelRatio(-1, 2)).toBe(2);
        expect(resolveLyricPixelRatio(2, 2, 0)).toBe(3);
        expect(resolveLyricPixelRatio(2, 2, Number.NaN)).toBe(3);
        expect(resolveLyricPixelRatio(1.5, 2, -1)).toBe(3);
    });

    it('keeps the style default when anti-aliasing is auto', () => {
        expect(resolveLyricAntialias('auto', true)).toBe(true);
        expect(resolveLyricAntialias('auto', false)).toBe(false);
        expect(resolveLyricAntialias('on', false)).toBe(true);
        expect(resolveLyricAntialias('off', true)).toBe(false);
    });

    it('reads the pixel cap, accepting stored numbers and refusing anything else', () => {
        expect(DEFAULT_CANVAS_DPR_CAP).toBe('auto');
        expect(isCanvasDprCap('auto')).toBe(true);
        expect(isCanvasDprCap(1.25)).toBe(true);
        expect(isCanvasDprCap('1.25')).toBe(false);
        expect(isCanvasDprCap(3)).toBe(false);
        expect(normalizeCanvasDprCap('auto')).toBe('auto');
        expect(normalizeCanvasDprCap(1.5)).toBe(1.5);
        // localStorage 存的是字符串。
        expect(normalizeCanvasDprCap('1.25')).toBe(1.25);
        expect(normalizeCanvasDprCap('2')).toBe(2);
        expect(normalizeCanvasDprCap(3)).toBe('auto');
        expect(normalizeCanvasDprCap('1.5x')).toBe('auto');
        expect(normalizeCanvasDprCap(null)).toBe('auto');
        expect(formatCanvasDprCap('auto')).toBe('Auto');
        expect(formatCanvasDprCap('auto', '自动')).toBe('自动');
        expect(formatCanvasDprCap(1.25)).toBe('1.25×');
    });

    it('caps the device pixel ratio: auto segmented above 1.25, a chosen multiple always', () => {
        expect(resolveCanvasPixelCap('auto', 1)).toBe(Number.POSITIVE_INFINITY);
        expect(resolveCanvasPixelCap('auto', 1.25)).toBe(Number.POSITIVE_INFINITY);
        expect(resolveCanvasPixelCap('auto', 1.5)).toBe(AUTO_CANVAS_DPR_MID_CAP);
        expect(resolveCanvasPixelCap('auto', 1.75)).toBe(AUTO_CANVAS_DPR_CAP);
        expect(resolveCanvasPixelCap('auto', 2)).toBe(AUTO_CANVAS_DPR_CAP);
        expect(resolveCanvasPixelCap(1, 2)).toBe(1);
        expect(resolveCanvasPixelCap(1.5, 3)).toBe(1.5);
        // 设备像素比读不到时按 1 算。
        expect(resolveCanvasPixelCap('auto', Number.NaN)).toBe(Number.POSITIVE_INFINITY);
    });

    it('caps the base before multiplying, so a capped screen stays capped above 1×', () => {
        // 默认 1× 也受封顶：min(base, cap)。
        expect(resolveLyricPixelRatio(2, 1, 1.5)).toBe(1.5);
        expect(resolveLyricPixelRatio(1.5, 1, 1.25)).toBe(1.25);
        expect(resolveLyricPixelRatio(1.25, 1, 1.25)).toBe(1.25);
        expect(resolveLyricPixelRatio(1.25, 1, 1.5)).toBe(1.25);
        // 不封顶（Infinity）时 1× 保持原样。
        expect(resolveLyricPixelRatio(2, 1, Number.POSITIVE_INFINITY)).toBe(2);
        // 200% 屏（dpr 2）+ 上限 1.5 + 2× 分辨：base 先封到 1.5，再乘 2，仍受 3 的总上限。
        expect(resolveLyricPixelRatio(2, 2, 1.5)).toBe(3);
        // 1.25 上限 + 2×：1.25 × 2 = 2.5，低于总上限 3。
        expect(resolveLyricPixelRatio(2, 2, 1.25)).toBe(2.5);
        // 上限等于 base 时等同于不封。
        expect(resolveLyricPixelRatio(1, 2, 1)).toBe(2);
        // 上限比 base 大：不影响。
        expect(resolveLyricPixelRatio(1, 2, 2)).toBe(2);
        // 1× 以下（缩小）不被上限放开：仍按 base×scale。
        expect(resolveLyricPixelRatio(2, 0.5, 1.5)).toBe(1);
        expect(resolveLyricPixelRatio(3.5, 2, 1.5)).toBe(3);
    });

    it('stores and reads the cap through the visualizer store', () => {
        expect(useVisualizerSettingsStore.getState().canvasDprCap).toBe(DEFAULT_CANVAS_DPR_CAP);
        useVisualizerSettingsStore.getState().handleSetCanvasDprCap(2);
        expect(useVisualizerSettingsStore.getState().canvasDprCap).toBe(2);
        expect(localStorage.getItem(CANVAS_DPR_CAP_STORAGE_KEY)).toBe('2');
        useVisualizerSettingsStore.getState().handleSetCanvasDprCap(7 as never);
        // 非法值归一化回默认，不写成垃圾。
        expect(useVisualizerSettingsStore.getState().canvasDprCap).toBe(DEFAULT_CANVAS_DPR_CAP);
        useVisualizerSettingsStore.getState().handleSetCanvasDprCap('auto');
    });
});
