import { between, betweenInt } from '../random';
import type { GenerativeArtContext, GenerativeArtNode } from '../types';

/**
 * 流线：十几条同向的贝塞尔曲线，粗细与透明度错开，像声波被拉长。
 * 横版（2:1 / 3:1）最像「一段音轨」，竖版（1:2 / 1:3）会变成瀑布。
 */
export const streamsRecipe = {
    id: 'streams',
    build: ({ width, height, rand, palette, alphaScale }: GenerativeArtContext): readonly GenerativeArtNode[] => {
        const nodes: GenerativeArtNode[] = [
            { kind: 'rect', x: 0, y: 0, width, height, fill: palette.paper },
        ];
        const lines = betweenInt(rand, 9, 15);
        const horizontal = width >= height;
        for (let line = 0; line < lines; line += 1) {
            const share = (line + 0.5) / lines;
            const drift = between(rand, -0.08, 0.08);
            const start = (horizontal ? height : width) * (share + drift);
            const bend = (horizontal ? height : width) * between(rand, 0.16, 0.34);
            const sweep = between(rand, 0.28, 0.62);
            const d = horizontal
                ? `M 0 ${start.toFixed(2)} C ${(width * sweep).toFixed(2)} ${(start - bend).toFixed(2)}, ${(width * (1 - sweep)).toFixed(2)} ${(start + bend).toFixed(2)}, ${width.toFixed(2)} ${start.toFixed(2)}`
                : `M ${start.toFixed(2)} 0 C ${(start - bend).toFixed(2)} ${(height * sweep).toFixed(2)}, ${(start + bend).toFixed(2)} ${(height * (1 - sweep)).toFixed(2)}, ${start.toFixed(2)} ${height.toFixed(2)}`;
            const accent = rand() < 0.3;
            nodes.push({
                kind: 'path',
                d,
                stroke: accent ? palette.accent : palette.ink,
                strokeWidth: between(rand, 0.6, 2.6),
                opacity: Math.min(1, (accent ? between(rand, 0.55, 0.9) : between(rand, 0.12, 0.34)) * alphaScale),
            });
        }
        return nodes;
    },
} as const;
