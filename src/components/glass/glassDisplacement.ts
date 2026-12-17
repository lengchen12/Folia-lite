// src/components/floating-player/capsule/glassDisplacement.ts
// 悬浮胶囊的「折射」位移图：把一圈圆角矩形边框算成 feDisplacementMap 能吃的 RGB 图。
//
// 约定（与 SVG 滤镜一一对应）：
//   R = 128 + dx * 127，G = 128 + dy * 127，B 恒 128，A 恒 255。
//   dx / dy 是「归一化位移」，范围 [-1, 1]，滤镜那边的 scale 再乘成像素。
//   feDisplacementMap 的偏移量是 (channel / 255 - 0.5) * scale，所以 128 就是 0，
//   归一化的 1 对应 scale / 2 像素 —— 因此调用方传 scale = strength * 2 时，
//   边框最外缘的位移正好是 strength 像素。
//
// 这张图只在边框环里非零：环内沿法线从外缘 0 平滑涨到 bevel 内缘最大，中心一律 0。
// 中心恒 0 有两个好处：中间的文字与封面不会被扭（红线），边缘又读得出「厚玻璃」。

export interface DisplacementFieldOptions {
    /** 边框环的像素尺寸（= 元素的 border box）。 */
    width: number;
    height: number;
    /** 圆角半径，px。 */
    radius: number;
    /** 环宽，px。6–10 是这套皮肤的常用值，太宽会把文字扭成波浪。 */
    bevel: number;
    /**
     * 表面起伏：0 = 理想平板（内部只有穹顶带来的极缓推移），1 = 明显不平但过渡光滑。
     * 这是「一块真玻璃」和「一块打磨过的平板」的差别，全部用低频正弦叠出来，
     * 不引入噪点 —— 噪点的梯度不连续，会在画面里留下细碎的割裂感。
     */
    warp?: number;
    /**
     * 边缘镜像：玻璃有厚度时，边框内侧会映出紧邻边框之外的那层内容。
     * 这里用「把环带内的采样点往外推」来近似 —— 环带于是吸入边框外侧的颜色，
     * 叠上模糊就成了一圈围着内容的淡影。0 关，1 最强。
     */
    echo?: number;
}

export interface DisplacementField {
    width: number;
    height: number;
    /** 长度 = width * height，行主序。 */
    dx: Float32Array;
    dy: Float32Array;
}

export interface EncodeOptions {
    /** 0.5 表示半分辨率生成（省时，也顺带把阶梯柔化）。默认 1。 */
    scale?: number;
    /** 测试注入口：不给就用 OffscreenCanvas，再退到 document.createElement('canvas')。 */
    createCanvas?: (width: number, height: number) => CanvasLike;
}

export interface EncodedDisplacement {
    /** `data:image/png;base64,…`，直接给 feImage 的 href。 */
    dataUrl: string;
    width: number;
    height: number;
}

/** 只要求编码器用到的那几个成员，便于在 node 里注入假 canvas。 */
export interface CanvasLike {
    width: number;
    height: number;
    getContext: (id: '2d') => CanvasContextLike | null;
    toDataURL?: (type?: string) => string;
}

interface CanvasContextLike {
    createImageData: (width: number, height: number) => { data: Uint8ClampedArray; width: number; height: number };
    putImageData: (image: { data: Uint8ClampedArray; width: number; height: number }, x: number, y: number) => void;
}

const clamp = (value: number, min: number, max: number): number => (value < min ? min : value > max ? max : value);

const smoothstep = (edge0: number, edge1: number, value: number): number => {
    if (edge0 === edge1) {
        return value < edge0 ? 0 : 1;
    }
    const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
};

/**
 * 圆角矩形的有符号距离：内部为负、边界为 0、外部为正。
 * 这里只用来判「离边多远」，不需要抗锯齿级精度。
 */
export const roundedRectDistance = (
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number,
): number => {
    const halfWidth = width / 2;
    const halfHeight = height / 2;
    const halfInnerWidth = Math.max(0, halfWidth - radius);
    const halfInnerHeight = Math.max(0, halfHeight - radius);
    const qx = Math.abs(x - halfWidth) - halfInnerWidth;
    const qy = Math.abs(y - halfHeight) - halfInnerHeight;
    const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
    const inside = Math.min(Math.max(qx, qy), 0);
    return outside + inside - radius;
};

const computeNormal = (
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number,
): { nx: number; ny: number } => {
    // 有符号距离的梯度就是法线；用中心差分，四个角也能拿到正确方向。
    const step = 0.75;
    const gx =
        roundedRectDistance(x + step, y, width, height, radius) -
        roundedRectDistance(x - step, y, width, height, radius);
    const gy =
        roundedRectDistance(x, y + step, width, height, radius) -
        roundedRectDistance(x, y - step, width, height, radius);
    const length = Math.hypot(gx, gy);
    if (length < 1e-6) {
        return { nx: 0, ny: 0 };
    }
    return { nx: gx / length, ny: gy / length };
};

/**
 * 高度场 H(x, y) = 倒角剖面 + 内部穹顶。
 * 边缘：按到边距离 d 做 smoothstep，d ∈ [0, bevel] 内从 1 落到 0 —— 梯度大，画面被明显弯折。
 * 内部：一层很缓的穹顶，梯度小但**不为零** —— 中间也在折射，视觉上轻微放大/推移，
 *       这正是「一块玻璃板」和「一圈玻璃边 + 中间磨砂」的区别。
 * 位移 = ∇H，最后按全场最大梯度归一化，编码进 R/G 通道。
 */
const RIM_HEIGHT = 1;
const DOME_HEIGHT_FRACTION = 0.04;

/**
 * 低频起伏。
 *
 * 一开始用的是三条正弦叠加 —— 截图一眼就能看出「规律」，像水波纹而不是玻璃。
 * 现在换成梯度噪声（Perlin 的一支）：格点上的梯度由整数哈希决定，格内用五次
 * 平滑插值，因此处处可导、不会出现噪点的碎边，同时没有任何可见的周期。
 * 三层八度（~48px / ~22px / ~11px 的特征尺度）叠出「不平但不脏」的表面。
 */
const hashGradient = (ix: number, iy: number, seed: number): { gx: number; gy: number } => {
    let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    // 角度均匀分布，比查表省事，也不会因为表太小而露出重复。
    const angle = ((h >>> 0) / 4294967296) * Math.PI * 2;
    return { gx: Math.cos(angle), gy: Math.sin(angle) };
};

const dotGradient = (ix: number, iy: number, seed: number, fx: number, fy: number): number => {
    const { gx, gy } = hashGradient(ix, iy, seed);
    return gx * fx + gy * fy;
};

const gradientNoise = (x: number, y: number, seed: number): number => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const n00 = dotGradient(x0, y0, seed, fx, fy);
    const n10 = dotGradient(x0 + 1, y0, seed, fx - 1, fy);
    const n01 = dotGradient(x0, y0 + 1, seed, fx, fy - 1);
    const n11 = dotGradient(x0 + 1, y0 + 1, seed, fx - 1, fy - 1);
    const nx0 = n00 + u * (n10 - n00);
    const nx1 = n01 + u * (n11 - n01);
    return nx0 + v * (nx1 - nx0);
};

/** 三层八度，特征尺度按像素给：48 / 22 / 11。 */
const undulation = (px: number, py: number): number => {
    return (
        gradientNoise(px / 48, py / 48, 1013) +
        0.55 * gradientNoise(px / 22, py / 22, 2027) +
        0.3 * gradientNoise(px / 11, py / 11, 3041)
    );
};

export const buildDisplacementField = ({
    width,
    height,
    radius,
    bevel,
    warp = 0,
    echo = 0,
}: DisplacementFieldOptions): DisplacementField => {
    const safeWidth = Math.max(0, Math.round(width));
    const safeHeight = Math.max(0, Math.round(height));
    const safeRadius = Math.max(0, Math.min(radius, Math.min(safeWidth, safeHeight) / 2));
    const safeBevel = Math.max(0.5, bevel);
    const total = safeWidth * safeHeight;
    const heightField = new Float32Array(total);

    if (total === 0) {
        return { width: safeWidth, height: safeHeight, dx: new Float32Array(0), dy: new Float32Array(0) };
    }

    const domeHeight = Math.max(0.5, Math.min(safeWidth, safeHeight) * DOME_HEIGHT_FRACTION);
    const halfWidth = Math.max(1, safeWidth / 2);
    const halfHeight = Math.max(1, safeHeight / 2);
    const warpAmount = clamp(warp, 0, 1);
    const echoAmount = clamp(echo, 0, 1);
    const echoBand = Math.max(8, safeBevel * 2.4);
    const warpField = warpAmount > 0 ? new Float32Array(total) : null;

    for (let y = 0; y < safeHeight; y += 1) {
        for (let x = 0; x < safeWidth; x += 1) {
            const px = x + 0.5;
            const py = y + 0.5;
            const inside = -roundedRectDistance(px, py, safeWidth, safeHeight, safeRadius);
            if (inside <= 0) {
                continue;
            }
            const rim = RIM_HEIGHT * (1 - smoothstep(0, 1, inside / safeBevel));
            const u = (px - halfWidth) / halfWidth;
            const v = (py - halfHeight) / halfHeight;
            const dome = domeHeight * Math.max(0, 1 - (u * u + v * v));
            heightField[y * safeWidth + x] = rim + dome;
            if (warpField) {
                // 起伏只在倒角以内生效：边缘的剖面已经够陡，再叠低频只会互相打架。
                const interiorMask = smoothstep(0, 1, inside / safeBevel);
                warpField[y * safeWidth + x] = interiorMask * undulation(px, py);
            }
        }
    }

    const dx = new Float32Array(total);
    const dy = new Float32Array(total);
    const warpDx = warpField ? new Float32Array(total) : null;
    const warpDy = warpField ? new Float32Array(total) : null;
    let maxGradient = 0;
    let maxWarpGradient = 0;

    for (let y = 0; y < safeHeight; y += 1) {
        for (let x = 0; x < safeWidth; x += 1) {
            const index = y * safeWidth + x;
            if (heightField[index] === 0) {
                continue;
            }
            const left = heightField[y * safeWidth + Math.max(0, x - 1)];
            const right = heightField[y * safeWidth + Math.min(safeWidth - 1, x + 1)];
            const up = heightField[Math.max(0, y - 1) * safeWidth + x];
            const down = heightField[Math.min(safeHeight - 1, y + 1) * safeWidth + x];
            const gx = (right - left) / 2;
            const gy = (down - up) / 2;
            dx[index] = gx;
            dy[index] = gy;
            maxGradient = Math.max(maxGradient, Math.abs(gx), Math.abs(gy));
            if (warpField && warpDx && warpDy) {
                const leftWarp = warpField[y * safeWidth + Math.max(0, x - 1)];
                const rightWarp = warpField[y * safeWidth + Math.min(safeWidth - 1, x + 1)];
                const upWarp = warpField[Math.max(0, y - 1) * safeWidth + x];
                const downWarp = warpField[Math.min(safeHeight - 1, y + 1) * safeWidth + x];
                const wx = (rightWarp - leftWarp) / 2;
                const wy = (downWarp - upWarp) / 2;
                warpDx[index] = wx;
                warpDy[index] = wy;
                maxWarpGradient = Math.max(maxWarpGradient, Math.abs(wx), Math.abs(wy));
            }
        }
    }

    if (maxGradient > 0) {
        const normaliser = 1 / maxGradient;
        for (let index = 0; index < total; index += 1) {
            dx[index] *= normaliser;
            dy[index] *= normaliser;
        }
    }

    // 边缘镜像：环带内把采样点往边框外推，吸入边框外侧的颜色。
    if (echoAmount > 0) {
        const shrink = 1 - 0.5 * echoAmount;
        for (let y = 0; y < safeHeight; y += 1) {
            for (let x = 0; x < safeWidth; x += 1) {
                const index = y * safeWidth + x;
                if (heightField[index] === 0) {
                    continue;
                }
                const px = x + 0.5;
                const py = y + 0.5;
                const inside = -roundedRectDistance(px, py, safeWidth, safeHeight, safeRadius);
                if (inside > echoBand) {
                    continue;
                }
                const band = 1 - smoothstep(0, echoBand, inside);
                if (band <= 0) {
                    continue;
                }
                const { nx, ny } = computeNormal(px, py, safeWidth, safeHeight, safeRadius);
                // 朝下的边映得多一点：真实玻璃下方的桌上物最容易被看见。
                const bias = 1 + 0.35 * Math.max(0, ny);
                const strength = echoAmount * band * bias;
                dx[index] = clamp(dx[index] * shrink - nx * strength, -1, 1);
                dy[index] = clamp(dy[index] * shrink - ny * strength, -1, 1);
            }
        }
    }

    // 两套场各自归一，再按 warp 权重相加：这样拉滑杆时内部的变化与边缘同量级，
    // 而不是被 edge 的大梯度压成 0。
    if (warpDx && warpDy && maxWarpGradient > 0) {
        const warpNormaliser = warpAmount / maxWarpGradient;
        for (let index = 0; index < total; index += 1) {
            dx[index] = clamp(dx[index] + warpDx[index] * warpNormaliser, -1, 1);
            dy[index] = clamp(dy[index] + warpDy[index] * warpNormaliser, -1, 1);
        }
    }

    return { width: safeWidth, height: safeHeight, dx, dy };
};

const defaultCreateCanvas = (width: number, height: number): CanvasLike => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas as unknown as CanvasLike;
};
/**
 * 把位移场编码成 PNG data URL。`scale < 1` 时按块平均降采样。
 * 编码与 canvas 解耦：`createCanvas` 可注入，node 里也能测。
 */
export const encodeDisplacementField = (
    field: DisplacementField,
    { scale = 1, createCanvas }: EncodeOptions = {},
): EncodedDisplacement => {
    const pixels = buildDisplacementImageData(field, scale);
    const make = createCanvas ?? defaultCreateCanvas;
    const canvas = make(pixels.width, pixels.height);
    const context = canvas.getContext('2d');
    if (!context) {
        throw new Error('glassDisplacement: 2d context unavailable');
    }

    const image = context.createImageData(pixels.width, pixels.height);
    image.data.set(pixels.data);

    context.putImageData(image, 0, 0);
    // toDataURL 必须绑着 canvas 调：抽出来单独调用会抛 "Illegal invocation"（Chromium 的原生方法校验）。
    const toDataUrl = canvas.toDataURL
        ? canvas.toDataURL.bind(canvas)
        : (type?: string) => `data:${type ?? 'image/png'};base64,`;
    return { dataUrl: toDataUrl('image/png'), width: pixels.width, height: pixels.height };
};

export interface DisplacementImageData {
    width: number;
    height: number;
    /** RGBA，长度 width * height * 4；可直接写进 ImageData。 */
    data: Uint8ClampedArray;
}

/**
 * 把位移场编码成 RGBA 像素（与 canvas 解耦，Worker 里可直接用它 + OffscreenCanvas）。
 * `scale < 1` 时按块平均降采样。
 */
export const buildDisplacementImageData = (
    field: DisplacementField,
    scale = 1,
): DisplacementImageData => {
    const ratio = clamp(scale, 0.1, 1);
    const outWidth = Math.max(1, Math.round(field.width * ratio));
    const outHeight = Math.max(1, Math.round(field.height * ratio));
    const data = new Uint8ClampedArray(outWidth * outHeight * 4);
    const blockX = field.width / outWidth;
    const blockY = field.height / outHeight;

    for (let y = 0; y < outHeight; y += 1) {
        const y0 = Math.floor(y * blockY);
        const y1 = Math.max(y0 + 1, Math.floor((y + 1) * blockY));
        for (let x = 0; x < outWidth; x += 1) {
            const x0 = Math.floor(x * blockX);
            const x1 = Math.max(x0 + 1, Math.floor((x + 1) * blockX));
            let sumX = 0;
            let sumY = 0;
            let count = 0;
            for (let sy = y0; sy < y1; sy += 1) {
                for (let sx = x0; sx < x1; sx += 1) {
                    const index = sy * field.width + sx;
                    sumX += field.dx[index] ?? 0;
                    sumY += field.dy[index] ?? 0;
                    count += 1;
                }
            }
            const dxValue = count > 0 ? sumX / count : 0;
            const dyValue = count > 0 ? sumY / count : 0;
            const offset = (y * outWidth + x) * 4;
            data[offset] = Math.round(clamp(128 + dxValue * 127, 0, 255));
            data[offset + 1] = Math.round(clamp(128 + dyValue * 127, 0, 255));
            data[offset + 2] = 128;
            data[offset + 3] = 255;
        }
    }

    return { width: outWidth, height: outHeight, data };
};

/** 位移场 → data URL 的一步到位封装，组件里用这个。 */
export const buildDisplacementDataUrl = (
    options: DisplacementFieldOptions & EncodeOptions,
): EncodedDisplacement => {
    const { scale, createCanvas, ...fieldOptions } = options;
    return encodeDisplacementField(buildDisplacementField(fieldOptions), { scale, createCanvas });
};
