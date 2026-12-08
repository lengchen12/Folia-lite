import { hashString } from './random';
import type { GenerativeArtPalette, GenerativeArtRatio, GenerativeArtTone } from './types';

/** 短边恒为 100：所有配方都在这个坐标系里画，缩放交给 viewBox。 */
export const GENERATIVE_ART_UNIT = 100;

const RATIO_FACTORS: Record<GenerativeArtRatio, { x: number; y: number }> = {
    '1:1': { x: 1, y: 1 },
    '1:2': { x: 1, y: 2 },
    '2:1': { x: 2, y: 1 },
    '1:3': { x: 1, y: 3 },
    '3:1': { x: 3, y: 1 },
};

export const GENERATIVE_ART_RATIOS = Object.keys(RATIO_FACTORS) as GenerativeArtRatio[];

export const isGenerativeArtRatio = (value: unknown): value is GenerativeArtRatio =>
    typeof value === 'string' && (GENERATIVE_ART_RATIOS as readonly string[]).includes(value);

/** 画幅 → viewBox 尺寸。1:2 是 100×200，2:1 是 200×100，其余同理。 */
export const resolveGenerativeArtSize = (ratio: GenerativeArtRatio): { width: number; height: number } => {
    const factor = RATIO_FACTORS[ratio];
    return { width: GENERATIVE_ART_UNIT * factor.x, height: GENERATIVE_ART_UNIT * factor.y };
};

/**
 * 画幅的宽高比（width / height）。需要给 <svg> 之外的容器留 aspect-ratio 时用它，
 * 免得各处自己写 '1 / 2' 这种字符串。
 */
export const resolveGenerativeArtAspect = (ratio: GenerativeArtRatio): number => {
    const factor = RATIO_FACTORS[ratio];
    return factor.x / factor.y;
};

/**
 * seed → 一组颜色。色相来自 seed，饱和度/明度按 tone 定，
 * 所以同一首歌在暗界面和亮界面是同一个色相家族，只是明暗对调。
 */
export const resolveGenerativeArtPalette = (seed: string, tone: GenerativeArtTone): GenerativeArtPalette => {
    const hash = hashString(`${seed}:palette`);
    const hue = hash % 360;
    const drift = (hash >>> 9) % 40;
    if (tone === 'paper') {
        return {
            paper: `hsl(${hue} ${18 + drift / 2}% 93%)`,
            ink: `hsl(${hue} ${22 + drift / 2}% 24%)`,
            accent: `hsl(${(hue + 140 + drift) % 360} ${52 + drift}% 46%)`,
        };
    }
    return {
        paper: `hsl(${hue} ${14 + drift / 3}% 12%)`,
        ink: `hsl(${hue} ${16 + drift / 3}% 78%)`,
        accent: `hsl(${(hue + 140 + drift) % 360} ${48 + drift}% 62%)`,
    };
};
