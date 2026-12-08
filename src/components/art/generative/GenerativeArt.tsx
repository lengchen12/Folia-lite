import React, { useId, useMemo } from 'react';

import './generativeArt.css';

import { buildGenerativeArt } from './registry';
import type { GenerativeArtMotion, GenerativeArtNode, GenerativeArtRatio, GenerativeArtSeed, GenerativeArtTone } from './types';

export type GenerativeArtProps = {
    /** 稳定 key：`song:<id>` / `album:<entityId>` / `artist:<entityId>` / `playlist:<id>` */
    seed: GenerativeArtSeed;
    /** '1:1' | '1:2' | '2:1' | '1:3' | '3:1' */
    ratio: GenerativeArtRatio;
    tone?: GenerativeArtTone;
    /** 指定配方，只在预览/调试时用 */
    recipeId?: string;
    /** 有真实取色（专辑封面）就传进来，压过 seed 派生的色板 */
    colors?: readonly string[];
    className?: string;
    style?: React.CSSProperties;
    /** 默认铺满并裁切；给了 'contain' 就能看到完整构图 */
    fit?: 'cover' | 'contain';
    /**
     * 动效开关。'auto' 由 CSS 的 prefers-reduced-motion 决定（用户关了动效就静止），
     * 'none' 强制静止——搬家、截图、离屏缩略图这类地方应该给 'none'。
     */
    motion?: 'auto' | 'none';
};

const motionVars = (motion: GenerativeArtMotion): React.CSSProperties => ({
    ...(motion.spin ? { '--ga-spin': `${motion.spin}s` } : {}),
    ...(motion.pulse ? { '--ga-pulse': `${motion.pulse}s` } : {}),
    ...(motion.drift ? { '--ga-drift': `${motion.drift}s` } : {}),
    ...(motion.delay ? { '--ga-delay': `${-motion.delay}s` } : {}),
} as React.CSSProperties);

/** 渐变角度 → objectBoundingBox 的两个端点。0 = 左→右，90 = 上→下。 */
const gradientVector = (angle = 0) => {
    const rad = (angle * Math.PI) / 180;
    const dx = Math.cos(rad) * 0.5;
    const dy = Math.sin(rad) * 0.5;
    return { x1: 0.5 - dx, y1: 0.5 - dy, x2: 0.5 + dx, y2: 0.5 + dy };
};

const renderNode = (node: GenerativeArtNode, index: number, animate: boolean, gradientPrefix: string): React.ReactElement => {
    const key = `${node.kind}-${index}`;
    const shape = (() => {
        switch (node.kind) {
            case 'rect':
                return (
                    <rect
                        x={node.x}
                        y={node.y}
                        width={node.width}
                        height={node.height}
                        rx={node.radius ?? 0}
                        fill={node.fill}
                        opacity={node.opacity ?? 1}
                    />
                );
            case 'circle':
                return <circle cx={node.cx} cy={node.cy} r={node.r} fill={node.fill} opacity={node.opacity ?? 1} />;
            case 'path':
                return (
                    <path
                        d={node.d}
                        fill={node.gradient ? `url(#${gradientPrefix}-${index})` : node.fill ?? 'none'}
                        stroke={node.stroke}
                        strokeWidth={node.strokeWidth}
                        strokeLinecap="round"
                        opacity={node.opacity ?? 1}
                    />
                );
        }
    })();
    const motion = node.motion;
    if (!animate || !motion || (!motion.spin && !motion.pulse && !motion.drift)) return <React.Fragment key={key}>{shape}</React.Fragment>;
    if (motion.drift && !motion.spin && !motion.pulse) {
        // 只有漂移：一层就够，别为它多套两个空 <g>。
        return (
            <g key={key} className="generative-art__drift" style={motionVars(motion)}>
                {shape}
            </g>
        );
    }
    // 旋转与呼吸套两层：同一个 transform 里既转又缩会让呼吸看起来忽快忽慢。
    const inner = motion.pulse ? (
        <g className="generative-art__pulse" style={motionVars({ pulse: motion.pulse, delay: motion.delay })}>{shape}</g>
    ) : (
        shape
    );
    const spun = (
        <g className="generative-art__spin" style={motionVars({ spin: motion.spin, delay: motion.delay })}>
            {inner}
        </g>
    );
    // 漂移在最外层：转与缩都在自己的原点，横向位移才是整块画在流。
    return motion.drift ? (
        <g key={key} className="generative-art__drift" style={motionVars({ drift: motion.drift, delay: motion.delay })}>
            {spun}
        </g>
    ) : (
        <React.Fragment key={key}>{spun}</React.Fragment>
    );
};

/**
 * 程序化封面。天生是「无封面」时的回退，但任何需要一块稳定颜色的地方都能用。
 *
 * 它不读主题、不读当前歌、不发请求：只要 seed 与画幅，所以在列表里滚一千行也只是纯函数调用。
 * 想让它跟着主题走，由调用方把 tone 传进来，别在组件里偷偷读 store。
 * 动效是 CSS 关键帧，构图本身仍然只有一份（同一个 seed 静止帧永远一致）。
 */
const GenerativeArt: React.FC<GenerativeArtProps> = ({
    seed,
    ratio,
    tone = 'ink',
    recipeId,
    colors,
    className,
    style,
    fit = 'cover',
    motion = 'auto',
}) => {
    const plan = useMemo(() => buildGenerativeArt({ seed, ratio, tone, recipeId, colors }), [seed, ratio, tone, recipeId, colors]);
    // 同一页可能同时挂几十张，渐变 id 必须逐实例唯一，否则会互相染色。
    const gradientPrefix = `ga-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const gradients = plan.nodes.flatMap((node, index) => (node.kind === 'path' && node.gradient ? [{ node, index }] : []));

    return (
        <svg
            className={className ? `generative-art ${className}` : 'generative-art'}
            style={style}
            viewBox={`0 0 ${plan.width} ${plan.height}`}
            preserveAspectRatio={fit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice'}
            data-generative-art={plan.recipeId}
            data-generative-ratio={plan.ratio}
            data-generative-motion={motion}
            aria-hidden="true"
            focusable="false"
        >
            {gradients.length > 0 ? (
                <defs>
                    {gradients.map(({ node, index }) => {
                        const gradient = node.gradient;
                        if (!gradient) return null;
                        const vector = gradientVector(gradient.angle);
                        return (
                            <linearGradient key={`${gradientPrefix}-${index}`} id={`${gradientPrefix}-${index}`} {...vector}>
                                <stop offset="0%" stopColor={gradient.from} />
                                <stop offset="100%" stopColor={gradient.to} />
                            </linearGradient>
                        );
                    })}
                </defs>
            ) : null}
            {plan.nodes.map((node, index) => renderNode(node, index, motion !== 'none', gradientPrefix))}
        </svg>
    );
};

export default GenerativeArt;
