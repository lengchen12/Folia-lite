// src/components/floating-player/capsule/CapsuleRefraction.tsx
// 一层 0×0 的 SVG，里面只有一条给 backdrop-filter 用的滤镜：
//   feImage（位移图）→ feGaussianBlur（把图抹软）→ feDisplacementMap（沿梯度弯折）
// 组件本身不产出任何可见像素，可见的是「背景被这条滤镜处理过」。
//
// 为什么是 0×0 的 SVG：Chromium 只认 url(#id) 引用的滤镜，而滤镜必须挂在文档里。
// 不占布局、不参与命中，焦点也跳过。
//
// 尺寸：四态高度是已知常量，由 `height` 传进来，形态一跳就按新高度同步重建；
// 宽度靠 ResizeObserver（窗口缩放才会变），只有宽变时才去抖。这样切换形态时
// 不需要退回模糊，也就没有「磨砂闪一下」。
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { buildDisplacementDataUrl } from '../../glass/glassDisplacement';

export interface CapsuleRefractionProps {
    /** 必须是全局唯一的 id（useId 来的），滤镜靠它被 url(#id) 引用。 */
    filterId: string;
    /** 被折射的那块玻璃；宽度变了位移图要重建。 */
    targetRef: RefObject<HTMLElement | null>;
    /** 开关关掉 / 形态不合适时传 false，组件不渲染任何东西。 */
    enabled: boolean;
    /** 这一帧的目标高度，px。四态固定值，传了就不等 ResizeObserver。 */
    height?: number;
    /** 位移强度，px。等于最外缘的法向偏移量。 */
    strength: number;
    /** 边框环宽，px。6–10 之间。 */
    bevel: number;
    /** 只作用在位移图上的高斯标准差，用来柔化最近邻阶梯。 */
    blurStdDeviation?: number;
    /** 位移之后的柔化，px。真实玻璃「有点虚」的那一层，不能大。 */
    softenPx?: number;
    /** 位移图的生成分辨率系数，0.5 就能把硬边阶梯柔化掉。 */
    mapScale?: number;
    /** 表面起伏，0–1。0 是理想平板，1 是明显不平。 */
    warp?: number;
    /** 边缘镜像，0–1。边框内侧映出边框之外那层内容的强度。 */
    echo?: number;
}

interface DisplacementMap {
    dataUrl: string;
    width: number;
    height: number;
}

const RESIZE_DEBOUNCE_MS = 140;

export const CapsuleRefraction: React.FC<CapsuleRefractionProps> = ({
    filterId,
    targetRef,
    enabled,
    height,
    strength,
    bevel,
    blurStdDeviation = 3,
    softenPx = 1.8,
    mapScale = 0.5,
    warp = 0,
    echo = 0,
}) => {
    const [width, setWidth] = useState(0);
    const [map, setMap] = useState<DisplacementMap | null>(null);
    const timerRef = useRef<number | null>(null);
    /** 上一次写进 state 的宽度，用来避免每帧都写。 */
    const widthRef = useRef(0);

    const effectiveHeight = Math.round(height ?? 0);
    const effectiveWidth = Math.round(width);

    // 宽度：每次渲染都实测一遍，窗口缩放再靠 ResizeObserver 兜。
    // 两个坑都在这条线上：
    //   1. 用 offsetWidth 而不是 getBoundingClientRect().width —— 形态切换时外层的
    //      layout 动画是 transform 缩放，rect 会跟着动画走，RO 却根本不触发；
    //   2. 只用 RO（或者只依赖 [enabled, targetRef] 的 effect）会让宽度停在某一帧，
    //      滤镜区域比元素窄，右半边就完全没有折射（时间线形态「只有左半有玻璃」）。
    const measureWidth = useCallback(() => {
        const element = targetRef.current;
        if (!enabled || !element) {
            if (widthRef.current !== 0) {
                widthRef.current = 0;
                setWidth(0);
            }
            return;
        }
        const next = Math.round(element.offsetWidth);
        // 只在宽度真的变了时写 state：这个 effect 每次提交都会跑。
        if (widthRef.current === next) return;
        widthRef.current = next;
        setWidth(next);
    }, [enabled, targetRef]);

    useLayoutEffect(() => {
        measureWidth();
    });

    useEffect(() => {
        const element = targetRef.current;
        if (!enabled || !element || typeof ResizeObserver === 'undefined') {
            return undefined;
        }
        const measure = () => {
            const next = Math.round(element.offsetWidth);
            if (widthRef.current === next) return;
            widthRef.current = next;
            setWidth(next);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, [enabled, targetRef]);

    // 重建位移图：宽度变化去抖（缩放窗口会连续触发），高度是离散跳变，立刻重建。
    useLayoutEffect(() => {
        if (!enabled || effectiveWidth < 8 || effectiveHeight < 8) {
            return undefined;
        }

        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
        }

        const build = () => {
            try {
                setMap(buildDisplacementDataUrl({
                    width: effectiveWidth,
                    height: effectiveHeight,
                    radius: Math.min(effectiveHeight / 2, 28),
                    bevel,
                    warp,
                    echo,
                    scale: mapScale,
                }));
            } catch {
                // 生成失败（没有 2d context 等）就当没开：CSS 那边仍然走 blur。
                setMap(null);
            }
        };

        if (height === undefined) {
            // 没有目标高度可依，只能等宽度的观察结果稳定下来。
            timerRef.current = window.setTimeout(build, RESIZE_DEBOUNCE_MS);
        } else {
            build();
        }

        return () => {
            if (timerRef.current !== null) {
                window.clearTimeout(timerRef.current);
                timerRef.current = null;
            }
        };
    }, [bevel, echo, enabled, effectiveHeight, effectiveWidth, height, mapScale, warp]);

    if (!enabled || !map || effectiveWidth < 8 || effectiveHeight < 8) {
        return null;
    }

    return (
        <svg className="capsule__refraction" width="0" height="0" aria-hidden focusable="false">
            <filter
                id={filterId}
                x="0"
                y="0"
                width={effectiveWidth}
                height={effectiveHeight}
                filterUnits="userSpaceOnUse"
                primitiveUnits="userSpaceOnUse"
                colorInterpolationFilters="sRGB"
            >
                {/* 顺序很重要：先拿到位移图，再把「图」抹软，最后用软图去推原图。
                    如果反过来（先 blur SourceGraphic），被模糊的是背景本身 —— 玻璃上就多了一层磨砂膜。 */}
                <feImage
                    href={map.dataUrl}
                    x="0"
                    y="0"
                    width={effectiveWidth}
                    height={effectiveHeight}
                    preserveAspectRatio="none"
                    result="capsule-map"
                />
                <feGaussianBlur
                    in="capsule-map"
                    stdDeviation={blurStdDeviation}
                    edgeMode="duplicate"
                    result="capsule-softmap"
                />
                <feDisplacementMap
                    in="SourceGraphic"
                    in2="capsule-softmap"
                    scale={strength * 2}
                    xChannelSelector="R"
                    yChannelSelector="G"
                    result="capsule-bent"
                />
                {/* 真玻璃是「有点虚」的：弯折之后再补 ~1.8px 柔化。
                    大了就是毛玻璃（之前那一版），省了在低频背景上完全看不出玻璃。 */}
                <feGaussianBlur in="capsule-bent" stdDeviation={softenPx} edgeMode="duplicate" />
            </filter>
        </svg>
    );
};

export default CapsuleRefraction;
