// src/motion/tokens.ts
// 界面动画的词汇表：一处写下所有的一次性时长、缓动与弹簧，其余模块只引用它。
// 这里只收「界面自己编排的动画」—— 23 套可视化内部的节奏（当第三方目录）与音频参数不在内。
// 单位：时长一律毫秒；要交给 framer / WAAPI 的秒数用 seconds()。

/** 一次性的时长（毫秒）。名字说的是「什么东西在动」，不是「多长时间」。 */
export const MOTION_MS = {
    /** 按下的第一下反馈：压暗淡入。要足够快才算「按下去就有」，90ms 是两次 rAF 之后的可见点。 */
    press: 90,
    /** 压暗退出：与提交重叠，不能比内容的出现更晚结束。 */
    pressOut: 200,
    /** 手势被取消（pointercancel、滚轮、横着拖走）时的压暗退出。 */
    pressCancel: 110,
    /** 按下到抬起仍算一次点击的宽限：超过它就把这一次按下当拖动。 */
    clickGrace: 160,

    /** 磁贴翻出半圈（0 → 90°）。 */
    tileFlipOut: 150,
    /** 磁贴翻进半圈（−90° → 0）。 */
    tileFlipIn: 210,
    /** 缝里的内容翻转：转到 90° 换内容，再转回来。 */
    seamFlipOut: 160,
    seamFlipIn: 240,
    /** 降低动态效果时的交叉淡入（换内容走这一条，不翻牌）。 */
    reducedFade: 180,

    /** 两面墙交接的错开：屏幕上隔一格等这么久。 */
    handoffStagger: 18,
    /** 错开的上限：再远的位置也一起开翻。 */
    handoffMaxDelay: 420,
    /** 回到资料库墙后，缝张开、窗打开的那一段。 */
    handoffOpen: 400,
    /** 进 Lattice 时等两边准备好的上限。 */
    handoffCloseTimeout: 1200,
    /** 回资料库墙时等它挂上并画好的上限。 */
    handoffWaitTimeout: 1600,

    /** 墙离场：留给播放页或首页，与海报的离场波同行。 */
    wallFade: 620,
    /** 墙留给集合页：一瞬就走，页在它下面升起来。 */
    wallFadeForPage: 180,
    /** 一面墙从集合页上淡回来（Lattice.css 的 `lattice-return`）：wallCoversPage 的余量就是给它留的。 */
    wallReturnFade: 200,
    /** 一面淡入的墙盖住页面之前，先给页面首帧的时间。 */
    wallCoversPage: 500,
    /** 集合页的入场结束后才把可视化放回。 */
    afterPageEntrance: 900,

    /** 展开卡上控件行：卡起步之后多久开始、多久走完。 */
    reflowControlsDelay: 140,
    reflowControls: 240,

    /** 胶囊：展开 / 收起 / 长出快捷行的迟滞。进入快、退出慢，鼠标扫过不闪。 */
    capsuleExpandDelay: 20,
    capsuleCollapseDelay: 100,
    capsuleQuickDelay: 250,

    /** 拖动换层：没到门槛的回弹、到门槛之后的收尾。 */
    scrubSettle: 80,
    scrubFinish: 120,

    /**
     * 封面从模糊档换成清晰档（或从空白换成第一张）：两层叠一次，上层淡入。没有这一段时是一次
     * 背景图直换——阶梯越慢，那一下越像闪。CSS 里读 `--mt-dur-cover-cross-fade`。
     */
    coverCrossFade: 220,

    /** 设置窗：颜色变化 / 短距离移动 / 展开折叠 / 揭开或搬运。 */
    kitFast: 120,
    kitMove: 220,
    kitUnfold: 300,
    kitShow: 480,
} as const;

/** 毫秒换成 framer / WAAPI 要的秒。 */
export const seconds = (ms: number) => ms / 1000;

export type CubicBezier = readonly [number, number, number, number];

/** 缓动：只有这几条。新加一条之前先问自己能不能用现有的。 */
export const MOTION_EASE: Record<
    'out' | 'standard' | 'inOut' | 'flipOut' | 'flipIn' | 'tilt',
    CubicBezier
> = {
    /** 走得快、落得软：到达与移动都用它。 */
    out: [0.22, 1, 0.36, 1],
    /** 两头一样平：颜色。 */
    standard: [0.4, 0, 0.2, 1],
    /** 两头都慢：从一处出发落到另一处。 */
    inOut: [0.65, 0, 0.35, 1],
    /** 翻出半圈：起步慢、转到底快（和翻进来首尾相接成一个 S）。 */
    flipOut: [0.55, 0, 0.9, 0.45],
    /** 翻进半圈：从快接手、落定慢。 */
    flipIn: [0.2, 0.7, 0.25, 1],
    /** 书脊倾斜：两头都平。 */
    tilt: [0.45, 0, 0.2, 1],
};

export const cubicBezierCss = (ease: CubicBezier) => `cubic-bezier(${ease.join(', ')})`;

/** 同一条缓动的 CSS 写法，给过渡与 WAAPI 用。 */
export const MOTION_EASE_CSS: Record<keyof typeof MOTION_EASE, string> = Object.fromEntries(
    Object.entries(MOTION_EASE).map(([name, ease]) => [name, cubicBezierCss(ease)]),
) as Record<keyof typeof MOTION_EASE, string>;

/**
 * 弹簧。墙内让位与相机 pan 是同一条（阻尼比 34 / (2·√300) ≈ 0.98，几乎临界阻尼，不过冲）；
 * 胶囊比它软一档，因为它变形的是可见的圆角矩形。
 */
export const MOTION_SPRING = {
    reflow: { stiffness: 300, damping: 34 },
    capsule: { stiffness: 280, damping: 24, mass: 1 },
} as const;

const kebab = (name: string) => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);

/**
 * 词汇表在 CSS 一侧的镜像：`--mt-dur-*` 是毫秒，`--mt-ease-*` 是 cubic-bezier。
 * 只给「JS 与 CSS 必须同一个数」的地方用（例如墙的返回淡入，wallLayer 的注释里也写着这个时长）；
 * CSS 自己的微过渡不必都搬过来，搬过来反而要在两处对表。
 */
export const MOTION_CSS_VARIABLES: Record<string, string> = Object.fromEntries([
    ...Object.entries(MOTION_MS).map(([name, value]): [string, string] => [`--mt-dur-${kebab(name)}`, `${value}ms`]),
    ...Object.entries(MOTION_EASE).map(([name, ease]): [string, string] => [`--mt-ease-${kebab(name)}`, cubicBezierCss(ease)]),
]);

/** 把镜像写到根元素上一次；在应用入口调用。CSS 里用 `var(--mt-dur-…, 200ms)` 自带兜底，早晚都不闪。 */
export const applyMotionCssVariables = (root: HTMLElement) => {
    for (const [name, value] of Object.entries(MOTION_CSS_VARIABLES)) root.style.setProperty(name, value);
};
