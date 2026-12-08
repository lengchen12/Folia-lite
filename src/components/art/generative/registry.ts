import { resolveGenerativeArtPalette, resolveGenerativeArtSize } from './aspect';
import { createRandom, hashString } from './random';
import { GENERATIVE_ART_RECIPES } from './recipes';
import type {
    GenerativeArtPalette,
    GenerativeArtPlan,
    GenerativeArtRatio,
    GenerativeArtRecipe,
    GenerativeArtSeed,
    GenerativeArtTone,
} from './types';

/** 单张图的硬上限；配方自己也会限，这里是兜底，防止有人写出几千节点把墙拖死。 */
const NODE_CEILING = 160;

export type BuildGenerativeArtInput = {
    seed: GenerativeArtSeed;
    ratio: GenerativeArtRatio;
    tone?: GenerativeArtTone;
    /** 指定配方（预览页/调试用）；不给就按 seed 稳定挑一张 */
    recipeId?: string;
    /**
     * 调用方手上已有真实颜色（播放器从专辑封面取到的那几个）时从这里传进来，
     * 压过 seed 派生的色板。构图仍然只由 seed + ratio 决定。
     */
    colors?: readonly string[];
};

/** 把调用方给的几个颜色归到 paper / ink / accent 三个角色上：最亮→纸、最暗→墨、最艳→强调。 */
const paletteFromColors = (colors: readonly string[], fallback: GenerativeArtPalette): GenerativeArtPalette => {
    const valid = colors.filter(c => typeof c === 'string' && /^#?[0-9a-f]{3,8}$/i.test(c.trim())).map(c => (c.startsWith('#') ? c : `#${c}`));
    if (valid.length === 0) return fallback;
    const luminance = (hex: string): number => {
        const clean = hex.replace('#', '');
        const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
        const n = Number.parseInt(full.slice(0, 6), 16);
        if (!Number.isFinite(n)) return 0.5;
        return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
    };
    const sorted = [...valid].sort((a, b) => luminance(b) - luminance(a));
    const paper = sorted[0];
    const ink = sorted[sorted.length - 1];
    const accent = sorted[Math.floor(sorted.length / 2)] ?? sorted[0];
    return { paper, ink, accent };
};

export const resolveGenerativeArtRecipe = (
    seed: GenerativeArtSeed,
    ratio: GenerativeArtRatio,
    recipeId?: string,
): GenerativeArtRecipe => {
    const candidates = GENERATIVE_ART_RECIPES.filter(recipe =>
        (recipeId ? recipe.id === recipeId : true) && (!recipe.ratios || recipe.ratios.includes(ratio)),
    );
    // 指定了但没这张（或这张不支持该画幅）时退回按 seed 挑，宁可画错风格也别画成空白。
    const pool = candidates.length > 0 ? candidates : GENERATIVE_ART_RECIPES;
    return pool[hashString(`${seed}:recipe`) % pool.length];
};

/**
 * 唯一的入口：seed + ratio → 一张可渲染的图。
 * 纯函数，不缓存也不碰 DOM，所以可以在 useMemo 里直接调。
 */
/**
 * 第一张「会动」的配方 id。空墙、封面这类需要有生气的地方用它，
 * 别硬写 id——配方改名是常事，改一次所有调用点都得跟着错。
 */
export const pickAnimatedRecipeId = (ratio?: GenerativeArtRatio): string | undefined =>
    GENERATIVE_ART_RECIPES.find(recipe => recipe.motion === 'animated' && (!ratio || !recipe.ratios || recipe.ratios.includes(ratio)))?.id;

export const buildGenerativeArt = ({
    seed,
    ratio,
    tone = 'ink',
    recipeId,
    colors,
}: BuildGenerativeArtInput): GenerativeArtPlan => {
    const { width, height } = resolveGenerativeArtSize(ratio);
    // 有真实颜色就用真实颜色；没有才退回按 seed 派生（保证纯函数性）。
    const palette = colors && colors.length > 0 ? paletteFromColors(colors, resolveGenerativeArtPalette(seed, tone)) : resolveGenerativeArtPalette(seed, tone);
    const recipe = resolveGenerativeArtRecipe(seed, ratio, recipeId);
    const recipeSeed = `${seed}:${ratio}:${tone}:${recipe.id}`;
    const nodes = recipe.build({
        seed,
        ratio,
        tone,
        width,
        height,
        palette,
        alphaScale: tone === 'paper' ? 1.7 : 1,
        rand: createRandom(recipeSeed),
    });
    const ceiling = Math.min(recipe.maxNodes ?? NODE_CEILING, NODE_CEILING);
    return {
        recipeId: recipe.id,
        ratio,
        tone,
        width,
        height,
        palette,
        nodes: nodes.length > ceiling ? nodes.slice(0, ceiling) : nodes,
    };
};
