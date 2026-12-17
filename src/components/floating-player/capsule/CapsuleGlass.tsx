// src/components/floating-player/capsule/CapsuleGlass.tsx
// 胶囊的「皮」：只负责材质、尺寸档位、亮暗，不含任何业务。
// 用法：把三态的内容塞进来，state 变了就换 data 属性，CSS 负责高度/圆角/底色。
//
// 液态玻璃（2026-11-22）：四态是同一块玻璃，只是尺寸不同——用一层 0×0 的 SVG 滤镜把
// 背后的画面沿边缘法线弯折，倒角按高度缩放（bevel = clamp(round(h*0.18), 6, 8)，
// strength = 12 * bevel / 8），所以 32px 的 rest 与 210px 的 timeline 读起来是同一种材质。
// 折射只采样 backdrop（胶囊背后那一层），feDisplacementMap 碰不到歌名、进度条、按钮。
// 形变（state 切换）期间一律退回原来的 blur：位移图是像素级的，尺寸一变就会糊。
import { useId, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import { IMMERSIVE_GLASS_BEVEL, useImmersiveGlassStore } from '../../../stores/useImmersiveGlassStore';
import CapsuleRefraction from './CapsuleRefraction';
import { useGlassPointerLight } from '../../glass/useGlassPointerLight';
import {
    CAPSULE_EXPANDED_HEIGHT_PX,
    CAPSULE_QUICK_HEIGHT_PX,
    CAPSULE_REST_HEIGHT_PX,
} from './capsuleMetrics';
import './capsule.css';

export type CapsuleState = 'rest' | 'expanded' | 'quick';

/** 形变退回 blur 的时长，与 CSS 里 420ms 的三相位对齐。 */
export const CAPSULE_MORPH_MS = 420;

/** 玻璃的饱和度：折射会把背景的色偏带回来，略微提一点让它自己有色。 */
export const CAPSULE_GLASS_SATURATE = 1.14;

/**
 * 四态是**同一块玻璃**，只是尺寸不同：倒角按高度缩放，材质不换。
 *
 *   bevel    = clamp(round(height * 0.18), 6, 8)  → rest 6 / expanded 8 / quick 8
 *   strength = 12 * bevel / 8                     → rest 9 / 其余 12
 *
 * 32px 的薄条如果也用 8px 倒角，上下各吃 8px、中间只剩 16px 平整区，看着像双层边框；
 * 按高度缩放之后，四态读起来才是「同一块玻璃在不同尺寸下」。
 *
 * 另外：折射采样的是 backdrop（胶囊背后那一层），feDisplacementMap 碰不到胶囊自己的内容，
 * 所以进度条、歌名、时间不会被扭。
 */
const CAPSULE_STATE_HEIGHTS: Record<CapsuleState, number> = {
    rest: CAPSULE_REST_HEIGHT_PX,
    expanded: CAPSULE_EXPANDED_HEIGHT_PX,
    quick: CAPSULE_QUICK_HEIGHT_PX,
};

const GLASS_BEVEL_MIN = 6;
const GLASS_BEVEL_MAX = 16;
const GLASS_STRENGTH_AT_MAX_BEVEL = 12;

export const CAPSULE_GLASS_PROFILES: Record<CapsuleState, { enabled: boolean; bevel: number; strength: number }> =
    Object.fromEntries(
        (Object.keys(CAPSULE_STATE_HEIGHTS) as CapsuleState[]).map((state) => {
            const height = CAPSULE_STATE_HEIGHTS[state];
            const bevel = Math.min(GLASS_BEVEL_MAX, Math.max(GLASS_BEVEL_MIN, Math.round(height * 0.3)));
            return [
                state,
                {
                    enabled: true,
                    bevel,
                    strength: (GLASS_STRENGTH_AT_MAX_BEVEL * bevel) / GLASS_BEVEL_MAX,
                },
            ];
        }),
    ) as Record<CapsuleState, { enabled: boolean; bevel: number; strength: number }>;

/**
 * 用户能调的三件事：厚度缩放侧边倒角，强度缩放位移量，底色控制「透」到什么程度。
 * 倒角与强度都跟着厚度走，所以手感是「一块更厚的玻璃」，而不是三个互不相干的滑杆。
 */
export const resolveCapsuleGlassProfile = (
    state: CapsuleState,
    settings: { strength: number; bevel: number },
): { enabled: boolean; bevel: number; strength: number } => {
    const base = CAPSULE_GLASS_PROFILES[state];
    // 滑杆默认 14 = 按高度算出来的原样；往左变薄、往右变厚。
    const bevel = Math.min(24, Math.max(6, Math.round((base.bevel * settings.bevel) / 14)));

    return {
        enabled: base.enabled,
        bevel,
        // 越厚弯得越多：厚度和强度是同一块玻璃的两面。
        strength: Math.max(0, (18 * bevel * settings.strength) / (GLASS_BEVEL_MAX * 50)),
    };
};

export interface CapsuleGlassProps {
    /** 四态之一。rest 是那条 32px 的药丸，expanded 有封面和标题，quick 在上面多一行图标，timeline 把第三行换成歌词带。 */
    state: CapsuleState;
    isDaylight: boolean;
    /** 强调色 = 当前封面主题色；不给就退回 --text-accent。 */
    accent?: string;
    children: ReactNode;
    className?: string;
    style?: CSSProperties;
}

const join = (...parts: Array<string | false | undefined>) => parts.filter(Boolean).join(' ');

/** Chromium 认不认 backdrop-filter: url(#f)。认才开折射，不认整条路都不走。 */
const supportsRefraction = (): boolean => {
    if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') {
        return false;
    }
    try {
        return CSS.supports('backdrop-filter', 'url(#capsule-glass-probe)');
    } catch {
        return false;
    }
};

type GlassPhase = 'on' | 'off';

export const CapsuleGlass: React.FC<CapsuleGlassProps> = ({
    state,
    isDaylight,
    accent,
    children,
    className,
    style,
}) => {
    const glassRef = useRef<HTMLDivElement | null>(null);
    const rawId = useId();
    const filterId = `capsule-glass-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

    const enabled = useImmersiveGlassStore(store => store.enabled);
    const strengthSetting = useImmersiveGlassStore(store => store.strength);
    const bevelSetting = useImmersiveGlassStore(store => store.bevel);
    const tintSetting = useImmersiveGlassStore(store => store.tint);
    const blurSetting = useImmersiveGlassStore(store => store.blur);
    const warpSetting = useImmersiveGlassStore(store => store.warp);
    const supported = useMemo(supportsRefraction, []);
    const profile = useMemo(
        () => resolveCapsuleGlassProfile(state, { strength: strengthSetting, bevel: bevelSetting }),
        [bevelSetting, state, strengthSetting],
    );
    const refracting = enabled && supported && profile.enabled;

    // 没有「形变期退回模糊」这一步：四态高度是已知常量，位移图跟着 `height` 同步重建，
    // 切换形态时玻璃始终在，不会闪出一层磨砂。
    const glassOn = refracting;
    useGlassPointerLight(glassRef, glassOn);
    const dataGlass: GlassPhase = refracting ? 'on' : 'off';
    const glassFilter = `url(#${filterId}) saturate(${CAPSULE_GLASS_SATURATE})`;
    // 厚度是物理量：它得同时改变「边缘有多亮」「内侧的光晕有多宽」「投在地上的影子有多远」。
    // 只改折射图的倒角（几个像素）在人眼看来等于没变 —— 上一版就是这个毛病。
    const thickness = Math.min(1, Math.max(0, (bevelSetting - IMMERSIVE_GLASS_BEVEL.min) /
        (IMMERSIVE_GLASS_BEVEL.max - IMMERSIVE_GLASS_BEVEL.min)));
    const edge = {
        rim: `rgba(255, 255, 255, ${(0.05 + thickness * 0.30).toFixed(3)})`,
        rimTop: `rgba(255, 255, 255, ${(0.12 + thickness * 0.30).toFixed(3)})`,
        rimBottom: `rgba(0, 0, 0, ${(0.18 + thickness * 0.26).toFixed(3)})`,
        rimLight: `rgba(255, 255, 255, ${(0.28 + thickness * 0.32).toFixed(3)})`,
        glow: `${Math.round(10 + thickness * 58)}px`,
        glowColor: `rgba(255, 255, 255, ${(0.03 + thickness * 0.11).toFixed(3)})`,
        glowColorLight: `rgba(255, 255, 255, ${(0.08 + thickness * 0.20).toFixed(3)})`,
        shadow: `0 ${Math.round(3 + thickness * 15)}px ${Math.round(8 + thickness * 42)}px rgba(0, 0, 0, ${(0.08 + thickness * 0.32).toFixed(3)})`,
    };
    const glassStyle: CSSProperties | undefined = glassOn
        ? {
            ['--capsule-glass-rim' as string]: edge.rim,
            ['--capsule-glass-rim-top' as string]: edge.rimTop,
            ['--capsule-glass-rim-bottom' as string]: edge.rimBottom,
            ['--capsule-glass-rim-light' as string]: edge.rimLight,
            ['--capsule-glass-glow' as string]: edge.glow,
            ['--capsule-glass-glow-color' as string]: edge.glowColor,
            ['--capsule-glass-glow-color-light' as string]: edge.glowColorLight,
            ['--capsule-glass-shadow' as string]: edge.shadow,
            // 只写变量：-webkit-backdrop-filter 是同一个属性的别名，行内标准属性压不住
            // 样式表里的 blur(24px)，结果就是「玻璃上又糊了一层膜」。
            ['--capsule-glass-filter' as string]: glassFilter,
            // 底色是「染色」，不是「磨砂」：只影响明暗，不参与模糊。
            ['--capsule-glass-tint' as string]: isDaylight
                ? `rgba(255, 255, 255, ${(0.35 + (tintSetting / 100) * 0.5).toFixed(3)})`
                : `rgba(10, 10, 14, ${(tintSetting / 100).toFixed(3)})`,
        }
        : undefined;

    const mergedStyle: CSSProperties = {
        ...style,
        ...(accent ? { ['--capsule-accent' as string]: accent } : null),
        ...glassStyle,
    };

    return (
        <div
            ref={glassRef}
            className={join('capsule', className)}
            data-capsule-state={state}
            data-daylight={isDaylight ? 'true' : 'false'}
            data-glass={dataGlass}
            style={mergedStyle}
        >
            <CapsuleRefraction
                filterId={filterId}
                targetRef={glassRef}
                enabled={glassOn}
                height={CAPSULE_STATE_HEIGHTS[state]}
                softenPx={blurSetting}
                warp={warpSetting / 100}
                strength={profile.strength}
                bevel={profile.bevel}
            />
            {children}
        </div>
    );
};

export default CapsuleGlass;
