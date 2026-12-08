// src/components/hifi/hifiBadgeGlyphs.tsx
// 由 .tmp/gen-badge-glyphs.cjs 从 src/assets/hifi/badge/*.svg 生成，别手改：
// 要改形状，改那几个 .svg，然后重跑脚本。
//
// 为什么内联而不是 import 一个 svg 地址：牌子靠 text-* 上色，图标必须是 currentColor 的活描边；
// 用 <img src> 或 mask 都拿不到继承色（前者黑，后者还得写一遍 CSS）。内联后 TONE_CLASS 一行不用动。
import type { FC, ReactElement } from 'react';

// 16×16 的描边、内容落在 1–15，牌子上按 12×12 显示（见 docs/plans/hifi-badge.md §五）。
export type HifiBadgeGlyphName =
    | 'bit-perfect'
    | 'dop'
    | 'rate-passthrough'
    | 'converted'
    | 'converted-value-preserving'
    | 'shared-mixer'
    | 'unknown'
    | 'pending';

const BODIES: Record<HifiBadgeGlyphName, ReactElement> = {
    'bit-perfect': (
        <>
            <path d="M8 1.9 13.1 3.75V7.5c0 3.4-2.2 5.6-5.1 6.6-2.9-1-5.1-3.2-5.1-6.6V3.75Z" />
            <path d="m5.5 7.85 1.95 1.95 3.4-3.6" />
        </>
    ),
    'dop': (
        <>
            <path d="M8 1.9 13.1 3.75V7.5c0 3.4-2.2 5.6-5.1 6.6-2.9-1-5.1-3.2-5.1-6.6V3.75Z" />
            <path d="M4.85 9.15V6.85h2.1v2.3h2.1V6.85h2.1" />
        </>
    ),
    'rate-passthrough': (
        <>
            <path d="M3.1 6.35h9.8" />
            <path d="M3.1 9.65h9.8" />
        </>
    ),
    'converted': (
        <>
            <path d="M8 2.6 13.6 13.2H2.4Z" />
            <path d="M8 6.25v3.35" />
            <path d="M8 11.75h.01" />
        </>
    ),
    'converted-value-preserving': (
        <>
            <path d="M8 2.6 13.6 13.2H2.4Z" />
            <path d="M6.15 7.5h3.7" />
            <path d="M6.15 10.15h3.7" />
        </>
    ),
    'shared-mixer': (
        <>
            <path d="M1.95 4.05h3.25L8.5 8" />
            <path d="M1.95 8h6.55" />
            <path d="M1.95 11.95h3.25L8.5 8" />
            <path d="M8.5 8h5.7" />
        </>
    ),
    'unknown': (
        <>
            <circle cx="8" cy="8" r="6.1" />
            <path d="M6.15 6.15c0-1.1.85-1.85 1.85-1.85 1.05 0 1.85.7 1.85 1.7 0 1.35-1.85 1.5-1.85 3.05" />
            <path d="M8 11.1h.01" />
        </>
    ),
    'pending': (
        <>
            <circle cx="8" cy="8" r="6.1" strokeDasharray="1.9 2.7" />
        </>
    ),
};

type HifiBadgeGlyphProps = {
    name: HifiBadgeGlyphName;
    /** 显示边长。牌子里的图标槽是 12px。 */
    size?: number;
};

const HifiBadgeGlyph: FC<HifiBadgeGlyphProps> = ({ name, size = 12 }) => (
    <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
        data-hifi-glyph={name}
        focusable="false"
        shapeRendering="geometricPrecision"
    >
        {BODIES[name]}
    </svg>
);

export default HifiBadgeGlyph;
