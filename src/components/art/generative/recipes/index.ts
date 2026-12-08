import { dotsRecipe } from './dots';
import { flowsRecipe } from './flows';
import { strataRecipe } from './strata';
import { streamsRecipe } from './streams';
import type { GenerativeArtRecipe } from '../types';

/**
 * 配方登记表。加一张新图＝加一个文件 + 在这里挂上，别的都不用动。
 * 顺序会影响 seed 落到哪张图，所以新配方一律追加在末尾（不要插到中间，那会让现有封面全变）。
 */
export const GENERATIVE_ART_RECIPES: readonly GenerativeArtRecipe[] = [
    strataRecipe,
    streamsRecipe,
    dotsRecipe,
    flowsRecipe,
];
