import { describe, expect, it } from 'vitest';
import {
    buildDisplacementDataUrl,
    buildDisplacementField,
    encodeDisplacementField,
    roundedRectDistance,
    type CanvasLike,
} from '../../../src/components/glass/glassDisplacement';

const sample = (field: ReturnType<typeof buildDisplacementField>, x: number, y: number) => {
    const index = y * field.width + x;
    return { dx: field.dx[index], dy: field.dy[index] };
};

describe('roundedRectDistance', () => {
    it('中间为负、边上为零、外面为正', () => {
        expect(roundedRectDistance(60, 24, 120, 48, 8)).toBeLessThan(-10);
        expect(Math.abs(roundedRectDistance(60, 0, 120, 48, 8))).toBeLessThan(0.01);
        expect(roundedRectDistance(60, -6, 120, 48, 8)).toBeGreaterThan(5);
    });
});

describe('buildDisplacementField', () => {
    const field = buildDisplacementField({ width: 120, height: 48, radius: 16, bevel: 8 });

    it('是一整块玻璃板：内部也在折射，但比边缘轻得多', () => {
        // 正中是对称点，梯度本来就该为 0；真正的「内部折射」要在偏轴的取样点上才看得到。
        const center = sample(field, 60, 24);
        expect(Math.abs(center.dx)).toBeLessThan(0.02);
        expect(Math.abs(center.dy)).toBeLessThan(0.01);

        const inner = sample(field, 90, 24);
        expect(Math.abs(inner.dx)).toBeGreaterThan(0.004);
        expect(Math.abs(inner.dx)).toBeLessThan(0.95);

        // 边缘必须明显强于内部，否则又变成「一圈玻璃边 + 中间一片平」。
        const rim = sample(field, 115, 24);
        expect(Math.abs(rim.dx)).toBeGreaterThan(Math.abs(inner.dx) * 1.2);
    });

    it('表面起伏让内部也以不同的方式偏折（不是一圈边）', () => {
        const flat = buildDisplacementField({ width: 128, height: 72, radius: 28, bevel: 12, warp: 0 });
        const wavy = buildDisplacementField({ width: 128, height: 72, radius: 28, bevel: 12, warp: 0.85 });
        const at = (field: typeof flat, x: number, y: number) => field.dx[y * field.width + x];
        // 平坦版内部只剩穹顶，两个相邻点几乎一样；起伏版应当明显不同。
        expect(Math.abs(at(flat, 60, 30) - at(flat, 74, 30))).toBeLessThan(0.05);
        expect(Math.abs(at(wavy, 60, 30) - at(wavy, 74, 30))).toBeGreaterThan(0.08);
        for (let index = 0; index < wavy.dx.length; index += 1) {
            expect(Math.abs(wavy.dx[index])).toBeLessThanOrEqual(1);
        }
    });
    it('边缘镜像把环带内的采样点往内推，深处不受影响', () => {
        const plain = buildDisplacementField({ width: 200, height: 72, radius: 28, bevel: 14, echo: 0 });
        const echoed = buildDisplacementField({ width: 200, height: 72, radius: 28, bevel: 14, echo: 1 });
        const at = (field: typeof plain, x: number, y: number) => field.dx[y * field.width + x];
        // 左边缘附近：镜像版更偏负（往内采样），强度明显大于不镜像。
        expect(at(echoed, 4, 36)).toBeGreaterThan(at(plain, 4, 36) + 0.2);
        // 内部中心：两个版本一致（镜像只作用于环带）。
        expect(Math.abs(at(echoed, 100, 36) - at(plain, 100, 36))).toBeLessThan(0.02);
    });
    it('边缘朝外弯折，左右对称', () => {
        const left = sample(field, 4, 24);
        const right = sample(field, 115, 24);
        const top = sample(field, 60, 4);
        expect(left.dx).toBeLessThan(-0.08);
        expect(right.dx).toBeGreaterThan(0.08);
        expect(top.dy).toBeLessThan(-0.08);
        expect(Math.abs(left.dx + right.dx)).toBeLessThan(0.02);
    });

    it('尺寸与取值都是有限数（半径过大也不出 NaN）', () => {
        const clamped = buildDisplacementField({ width: 40, height: 40, radius: 999, bevel: 8 });
        expect(clamped.width).toBe(40);
        expect(clamped.dx.length).toBe(40 * 40);
        for (const value of clamped.dx) {
            expect(Number.isFinite(value)).toBe(true);
        }
    });
});

describe('encodeDisplacementField', () => {
    const fakeCanvas = (): { canvas: CanvasLike; data: () => ArrayLike<number> } => {
        let pixels: ArrayLike<number> = [];
        const canvas: CanvasLike = {
            width: 0,
            height: 0,
            getContext: () => ({
                createImageData: (width, height) => ({
                    data: new Uint8ClampedArray(width * height * 4),
                    width,
                    height,
                }),
                putImageData: (image) => {
                    pixels = image.data;
                },
            }),
            toDataURL: () => 'data:image/png;base64,FAKE',
        };
        return { canvas, data: () => pixels };
    };

    it('128 是零位移，内部接近 128、边缘明显偏离，尺寸按 scale 缩小', () => {
        const field = buildDisplacementField({ width: 120, height: 48, radius: 16, bevel: 8 });
        const { canvas, data } = fakeCanvas();
        const encoded = encodeDisplacementField(field, {
            scale: 0.5,
            createCanvas: (width, height) => Object.assign(canvas, { width, height }),
        });

        expect(encoded.width).toBe(60);
        expect(encoded.height).toBe(24);
        expect(encoded.dataUrl.startsWith('data:image/png')).toBe(true);

        const pixels = data();
        // 正中对称点：R = G = B = 128，A 不透明
        const centerIndex = (12 * 60 + 30) * 4;
        expect(Math.abs(Number(pixels[centerIndex]) - 128)).toBeLessThanOrEqual(3);
        expect(Math.abs(Number(pixels[centerIndex + 1]) - 128)).toBeLessThanOrEqual(3);
        expect(Math.abs(Number(pixels[centerIndex + 2]) - 128)).toBeLessThanOrEqual(3);
        expect(pixels[centerIndex + 3]).toBe(255);

        // 内部偏轴的像素不再回到 128，但也不会像边缘那样跑满
        const innerIndex = (12 * 60 + 45) * 4;
        expect(Math.abs(Number(pixels[innerIndex]) - 128)).toBeGreaterThan(0);
        expect(Math.abs(Number(pixels[innerIndex]) - 128)).toBeLessThan(126);

        // 左边缘：R 小于 128（朝 -x 位移）
        const leftIndex = (12 * 60 + 0) * 4;
        expect(Number(pixels[leftIndex])).toBeLessThan(128);
    });

    it('一步到位封装与分两步等价', () => {
        const options = { width: 64, height: 32, radius: 12, bevel: 6, scale: 1 };
        const { canvas } = fakeCanvas();
        const createCanvas = (width: number, height: number) => Object.assign(canvas, { width, height });
        const direct = buildDisplacementDataUrl({ ...options, createCanvas });
        const stepwise = encodeDisplacementField(buildDisplacementField(options), { scale: 1, createCanvas });
        expect(direct.width).toBe(stepwise.width);
        expect(direct.height).toBe(stepwise.height);
        expect(direct.dataUrl).toBe(stepwise.dataUrl);
    });
});
