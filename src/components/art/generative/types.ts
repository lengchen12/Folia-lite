/**
 * 程序化封面（Generative Art）的契约。
 *
 * 一条规则：给定同一个 seed 与同一个 ratio，永远画出同一张图。
 * 这里不允许出现 Math.random、Date.now、网络请求或 canvas——只有 seed 派生的数与 SVG 节点。
 */

/** 卡片与列表会用到的画幅。短边一律是 100 个单位，长边按比例放大。 */
export type GenerativeArtRatio = '1:1' | '1:2' | '2:1' | '1:3' | '3:1';

/**
 * 底色倾向。'ink' 给暗界面（深底浅线），'paper' 给亮界面（纸底深墨）。
 * 两个都画同一套构图，只是明暗对调——所以一个配方要能两边都看。
 */
export type GenerativeArtTone = 'ink' | 'paper';

/** seed 是一个稳定字符串：`song:<id>` / `album:<entityId>` / `artist:<entityId>` / `playlist:<id>`。 */
export type GenerativeArtSeed = string;

export type GenerativeArtPalette = {
    /** 底 */
    readonly paper: string;
    /** 主线（文字/描边级对比） */
    readonly ink: string;
    /** 点缀，允许饱和 */
    readonly accent: string;
};

/**
 * 两色线性渐变。用 objectBoundingBox 坐标，所以同一份定义套在任何 path 上都对。
 * angle: 0 = 左→右，90 = 上→下，180 = 右→左，270 = 下→上。
 */
export type GenerativeArtGradient = {
    readonly from: string;
    readonly to: string;
    readonly angle?: number;
};

export type GenerativeArtContext = {
    readonly seed: GenerativeArtSeed;
    readonly ratio: GenerativeArtRatio;
    readonly tone: GenerativeArtTone;
    /** svg 的 viewBox 尺寸，短边恒为 100 */
    readonly width: number;
    readonly height: number;
    /** 已按 seed 播种的伪随机数，[0,1) */
    readonly rand: () => number;
    readonly palette: GenerativeArtPalette;
    /**
     * 不透明度系数：亮界面（paper）上同样的淡色几乎看不见，配方乘一下这个数再给 opacity。
     * 暗界面是 1，亮界面是 1.7。
     */
    readonly alphaScale: number;
};

/**
 * 节点的动效。动画参数写在 CSS 变量里、由 generativeArt.css 的关键帧消费，
 * 所以「画什么」仍然是一次性的纯函数——时间不参与构图，只在渲染层做循环。
 */
export type GenerativeArtMotion = {
    /**
     * 水平漂移的周期（秒）。比旋转温和，适合波浪、流线这类「一直在流」的构图——
     * 它们绕中心转会露馅，只是横向晃一点点才像水。
     */
    readonly drift?: number;
    /** 绕节点自身中心转一圈的秒数（唱片、轨道弧用） */
    readonly spin?: number;
    /** 负延迟＝从半路开始，几张图摆在一起时才不会同相位 */
    readonly delay?: number;
    /** 呼吸：透明度与轻微缩放的周期秒数（柔光、粒子用） */
    readonly pulse?: number;
};

export type GenerativeArtNode =
    | {
        readonly kind: 'rect';
        readonly x: number;
        readonly y: number;
        readonly width: number;
        readonly height: number;
        readonly fill: string;
        readonly opacity?: number;
        readonly radius?: number;
        readonly motion?: GenerativeArtMotion;
    }
    | {
        readonly kind: 'circle';
        readonly cx: number;
        readonly cy: number;
        readonly r: number;
        readonly fill: string;
        readonly opacity?: number;
        readonly motion?: GenerativeArtMotion;
    }
    | {
        readonly kind: 'path';
        readonly d: string;
        readonly fill?: string;
        /**
           * 两色渐变填充：给了就压过 fill。角度以「0=从左到右、90=从上到下」计。
           * 只有 path 支持——波浪层是唯一真正需要渐变的形状，别的用纯色就够。
           */
        readonly gradient?: GenerativeArtGradient;
        readonly stroke?: string;
        readonly strokeWidth?: number;
        readonly opacity?: number;
        readonly motion?: GenerativeArtMotion;
    };

export type GenerativeArtRecipe = {
    /**
     * 'animated' 表示这个配方的节点带 motion。空墙、封面这类「需要一块活的画面」的地方
     * 按这个标记挑配方，别硬写 id——配方改名是常事。
     */
    readonly motion?: 'static' | 'animated';
    readonly id: string;
    /** 不给＝所有画幅都支持；给了就只在列出的画幅里被选中 */
    readonly ratios?: readonly GenerativeArtRatio[];
    /** 单张图的节点上限，超过会被渲染层丢掉后半截；默认 160 */
    readonly maxNodes?: number;
    build: (ctx: GenerativeArtContext) => readonly GenerativeArtNode[];
};

export type GenerativeArtPlan = {
    readonly recipeId: string;
    readonly ratio: GenerativeArtRatio;
    readonly tone: GenerativeArtTone;
    readonly width: number;
    readonly height: number;
    readonly palette: GenerativeArtPalette;
    readonly nodes: readonly GenerativeArtNode[];
};
