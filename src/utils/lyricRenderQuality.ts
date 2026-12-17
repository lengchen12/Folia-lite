import type { CanvasDprCap, LyricAntialias, LyricRenderOverride, LyricRenderQuality, LyricRenderScale } from '../types';

// src/utils/lyricRenderQuality.ts
// 歌词画布的分辨率与抗锯齿（#929）：「动画与性能」里一个全局挡位，用 canvas / WebGL 画的歌词样式各自有一份覆盖，
// 默认「跟随全局」。这里是纯函数：校验存着的值、合出一个样式实际用的那一组、按样式自己的默认像素密度算出渲染倍率。
// 全局挡位存在 useVisualizerSettingsStore，样式的覆盖存在样式自己的 tuning 里，模组经 folium.visualizer 读写全局挡位。

export const LYRIC_RENDER_QUALITY_STORAGE_KEY = 'lyric_render_quality';

export const LYRIC_RENDER_SCALES = [0.5, 0.75, 1, 1.5, 2] as const satisfies readonly LyricRenderScale[];
export const LYRIC_ANTIALIAS_MODES = ['auto', 'on', 'off'] as const satisfies readonly LyricAntialias[];
/** 样式覆盖里抗锯齿的取值（「自动」只在全局挡位里有：就是跟着样式自己的默认）。 */
export const LYRIC_ANTIALIAS_OVERRIDES = ['global', 'on', 'off'] as const satisfies readonly LyricRenderOverride['antialias'][];

/** 默认就是各样式原来的样子：分辨率不加不减，抗锯齿按样式自己的默认。 */
export const DEFAULT_LYRIC_RENDER_QUALITY: LyricRenderQuality = { scale: 1, antialias: 'auto' };
export const DEFAULT_LYRIC_RENDER_OVERRIDE: LyricRenderOverride = { scale: 'global', antialias: 'global' };

/** 超采样后的渲染倍率最多到这么大（2 倍屏上再超采样 2 倍会是 4，显存和填充率都吃不消）。 */
export const MAX_LYRIC_PIXEL_RATIO = 3;

export const isLyricRenderScale = (value: unknown): value is LyricRenderScale => (LYRIC_RENDER_SCALES as readonly unknown[]).includes(value);

/** 存着的（或模组给的）全局挡位读成合法值，缺的、不认识的取默认。 */
export const normalizeLyricRenderQuality = (raw: unknown): LyricRenderQuality => {
    const input = raw && typeof raw === 'object' ? raw as Partial<Record<keyof LyricRenderQuality, unknown>> : {};
    return {
        scale: isLyricRenderScale(input.scale) ? input.scale : DEFAULT_LYRIC_RENDER_QUALITY.scale,
        antialias: (LYRIC_ANTIALIAS_MODES as readonly unknown[]).includes(input.antialias) ? input.antialias as LyricAntialias : DEFAULT_LYRIC_RENDER_QUALITY.antialias,
    };
};

/** 样式 tuning 里存着的覆盖读成合法值；没有这一项（旧的存档）就是全跟随全局。 */
export const normalizeLyricRenderOverride = (raw: unknown): LyricRenderOverride => {
    const input = raw && typeof raw === 'object' ? raw as Partial<Record<keyof LyricRenderOverride, unknown>> : {};
    return {
        scale: isLyricRenderScale(input.scale) ? input.scale : 'global',
        antialias: input.antialias === 'on' || input.antialias === 'off' ? input.antialias : 'global',
    };
};

/** 一个样式实际用的分辨率倍数与抗锯齿：覆盖里写了具体值就用它，否则用全局挡位。 */
export const resolveLyricRenderQuality = (global: LyricRenderQuality, override?: LyricRenderOverride | null): LyricRenderQuality => ({
    scale: override && override.scale !== 'global' ? override.scale : global.scale,
    antialias: override && override.antialias !== 'global' ? override.antialias : global.antialias,
});

/**
 * 渲染倍率：样式自己的默认像素密度（base，各样式原来怎么算还怎么算）先与像素密度上限 cap 取小，
 * 再乘上分辨率倍数，最多 MAX_LYRIC_PIXEL_RATIO；默认密度本来就超过上限时不再往上加，但缩小照样生效。
 * cap 与 scale 是两个正交的旋钮：cap 管「屏上一个 CSS 像素最多投几个设备像素」，scale 管相对倍率。
 * 不缩小（scale >= 1）时一律封 cap（scale = 1 时就是 min(base, cap)）；只有缩小（scale < 1）不封：
 * 2× 屏的 0.5× 恰好是 1:1，再封下去只会更模糊、省的显存也有限。
 */
export const resolveLyricPixelRatio = (base: number, scale: LyricRenderScale, cap = Number.POSITIVE_INFINITY) => {
    const safeBase = Number.isFinite(base) && base > 0 ? base : 1;
    const safeCap = Number.isFinite(cap) && cap > 0 ? cap : Number.POSITIVE_INFINITY;
    if (scale < 1) return safeBase * scale;
    const cappedBase = Math.min(safeBase, safeCap);
    const ratio = cappedBase * scale;
    return Math.max(cappedBase, Math.min(ratio, MAX_LYRIC_PIXEL_RATIO));
};

export const CANVAS_DPR_CAP_STORAGE_KEY = 'canvas_dpr_cap';

export const CANVAS_DPR_CAPS = ['auto', 1, 1.25, 1.5, 2] as const satisfies readonly CanvasDprCap[];

/** 默认「自动」：设备像素比超过 AUTO_CANVAS_DPR_MID_CAP 才封顶，100% / 125% 屏的观感不变。 */
export const DEFAULT_CANVAS_DPR_CAP: CanvasDprCap = 'auto';

/** 「自动」在 > 150% 屏封到多少（perf-budget.md §五：DPR 1.5 比 1 空闲多 38%）。 */
export const AUTO_CANVAS_DPR_CAP = 1.5;

/** 「自动」在 > 125%（含 150%）屏封到多少，200% 屏与 150% 屏封到上面的 1.5。 */
export const AUTO_CANVAS_DPR_MID_CAP = 1.25;

export const isCanvasDprCap = (value: unknown): value is CanvasDprCap => (CANVAS_DPR_CAPS as readonly unknown[]).includes(value);

/** 存着的（或配置码带来的）像素上限读成合法值，不认识的回「自动」。数字串（localStorage 就是这么存的）也认。 */
export const normalizeCanvasDprCap = (raw: unknown): CanvasDprCap => {
    if (isCanvasDprCap(raw)) return raw;
    if (typeof raw === 'string' && raw !== 'auto') {
        const parsed = Number(raw);
        if (isCanvasDprCap(parsed)) return parsed;
    }
    return DEFAULT_CANVAS_DPR_CAP;
};

/**
 * 这一台机器、这一档设置实际生效的像素密度上限（给 resolveLyricPixelRatio 当 cap 用）。
 * 「自动」≤ 125% 屏返回 Infinity（不封），> 125%（含 150%）返回 AUTO_CANVAS_DPR_MID_CAP，
 * > 150% 返回 AUTO_CANVAS_DPR_CAP；显式档直接返回那个数。
 */
export const resolveCanvasPixelCap = (cap: CanvasDprCap, devicePixelRatio?: number): number => {
    if (cap !== 'auto') return cap;
    const dpr = Number.isFinite(devicePixelRatio) && (devicePixelRatio as number) > 0
        ? devicePixelRatio as number
        : (typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1);
    if (dpr > AUTO_CANVAS_DPR_CAP) return AUTO_CANVAS_DPR_CAP;
    if (dpr > AUTO_CANVAS_DPR_MID_CAP) return AUTO_CANVAS_DPR_MID_CAP;
    return Number.POSITIVE_INFINITY;
};

/** 设置行与配置码回显用的短标签（「自动」「1.5×」）。 */
export const formatCanvasDprCap = (cap: CanvasDprCap, autoLabel = 'Auto') => (cap === 'auto' ? autoLabel : `${cap}×`);

/** 抗锯齿开不开：auto 用样式自己的默认。 */
export const resolveLyricAntialias = (antialias: LyricAntialias, styleDefault: boolean) => (
    antialias === 'auto' ? styleDefault : antialias === 'on'
);

/** 面板和命令面板里显示的分辨率倍数（“1.5×”）。 */
export const formatLyricRenderScale = (scale: LyricRenderScale) => `${scale}×`;
