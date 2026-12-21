import React from 'react';
import { useTranslation } from 'react-i18next';
import { ICON, ICON_SIZE, ICON_STROKE_WIDTH } from './iconTokens';
import type { AudioQualityTier } from '../../utils/audioQuality';

// src/components/shared/QualityBadge.tsx
// 歌曲音质徽标：核心 icon + 右上角分档符号（H / + / −），不是按钮、无动画、无焦点态。
// 颜色按档位分：CD 系金、有损+蓝、有损浅蓝、有损-灰；日间主题用更深一档的色值。
// tooltip（原生 title）给出档位名与规格串；unknown 在胶囊传 hideUnknown 隐藏，在工作台照常显示。

export type QualityBadgeProps = {
    tier: AudioQualityTier;
    spec?: string | null;
    size?: 'xs' | 'sm';
    isDaylight?: boolean;
    hideUnknown?: boolean;
    className?: string;
};

const TIER_ICON = {
    'cd-plus-plus': ICON.qualityCd,
    'cd-plus': ICON.qualityCd,
    cd: ICON.qualityCd,
    'lossy-plus': ICON.qualityLossy,
    lossy: ICON.qualityLossy,
    'lossy-minus': ICON.qualityLossy,
    unknown: ICON.qualityUnknown,
} as const;

const TIER_LABEL_KEY = {
    'cd-plus-plus': 'qualityBadge.tierCdPlusPlus',
    'cd-plus': 'qualityBadge.tierCdPlus',
    cd: 'qualityBadge.tierCd',
    'lossy-plus': 'qualityBadge.tierLossyPlus',
    lossy: 'qualityBadge.tierLossy',
    'lossy-minus': 'qualityBadge.tierLossyMinus',
    unknown: 'qualityBadge.tierUnknown',
} as const;

const TIER_MARKER: Record<AudioQualityTier, string> = {
    'cd-plus-plus': 'H',
    'cd-plus': '+',
    cd: '',
    'lossy-plus': '+',
    lossy: '',
    'lossy-minus': '\u2212',
    unknown: '',
};

const TIER_COLOR: Partial<Record<AudioQualityTier, { day: string; night: string }>> = {
    'cd-plus-plus': { day: '#9a6a0a', night: '#d7a93b' },
    'cd-plus': { day: '#9a6a0a', night: '#d7a93b' },
    cd: { day: '#9a6a0a', night: '#d7a93b' },
    'lossy-plus': { day: '#2f6fdb', night: '#5aa2ff' },
    lossy: { day: '#5b9bd5', night: '#9bcfff' },
    'lossy-minus': { day: '#7c828c', night: '#9ca3ad' },
};

const QualityBadge: React.FC<QualityBadgeProps> = ({
    tier,
    spec = null,
    size = 'xs',
    isDaylight = false,
    hideUnknown = false,
    className = '',
}) => {
    const { t } = useTranslation();
    if (hideUnknown && tier === 'unknown') return null;

    const Icon = TIER_ICON[tier];
    const marker = TIER_MARKER[tier];
    const tierColor = TIER_COLOR[tier];
    const color = tierColor ? (isDaylight ? tierColor.day : tierColor.night) : undefined;
    const label = t(TIER_LABEL_KEY[tier]);
    const specText = (spec ?? '').trim();
    const titleParts = [label];
    if (specText) titleParts.push(specText);
    if (tier === 'unknown') titleParts.push(t('qualityBadge.unknownHint'));
    const title = titleParts.join(' \u00b7 ');

    return (
        <span
            data-quality-tier={tier}
            data-quality-marker={marker}
            role="img"
            aria-label={label}
            title={title}
            className={`relative inline-flex shrink-0 items-center justify-center align-middle leading-none ${marker ? 'pr-[5px]' : ''} ${color ? '' : 'text-current opacity-70'} ${className}`}
            style={color ? { color } : undefined}
        >
            <Icon size={ICON_SIZE[size]} strokeWidth={ICON_STROKE_WIDTH} aria-hidden />
            {marker ? (
                <span
                    aria-hidden
                    className={`pointer-events-none absolute whitespace-nowrap font-bold leading-none ${
                        marker === 'H'
                            ? 'right-0 -top-[2px] text-[9px] tracking-normal'
                            : 'right-0 -top-[1px] text-[8px] tracking-[-0.08em]'
                    }`}
                >
                    {marker}
                </span>
            ) : null}
        </span>
    );
};

export default QualityBadge;
