import type { HifiSignalVerdict } from '../../types/hifi';
import type { HifiBadgeGlyphName } from './hifiBadgeGlyphs';

// src/components/hifi/hifiBadgeIcons.ts
// 徽标左侧的结论图标。HifiBadge 只认这张表，换图形不用碰组件。
//
// 图形本身在 src/assets/hifi/badge/*.svg（16×16、只描边、currentColor、线宽 1.5），
// 由 .tmp/gen-badge-glyphs.cjs 内联成 src/components/hifi/hifiBadgeGlyphs.tsx。
// 为什么不直接 import svg 地址：牌子靠 text-* 上色，只有内联描边才吃得到 --text-accent / --text-secondary。

/** 六种判决各一枚。采样率直通（rate-passthrough）与原生直通必须是不同的图形。 */
export const HIFI_BADGE_VERDICT_GLYPHS: Record<HifiSignalVerdict, HifiBadgeGlyphName> = {
    'bit-perfect': 'bit-perfect',
    dop: 'dop',
    'rate-passthrough': 'rate-passthrough',
    converted: 'converted',
    'native-processed': 'converted',
    'shared-mixer': 'shared-mixer',
    unknown: 'unknown',
};

/** 只做了数值不变的格式转换（float→int / int→float）：仍算已转换，但用等号，不用叹号。 */
export const HIFI_BADGE_VALUE_PRESERVING_GLYPH: HifiBadgeGlyphName = 'converted-value-preserving';

/** 恢复出来、还没交给 mpv 载入的曲目：结论还未知，画一个空的虚线占位（不是「未确认」的问号）。 */
export const HIFI_BADGE_PENDING_GLYPH: HifiBadgeGlyphName = 'pending';
