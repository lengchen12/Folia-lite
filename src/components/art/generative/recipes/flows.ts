import { between, betweenInt } from '../random';
import type { GenerativeArtContext, GenerativeArtNode } from '../types';

/** #rrggbb 线性插值；解析失败退回 a。 */
const mixHex = (a: string, b: string, t: number): string => {
    const parse = (hex: string): [number, number, number] | null => {
        const clean = hex.replace('#', '');
        const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
        if (full.length < 6) return null;
        const n = Number.parseInt(full.slice(0, 6), 16);
        if (!Number.isFinite(n)) return null;
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const ca = parse(a);
    const cb = parse(b);
    if (!ca || !cb) return a;
    const channel = (i: number) => Math.round(ca[i] + (cb[i] - ca[i]) * t).toString(16).padStart(2, '0');
    return `#${channel(0)}${channel(1)}${channel(2)}`;
};

type Point = { x: number; y: number };

/** Catmull-Rom 风格的平滑折线：经过每个采样点，不产生尖角。 */
const smoothPath = (points: readonly Point[]): string => {
    if (points.length < 2) return '';
    let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
    for (let i = 0; i < points.length - 1; i += 1) {
        const p0 = points[i - 1] ?? points[i];
        const p1 = points[i];
        const p2 = points[i + 1];
        const p3 = points[i + 2] ?? p2;
        const c1x = p1.x + (p2.x - p0.x) / 6;
        const c1y = p1.y + (p2.y - p0.y) / 6;
        const c2x = p2.x - (p3.x - p1.x) / 6;
        const c2y = p2.y - (p3.y - p1.y) / 6;
        d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
    }
    return d;
};

/**
 * 层叠波浪（Layered Flow Waves）。
 *
 * 每条波带只画「上沿 + 一直灌到画外」，后一条盖住前一条的下半截，
 * 露出来的就是一条有厚度的波浪，层与层之间不会出现缝。
 *
 * 1. 波场整体随机倾斜（−55°…55°），不永远是水平水面；
 * 2. 所有波带共享波峰数与倾角，只有振幅 / 相位 / 纵向偏移逐层不同；
 * 3. 颜色按 accent →（ink 或 paper）拉色阶，再逐层做小范围偏色——不是一条纯色带。
 */
export const flowsRecipe = {
    id: 'flows',
    maxNodes: 48,
    build: ({ width, height, rand, palette, tone, alphaScale }: GenerativeArtContext): readonly GenerativeArtNode[] => {
        const layers = betweenInt(rand, 5, 9);
        const luminance = (hex: string): number => {
            const clean = hex.replace('#', '');
            const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
            const n = Number.parseInt(full.slice(0, 6), 16);
            if (!Number.isFinite(n)) return 0.5;
            return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
        };
        // 色板里 paper / ink 的明暗不保证按名字来（封面取色可能反着给），这里按亮度认一次。
        const dark = luminance(palette.ink) <= luminance(palette.paper) ? palette.ink : palette.paper;
        const light = dark === palette.ink ? palette.paper : palette.ink;
        // 底色必须严格跟 tone 走：色板里 paper / ink 的明暗可能反着给（封面取色不定），
        // 所以这里不按变量名，直接拿中性色打底、只掺一点强调色。
        const base = tone === 'paper' ? mixHex('#f6f5f1', palette.accent, 0.05) : mixHex('#0b0b10', palette.accent, 0.07);
        const nodes: GenerativeArtNode[] = [{ kind: 'rect', x: 0, y: 0, width, height, fill: base }];

        const from = palette.accent;
        // 深色底上波带往「暗」里收、浅色底上往「亮」里收，不按变量名猜。
        const to = tone === 'paper' ? light : dark;
        const angles = [0, 24, 90, 205, 270];

        const tilt = (between(rand, -55, 55) * Math.PI) / 180;
        const ux = Math.cos(tilt);
        const uy = Math.sin(tilt);
        const nx = -uy;
        const ny = ux;
        const diag = Math.hypot(width, height);
        const span = diag * 1.5;
        const depth = diag * 1.4;
        const cx0 = width / 2;
        const cy0 = height / 2;

        const crests = between(rand, 1.2, 2.1);
        const fieldTop = height * between(rand, -0.04, 0.12);
        const fieldHeight = height * between(rand, 0.7, 0.88);
        const step = fieldHeight / layers;
        const samples = 9;

        for (let layer = 0; layer < layers; layer += 1) {
            const t = layers === 1 ? 0 : layer / (layers - 1);
            const baseY = fieldTop + layer * step;
            const amp = Math.min(step * between(rand, 1.1, 1.9), height * 0.075);
            const phase = between(rand, 0, Math.PI * 2);
            const bandColor = mixHex(from, to, 0.1 + t * 0.78);
            // 逐层小范围偏色：让同一支颜色在层与层之间游走，避免"整块纯色"。
            const tint = mixHex(bandColor, rand() > 0.5 ? palette.accent : to, between(rand, 0.04, 0.16));

            const points: Point[] = [];
            for (let i = 0; i < samples; i += 1) {
                const k = i / (samples - 1);
                const wave = Math.sin(k * Math.PI * 2 * crests + phase) * amp;
                const along = (k - 0.5) * span;
                points.push({
                    x: cx0 + ux * along + nx * wave,
                    y: cy0 + uy * along + ny * wave + (baseY - cy0) * 0.92,
                });
            }

            const top = smoothPath(points);
            const first = points[0];
            const last = points[points.length - 1];
            const d = `${top} L ${(last.x + nx * depth).toFixed(2)} ${(last.y + ny * depth).toFixed(2)} L ${(first.x + nx * depth).toFixed(2)} ${(first.y + ny * depth).toFixed(2)} Z`;

            nodes.push({
                kind: 'path',
                d,
                gradient: {
                    from: mixHex(tint, palette.accent, 0.16),
                    to: mixHex(tint, to, 0.34),
                    angle: angles[Math.floor(rand() * angles.length) % angles.length],
                },
                opacity: Math.min(1, (0.96 - t * 0.1) * alphaScale),
            });

            // 上沿高光：独立一条不闭合的线，只给最上面四层，再多就成「描边海报」。
            if (layer < 4) {
                nodes.push({
                    kind: 'path',
                    d: top,
                    stroke: tone === 'paper' ? mixHex(palette.ink, '#ffffff', 0.5) : mixHex(palette.paper, '#ffffff', 0.6),
                    strokeWidth: between(rand, 0.7, 1.3),
                    opacity: Math.min(1, between(rand, 0.28, 0.5) * alphaScale),
                });
            }
        }

        return nodes;
    },
} as const;
