import { between } from '../random';
import type { GenerativeArtContext, GenerativeArtNode } from '../types';

/**
 * 网点：按对角线密度铺一层圆点，半径随位置衰减，像半调印刷。
 * 最省节点也最耐裁——缩到 64px 的缝侧栏里还认得出。
 */
export const dotsRecipe = {
    id: 'dots',
    build: ({ width, height, rand, palette, alphaScale }: GenerativeArtContext): readonly GenerativeArtNode[] => {
        const nodes: GenerativeArtNode[] = [
            { kind: 'rect', x: 0, y: 0, width, height, fill: palette.paper },
        ];
        const columns = 9;
        const rows = Math.max(3, Math.round((columns * height) / width));
        const stepX = width / columns;
        const stepY = height / rows;
        const phase = between(rand, 0, Math.PI * 2);
        for (let row = 0; row < rows; row += 1) {
            for (let column = 0; column < columns; column += 1) {
                const nx = column / (columns - 1);
                const ny = row / Math.max(1, rows - 1);
                const falloff = Math.sin(nx * Math.PI + phase) * Math.cos(ny * Math.PI * 0.9 + phase);
                const radius = Math.max(0.4, (stepX * 0.42) * (0.25 + Math.abs(falloff)));
                if (radius < 0.9) continue;
                nodes.push({
                    kind: 'circle',
                    cx: stepX * (column + 0.5),
                    cy: stepY * (row + 0.5),
                    r: radius,
                    fill: falloff > 0.55 ? palette.accent : palette.ink,
                    opacity: Math.min(1, between(rand, 0.16, 0.5) * alphaScale),
                });
            }
        }
        return nodes;
    },
} as const;
