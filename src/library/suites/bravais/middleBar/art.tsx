import { createElement, useId } from 'react';
import type { CSSProperties } from 'react';
import { __iconData as heartIcon } from 'lucide-react/dist/esm/icons/heart.mjs';
import { __iconData as questionIcon } from 'lucide-react/dist/esm/icons/circle-question-mark.mjs';
import { __iconData as shuffleIcon } from 'lucide-react/dist/esm/icons/shuffle.mjs';

// src/library/suites/bravais/middleBar/art.tsx
//
// 几何装饰的内联版本（对应设计目录里的 sparkle / divider / dial-ring / dial-arc）。
// 为什么内联而不是引 .svg 文件：
// - 这四份都不带照片，只有 path，内联省掉一次静态资源加载；
// - 颜色必须能被 CSS 变量接管（`currentColor`），否则换主题/换封面强调色时会「一半跟、
//   一半是死的」——dial-arc 原来把青→紫写死在 linearGradient 里，正是这个问题。
//
// 坐标全部沿用 340 的 viewBox：R=150 轨道、r=107 节点落点、r=112 点线内环、圆心按钮 r=42。

type GlyphProps = { size?: number };

export function SparkleGlyph({ size = 24 }: GlyphProps) {
    return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
            <path
                d="M12 2.6c.35 4.2 1.9 6.9 4.9 8.4-3 1.5-4.55 4.2-4.9 8.4-.35-4.2-1.9-6.9-4.9-8.4 3-1.5 4.55-4.2 4.9-8.4Z"
                fill="currentColor"
            />
            <path d="M19.4 3.2c.12 1.5.66 2.44 1.7 2.95-1.04.5-1.58 1.45-1.7 2.95-.12-1.5-.66-2.44-1.7-2.95 1.04-.5 1.58-1.45 1.7-2.95Z" fill="currentColor" opacity="0.7" />
        </svg>
    );
}

/** 极细分隔线：viewBox 高度就是 1，横向拉伸用，不要塞进更高的 viewBox 再压扁。 */
export function DividerGlyph({ width = 240 }: { width?: number }) {
    return (
        <svg viewBox="0 0 240 1" width={width} height={1} preserveAspectRatio="none" aria-hidden="true">
            <rect x="0" y="0" width="240" height="1" fill="currentColor" opacity="0.28" />
        </svg>
    );
}

/** 极坐标：0° 在正上方，顺时针。 */
const polar = (deg: number, r: number) => {
    const rad = (deg * Math.PI) / 180;
    return { x: 170 + r * Math.sin(rad), y: 170 - r * Math.cos(rad) };
};

/** 以中心 (170,170) 画一段半径 r 的圆弧。 */
const arcPath = (from: number, to: number, r: number) => {
    const a = polar(from, r);
    const b = polar(to, r);
    const large = Math.abs(to - from) > 180 ? 1 : 0;
    return `M${a.x.toFixed(2)} ${a.y.toFixed(2)}A${r} ${r} 0 ${large} 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
};

/** 轨道底：实环 + 点线内环 + 三向刻度 + 三颗节点落点。
 *  底部 90° 留给定时档位，所以刻度只在 0 / 90 / 270 三处。 */
export function DialRingGlyph() {
    const ticks = [0, 90, 270].map((deg) => {
        const a = polar(deg, 206);
        const b = polar(deg, 194);
        return `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    });
    const dots = [0, 90, 270].map((deg) => polar(deg, 175));

    return (
        <svg className="mb-dial__ring" viewBox="0 0 340 340" fill="none" aria-hidden="true">
            <circle cx="170" cy="170" r="206" stroke="currentColor" strokeOpacity="0.14" />
            <circle
                cx="170"
                cy="170"
                r="112"
                stroke="currentColor"
                strokeOpacity="0.14"
                strokeDasharray="1 6"
                strokeLinecap="round"
            />
            <path d={ticks.join('')} stroke="currentColor" strokeOpacity="0.3" strokeLinecap="round" />
            {dots.map((dot) => (
                <circle
                    key={`${dot.x.toFixed(1)}-${dot.y.toFixed(1)}`}
                    cx={dot.x}
                    cy={dot.y}
                    r="2.2"
                    fill="currentColor"
                    opacity="0.42"
                />
            ))}
        </svg>
    );
}

/** 圆环底部 90°（135°–225°）等分成五份，对应 3 / 15 / 30 / 60 / 120 分钟。
 *  激活那一档抬高不透明度并换成强调色，其余保持轨道亮度。 */
/** 环形扇区（内半径 → 外半径）：热区用它，才有真正的「面」可以点。 */
export const sectorPath = (from: number, to: number, rInner: number, rOuter: number): string => {
    const a = polar(from, rOuter);
    const b = polar(to, rOuter);
    const c = polar(to, rInner);
    const d = polar(from, rInner);
    const large = Math.abs(to - from) > 180 ? 1 : 0;
    return [
        `M ${a.x} ${a.y}`,
        `A ${rOuter} ${rOuter} 0 ${large} 1 ${b.x} ${b.y}`,
        `L ${c.x} ${c.y}`,
        `A ${rInner} ${rInner} 0 ${large} 0 ${d.x} ${d.y}`,
        'Z',
    ].join(' ');
};

export const TIMER_STEPS = [3, 15, 30, 60, 120] as const;

export function DialTimerGlyph({
    activeMinutes,
    onPick,
    labelOf,
}: {
    activeMinutes: number | null;
    onPick?: (minutes: number) => void;
    labelOf?: (minutes: number) => string;
}) {
    const span = 90 / TIMER_STEPS.length;
    return (
        <svg className="mb-dial__timer-ring" viewBox="0 0 340 340" fill="none">
            {TIMER_STEPS.map((minutes, index) => {
                // 左→右：最小的一档落在左端
                const from = 225 - span * (index + 1) + 3;
                const to = 225 - span * index - 3;
                const active = minutes === activeMinutes;
                const label = labelOf?.(minutes) ?? `${minutes}min`;
                return (
                    <g
                        key={minutes}
                        className="mb-dial__timer-step"
                        data-active={active ? 'true' : undefined}
                        role="button"
                        tabIndex={onPick ? 0 : -1}
                        aria-label={label}
                        aria-pressed={active}
                        onPointerDown={onPick ? () => onPick(minutes) : undefined}
                        onKeyDown={
                            onPick
                                ? event => {
                                    if (event.key !== 'Enter' && event.key !== ' ') return;
                                    event.preventDefault();
                                    onPick(minutes);
                                }
                                : undefined
                        }
                    >
                        <path
                            d={arcPath(from, to, 146)}
                            stroke="currentColor"
                            strokeWidth={active ? 7 : 4.5}
                            strokeLinecap="round"
                            opacity={active ? 0.95 : 0.3}
                            className={active ? 'is-on mb-dial__timer-arc' : 'mb-dial__timer-arc'}
                        />
                        {/* 热区就是这段弧本身：同一个 arcPath，不存在两套角度，也不会互相盖住。 */}
                        <path
                            d={sectorPath(from, to, 126, 162)}
                            fill="rgba(0,0,0,0)"
                            pointerEvents={onPick ? 'fill' : 'none'}
                            className="mb-dial__timer-hit"
                        />
                    </g>
                );
            })}
        </svg>
    );
}

/** 选中节点的 90° 弧，永远画在正上方；组件按模式 rotate(0/90/270)。 */
export function DialArcGlyph() {
    return (
        <svg className="mb-dial__arc" viewBox="0 0 340 340" fill="none" aria-hidden="true">
            <path
                d="M46.3 46.3A175 175 0 0 1 293.7 46.3"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                opacity="0.9"
            />
        </svg>
    );
}


/**
 * 三个模式字形：实心圆盘 + 挖掉 lucide 的字形。
 *
 * 为什么这么做：全站的图标是 lucide，只有圆盘这一处曾经是手绘的实心图形，于是宽窄两种信息条
 * 出现两套画法（圆盘实心、窄条线性）。现在挖孔的轮廓直接取 lucide 的 __iconData —— 和
 * <Heart /> / <Shuffle /> 是同一份路径数据，字形永远跟着图标库走；「实心」只是圆本身的填充，
 * 不再是另一套字形。要改形状就改图标库，不要在这里手画。
 *
 * 孔是真的透明（mask 里白色=保留、黑色=挖掉）：底下是封面就透封面、是面板就透面板。
 */
type IconNode = readonly [string, Readonly<Record<string, string | number>>];

type CarveSpec = {
    /** 取 lucide 的哪几个节点 */
    nodes: readonly IconNode[];
    /** 相对 24 栅格缩放：留出实心外圈，别让孔贴到圆的边缘 */
    scale: number;
    /** 挖孔笔宽（24 栅格单位），乘 scale 才是最终粗细 */
    stroke: number;
};

/** CircleHelp 自带一个 r=10 的外圈，而圆盘本身就是那个圈，所以只取里面的「?」两段。 */
const QUESTION_HOLE_NODES: readonly IconNode[] = questionIcon.node.filter(([tag]) => tag !== 'circle');

const CARVE_SPECS: Record<'familiar' | 'stranger' | 'shuffle', CarveSpec> = {
    familiar: { nodes: heartIcon.node, scale: 0.62, stroke: 2.6 },
    stranger: { nodes: QUESTION_HOLE_NODES, scale: 1.12, stroke: 1.8 },
    shuffle: { nodes: shuffleIcon.node, scale: 0.62, stroke: 2.6 },
};

function CarvedGlyph({ size, spec }: { size: number; spec: CarveSpec }) {
    // 同一页可能同时存在两个盘（换版式的过渡帧），id 必须唯一。
    const maskId = `mb-carve-${useId().replace(/[:]/g, '')}`;
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
            <defs>
                <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
                    <rect width="24" height="24" fill="#fff" />
                    <g
                        transform={`translate(12 12) scale(${spec.scale}) translate(-12 -12)`}
                        fill="none"
                        stroke="#000"
                        strokeWidth={spec.stroke}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    >
                        {spec.nodes.map(([tag, attrs], index) => {
                            // lucide 的每个节点带一个 key，那是给 React 用的；这里用下标当 key，别把它塞进 DOM。
                            const { key: _lucideKey, ...props } = attrs;
                            return createElement(tag, { key: index, ...props });
                        })}
                    </g>
                </mask>
            </defs>
            <circle cx="12" cy="12" r="11" fill="currentColor" mask={`url(#${maskId})`} />
        </svg>
    );
}

export function HeartSolid({ size = 26 }: GlyphProps) {
    return <CarvedGlyph size={size} spec={CARVE_SPECS.familiar} />;
}

export function StrangerSolid({ size = 26 }: GlyphProps) {
    return <CarvedGlyph size={size} spec={CARVE_SPECS.stranger} />;
}

export function ShuffleSolid({ size = 26 }: GlyphProps) {
    return <CarvedGlyph size={size} spec={CARVE_SPECS.shuffle} />;
}

/** 圆盘装饰：8–14 段很淡的同心圆弧，径向分轨 + 角度分带，每条独立周期与初始角。挂载时算一次。 */
export type DialAuraArc = {
    d: string;
    opacity: number;
    width: number;
    spin: number;
    delay: number;
};

export const makeDialAura = (random: () => number): DialAuraArc[] => {
    // 半径按 340 的 viewBox 算：0.40–0.92 的视觉半径 → 68–140（环在 150、圆心在 42，正好夹在中间）
    const TRACKS = 4;
    // 只留 3–5 条：线条一多就变成"栅栏"，水波靠圆心的涟漪来给，不靠数量。
    const count = 3 + Math.floor(random() * 3);
    const sector = 360 / count;
    return Array.from({ length: count }, (_, i) => {
        const track = i % TRACKS;
        const baseR = 72 + (track / (TRACKS - 1)) * 64;
        const r = baseR + (random() - 0.5) * 8;
        // 每段占自己那一格的大部分，留一点缺口，看起来像被唱片带着转的划痕
        const startAt = i * sector + (random() - 0.5) * sector * 0.22;
        const span = sector * (0.55 + random() * 0.3);
        return {
            d: arcPath(startAt, startAt + span, r),
            opacity: 0.16 + random() * 0.18,
            width: 0.9 + random() * 1.3,
            spin: 18 + random() * 32,          // 18–50s
            delay: random() * 50,              // 初始相位错开
        };
    });
};

export function DialAuraGlyph({ arcs }: { arcs: DialAuraArc[] }) {
    return (
        <g className="mb-dial__aura" aria-hidden="true">
            {arcs.map((arc, i) => (
                <g
                    key={i}
                    className="mb-dial__aura-arc"
                    style={{ '--mb-spin': `${arc.spin}s`, '--mb-spin-delay': `-${arc.delay}s` } as CSSProperties}
                >
                    <path
                        d={arc.d}
                        stroke="currentColor"
                        strokeWidth={arc.width}
                        strokeLinecap="round"
                        fill="none"
                        opacity={arc.opacity}
                    />
                </g>
            ))}
        </g>
    );
}
