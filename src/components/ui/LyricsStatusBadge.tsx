import React from 'react';
import type { LyricsGranularity, LyricsProvenance } from '../../utils/lyrics/lyricsStatus';

// src/components/ui/LyricsStatusBadge.tsx
// 一首歌的歌词状态：形状说粒度，底色深浅说来源。
//
//   三条横线        行级（只有每行一个时间）
//   三条横线 + 行内块  逐字（每个字/词有自己的时间）
//   深绿 / 浅绿 / 灰 本应用产物 / 外部文件（内嵌或外挂）/ 没有歌词
//
// 放在圆形封面右下角时别自带边距：调用方定位，这里只画东西。

export interface LyricsStatusBadgeProps {
    granularity: LyricsGranularity | null;
    provenance: LyricsProvenance | null;
    /** 外框边长（px），默认 14。 */
    size?: number;
    className?: string;
    title?: string;
}

const TONE: Record<'app' | 'external' | 'none', string> = {
    app: '#2f8f57',
    external: '#79c08d',
    none: '#8a8c93',
};

const Bars: React.FC<{ wordLevel: boolean }> = ({ wordLevel }) => (
    <g fill="#fff">
        {[4.4, 7.6, 10.8].map((y) => (
            <React.Fragment key={y}>
                <rect x="3.2" y={y - 0.55} width="5.6" height="1.1" rx="0.55" />
                {wordLevel
                    ? <rect x="9.8" y={y - 0.85} width="1.7" height="1.7" rx="0.4" />
                    : null}
            </React.Fragment>
        ))}
    </g>
);

const NoLyrics: React.FC = () => (
    <g fill="none" stroke="#fff" strokeWidth="1.2" strokeLinecap="round">
        <path d="M4.2 9.8 L9.8 4.2" />
        <path d="M3.6 6.4 H10.4" opacity="0.45" />
        <path d="M3.6 8.2 H10.4" opacity="0.45" />
        <path d="M3.6 10 H10.4" opacity="0.45" />
    </g>
);

const LyricsStatusBadge: React.FC<LyricsStatusBadgeProps> = ({
    granularity,
    provenance,
    size = 14,
    className,
    title,
}) => {
    const tone = granularity === null ? 'none' : (provenance === 'app' ? 'app' : 'external');
    return (
        <span
            className={className}
            data-lyrics-badge={granularity ?? 'none'}
            data-lyrics-provenance={provenance ?? 'none'}
            // 逐字与行级的形状差别在 SVG 里（多一排小方块），给测试留一个可断言的钩子。
            {...(granularity === 'word' ? { 'data-lyrics-word-block': 'true' } : {})}
            title={title}
            aria-hidden={title ? undefined : true}
            style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: size,
                height: size,
                borderRadius: Math.max(3, Math.round(size * 0.28)),
                background: TONE[tone],
                boxShadow: '0 0 0 1px rgba(255,255,255,0.35)',
                flex: '0 0 auto',
            }}
        >
            <svg width={size} height={size} viewBox="0 0 14 14" focusable="false">
                {granularity === null
                    ? <NoLyrics />
                    : <Bars wordLevel={granularity === 'word'} />}
            </svg>
        </span>
    );
};

export default LyricsStatusBadge;
