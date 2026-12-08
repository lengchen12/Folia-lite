import { between, betweenInt } from '../random';
import type { GenerativeArtContext, GenerativeArtNode } from '../types';

/**
 * 地层：一条条横向断层带，下沿带一点起伏。
 * 适合 1:1 与 1:2、1:3 的竖版——竖着排更多层，看起来像剖面。
 */
export const strataRecipe = {
    id: 'strata',
    build: ({ width, height, rand, palette, alphaScale }: GenerativeArtContext): readonly GenerativeArtNode[] => {
        const nodes: GenerativeArtNode[] = [
            { kind: 'rect', x: 0, y: 0, width, height, fill: palette.paper },
        ];
        const bands = betweenInt(rand, 5, 9);
        const gap = height / bands;
        for (let band = 0; band < bands; band += 1) {
            const top = band * gap + between(rand, -gap * 0.12, gap * 0.12);
            const thickness = gap * between(rand, 0.42, 0.82);
            const wobble = between(rand, 2, 9);
            const steps = 4;
            let path = `M 0 ${top.toFixed(2)}`;
            for (let step = 1; step <= steps; step += 1) {
                const x = (width / steps) * step;
                const y = top + Math.sin((step / steps) * Math.PI * 2 + band) * wobble;
                path += ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
            }
            path += ` L ${width.toFixed(2)} ${(top + thickness).toFixed(2)} L 0 ${(top + thickness).toFixed(2)} Z`;
            const accentBand = rand() < 0.28;
            nodes.push({
                kind: 'path',
                d: path,
                fill: accentBand ? palette.accent : palette.ink,
                opacity: Math.min(1, (accentBand ? between(rand, 0.5, 0.85) : between(rand, 0.07, 0.2)) * alphaScale),
            });
        }
        return nodes;
    },
} as const;
