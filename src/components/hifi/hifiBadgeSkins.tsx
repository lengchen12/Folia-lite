import React from 'react';

// src/components/hifi/hifiBadgeSkins.tsx
// 信号牌子的图形本体：一枚有厚度的玻璃胶囊，左半是 HiFi 字标、右侧是参数读数（两行），
// 最右是分级记号。视觉参照用户 2026-11-24 给出的样张（金红皇冠 / 蓝 / 绿 / 钢蓝 / 灰 / 紫），
// 只在字标之后新增参数那两行，其它元素（描边、内高光、对角扫光、记号）一个都不少。
//
// 设计空间：92×27 个单位，等于展示尺寸（scale=1），所以 SVG 里的数字就是屏幕像素的 1:1。
// 胶囊右内边距固定 6，记号永远贴着右沿；参数列固定 41 起，长读数最多到 62.5，不会碰到记号。

export type HifiBadgeTier = 'premium' | 'equalized' | 'native' | 'standard' | 'converted' | 'unknown' | 'web' | 'external';

type Palette = {
    /** 描边颜色（外圈那一道亮边）。 */
    edge: string;
    /** 内圈暗边，制造玻璃厚度。 */
    inner: string;
    /** 填充：左上亮、右下暗。 */
    fillTop: string;
    fillBottom: string;
    /** 对角扫光与顶沿高光。 */
    gloss: string;
    /** 字标渐变的起止。 */
    textFrom: string;
    textTo: string;
    /** 记号主色与提亮边。 */
    mark: string;
    markLight: string;
    dashed?: boolean;
};

const NIGHT: Record<HifiBadgeTier, Palette> = {
    premium: {
        edge: '#E9B44C',
        inner: '#3a2c12',
        fillTop: '#8a6722',
        fillBottom: '#241c10',
        gloss: '#FFE7A8',
        textFrom: '#FFF8E2',
        textTo: '#F0C158',
        mark: '#E4573D',
        markLight: '#FFD27A',
    },
    // 原生独占 + 均衡器：沿用原生直通的金红底，靠皇冠左上角的小 EQ 字和循环记号区分。
    equalized: {
        edge: '#E9B44C',
        inner: '#3a2c12',
        fillTop: '#8a6722',
        fillBottom: '#241c10',
        gloss: '#FFE7A8',
        textFrom: '#FFF8E2',
        textTo: '#F0C158',
        mark: '#E4573D',
        markLight: '#FFD27A',
    },
    native: {
        edge: '#6BB6F2',
        inner: '#152b3d',
        fillTop: '#2a5b7e',
        fillBottom: '#0b1621',
        gloss: '#D3E9FF',
        textFrom: '#F4FAFF',
        textTo: '#96CFF8',
        mark: '#8ACBF7',
        markLight: '#DCF0FF',
    },
    standard: {
        edge: '#4FD8A8',
        inner: '#0f3a2c',
        fillTop: '#1d6b50',
        fillBottom: '#071c16',
        gloss: '#C8FFEA',
        textFrom: '#F0FFF9',
        textTo: '#75EFC2',
        mark: '#5FE3B4',
        markLight: '#C9FFEB',
    },
    converted: {
        edge: '#E9B44C',
        inner: '#3a2c12',
        fillTop: '#8a6722',
        fillBottom: '#241c10',
        gloss: '#FFE7A8',
        textFrom: '#FFF8E2',
        textTo: '#F0C158',
        mark: '#F5C64F',
        markLight: '#FFE9AC',
    },
    unknown: {
        edge: '#939BA6',
        inner: '#2b2e33',
        fillTop: '#44484f',
        fillBottom: '#17181b',
        gloss: '#E2E6EA',
        textFrom: '#F2F4F6',
        textTo: '#B9BFC7',
        mark: '#C4CAD2',
        markLight: '#EDF0F3',
        dashed: true,
    },
    web: {
        edge: '#B06CF0',
        inner: '#2c1845',
        fillTop: '#57308a',
        fillBottom: '#150b22',
        gloss: '#E5CCFF',
        textFrom: '#FAF2FF',
        textTo: '#BE8BF6',
        mark: '#C08CF8',
        markLight: '#EAD8FF',
    },
    external: {
        edge: '#89A7C0',
        inner: '#20303d',
        fillTop: '#325468',
        fillBottom: '#0e1720',
        gloss: '#D2E4F1',
        textFrom: '#F4FAFF',
        textTo: '#A9C7DC',
        mark: '#A9C7DC',
        markLight: '#DCEDF8',
    },
};

// 日间：同一套几何，填充换成纸面上的淡彩，字标压深。
const DAY: Record<HifiBadgeTier, Palette> = {
    premium: {
        edge: '#B98C2A',
        inner: '#e6d5ae',
        fillTop: '#f6e3b8',
        fillBottom: '#efd79f',
        gloss: '#B98C2A',
        textFrom: '#8A5F06',
        textTo: '#A9791A',
        mark: '#B63A2E',
        markLight: '#C98F2E',
    },
    equalized: {
        edge: '#B98C2A',
        inner: '#e6d5ae',
        fillTop: '#f6e3b8',
        fillBottom: '#efd79f',
        gloss: '#B98C2A',
        textFrom: '#8A5F06',
        textTo: '#A9791A',
        mark: '#B63A2E',
        markLight: '#C98F2E',
    },
    native: {
        edge: '#3E7FA8',
        inner: '#d3e4ee',
        fillTop: '#e9f4fb',
        fillBottom: '#dcecf6',
        gloss: '#3E7FA8',
        textFrom: '#21546F',
        textTo: '#3A719A',
        mark: '#3E7FA8',
        markLight: '#6BA8CC',
    },
    standard: {
        edge: '#2E9E75',
        inner: '#d2ece1',
        fillTop: '#e8f8f1',
        fillBottom: '#d8f0e6',
        gloss: '#2E9E75',
        textFrom: '#1B6B4E',
        textTo: '#2C8F68',
        mark: '#2E9E75',
        markLight: '#5BBF98',
    },
    converted: {
        edge: '#B98C2A',
        inner: '#e6d5ae',
        fillTop: '#f6e3b8',
        fillBottom: '#efd79f',
        gloss: '#B98C2A',
        textFrom: '#8A5F06',
        textTo: '#A9791A',
        mark: '#B98C2A',
        markLight: '#D8B05A',
    },
    unknown: {
        edge: '#6B7079',
        inner: '#dcdee2',
        fillTop: '#eff0f2',
        fillBottom: '#e3e5e8',
        gloss: '#6B7079',
        textFrom: '#44484F',
        textTo: '#5E636B',
        mark: '#6B7079',
        markLight: '#9198A1',
        dashed: true,
    },
    web: {
        edge: '#7A4BB0',
        inner: '#e2d3f0',
        fillTop: '#f3eafb',
        fillBottom: '#e9dcf7',
        gloss: '#7A4BB0',
        textFrom: '#4B2A72',
        textTo: '#68449A',
        mark: '#7A4BB0',
        markLight: '#9B74C8',
    },
    external: {
        edge: '#4F6E86',
        inner: '#d5e2ea',
        fillTop: '#eaf2f7',
        fillBottom: '#dde9f0',
        gloss: '#4F6E86',
        textFrom: '#2C4A5E',
        textTo: '#446A84',
        mark: '#4F6E86',
        markLight: '#7CA0B8',
    },
};

export /** 牌面上的四个字母：HiFi 以外只有 Web 与外部播放器两条支路，各写三个字母。 */
const wordmarkFor = (tier: HifiBadgeTier): string => {
    if (tier === 'web') return 'WEB';
    if (tier === 'external') return 'OUT';
    return 'HiFi';
};

export const hifiBadgeWordmark = wordmarkFor;

const hifiBadgePalette = (tier: HifiBadgeTier, isDaylight: boolean): Palette => (
    (isDaylight ? DAY : NIGHT)[tier]
);

/** 设计空间：宽 92、高 27，与 scale=1 的展示尺寸一一对应。 */
export const BADGE_DESIGN_WIDTH = 84;
export const BADGE_DESIGN_HEIGHT = 27;
/** 展示高度（胶囊行里 scale=1 时的高度）。 */
export const BADGE_DISPLAY_HEIGHT = 27;

/** 参数列的起点：字标右缘（含描边）36.5，留 4.5 的空。 */
const PARAM_X = BADGE_DESIGN_WIDTH - 6;
/** 三个字母的支路（WEB / OUT）统一压到与 HiFi 同宽，右端不会顶到记号。 */
const WORDMARK_MAX_W = 26;

/** 参数列可用的最大宽度：再宽就会碰到记号。 */
const PARAM_MAX_W = 17.5;
/** 粗体 Arial 的平均字宽约为字号的 0.56；超宽时交给 textLength 压窄，不换行也不截断。 */
const fitParams = (value: string, fontSize: number): { textLength?: number; lengthAdjust?: 'spacingAndGlyphs' } => {
    const estimated = value.length * fontSize * 0.56;
    return estimated > PARAM_MAX_W ? { textLength: PARAM_MAX_W, lengthAdjust: 'spacingAndGlyphs' } : {};
};

export type HifiBadgeArtProps = {
    tier: HifiBadgeTier;
    isDaylight?: boolean;
    rate: string;
    depth: string;
    /** 原生处理徽标左上角的小字（由调用方本地化）。 */
    eqLabel: string;
    /** 相对 92×27 的缩放（收起细条 0.72、紧凑胶囊 0.85、展开/快捷 1）。 */
    scale?: number;
    mode?: string;
    attachment?: string;
};

/**
 * 牌子本体（纯 SVG）。所有图形都画在同一套设计单位里，缩放时整体等比，
 * 字标、参数、记号之间的间距不会被浏览器各自重排。
 */
export const HifiBadgeArt: React.FC<HifiBadgeArtProps> = ({
    tier, isDaylight = false, rate, depth, eqLabel, scale = 1, mode, attachment,
}) => {
    const p = hifiBadgePalette(tier, isDaylight);
    const uid = React.useId().replace(/[^a-zA-Z0-9]/g, '');
    const id = `hb${uid}`;
    const faint = mode === 'web-faint';
    // 字标：HiFi（四个字母）/ WEB、OUT（三个字母，按 26 个单位等宽压缩）。
    const wordmark = wordmarkFor(tier);

    const width = BADGE_DESIGN_WIDTH * scale;
    const height = BADGE_DESIGN_HEIGHT * scale;
    // 胶囊：设计空间内缩 1 个单位给描边。
    const pill = { x: 1, y: 1, w: BADGE_DESIGN_WIDTH - 2, h: BADGE_DESIGN_HEIGHT - 2, r: (BADGE_DESIGN_HEIGHT - 2) / 2 };
    const centerY = BADGE_DESIGN_HEIGHT / 2;
    const markX = 56;

    const ornament = (() => {
        switch (tier) {
            case 'premium':
                return (
                    <g>
                        {/* 皇冠：三道尖 + 底座 + 一颗小星，与样张一致。 */}
                        <path
                            d={`M${markX - 17.4} ${centerY - 2.6} l3.4 2.6 3.5-6.4 3.5 6.4 3.3-2.6 -1.6 7.6 h-10.5 z`}
                            fill={p.mark}
                            stroke={p.markLight}
                            strokeWidth=".7"
                            strokeLinejoin="round"
                        />
                        <path d={`M${markX - 15.4} ${centerY + 6.6} h9.6`} stroke={p.mark} strokeWidth="1.6" strokeLinecap="round" />
                        <path
                            d={`M${markX - 1.2} ${centerY - 7.6} v3.4 m-1.7-1.7 h3.4`}
                            stroke={p.markLight}
                            strokeWidth="1.1"
                            strokeLinecap="round"
                        />
                    </g>
                );
            case 'equalized':
                return (
                    <g>
                        {/* 原生直通的皇冠右移一点，左上角留给 EQ 小字。 */}
                        <g transform="translate(2.4 0)">
                            <path
                                d={`M${markX - 17.4} ${centerY - 2.6} l3.4 2.6 3.5-6.4 3.5 6.4 3.3-2.6 -1.6 7.6 h-10.5 z`}
                                fill={p.mark}
                                stroke={p.markLight}
                                strokeWidth=".7"
                                strokeLinejoin="round"
                            />
                            <path d={`M${markX - 15.4} ${centerY + 6.6} h9.6`} stroke={p.mark} strokeWidth="1.6" strokeLinecap="round" />
                            <path
                                d={`M${markX - 1.2} ${centerY - 7.6} v3.4 m-1.7-1.7 h3.4`}
                                stroke={p.markLight}
                                strokeWidth="1.1"
                                strokeLinecap="round"
                            />
                        </g>
                        <text
                            x={markX - 18.6}
                            y={centerY - 4.2}
                            fill={p.markLight}
                            fontFamily="Arial, Helvetica, sans-serif"
                            fontSize="4.4"
                            fontWeight="700"
                            letterSpacing="-.2"
                        >
                            {eqLabel}
                        </text>
                    </g>
                );
            case 'native':
                return (
                    <g stroke={p.mark} strokeWidth="2.4" strokeLinecap="round">
                        <path d={`M${markX - 16.6} ${centerY + 1.6} v-1.2`} />
                        <path d={`M${markX - 12.4} ${centerY + 3.4} v-8.8`} />
                        <path d={`M${markX - 8.2} ${centerY + 5.2} v-11.6`} />
                        <path d={`M${markX - 4} ${centerY + 3.2} v-7.4`} />
                        <path d={`M${markX + 0.2} ${centerY + 1.6} v-2.2`} />
                    </g>
                );
            case 'standard':
                return (
                    <g>
                        <circle cx={markX - 8.4} cy={centerY} r="7.4" fill={p.mark} fillOpacity=".22" stroke={p.mark} strokeWidth="1.5" />
                        <circle cx={markX - 8.4} cy={centerY} r="4.4" fill="none" stroke={p.mark} strokeWidth="1.2" strokeOpacity=".75" />
                        <circle cx={markX - 8.4} cy={centerY} r="1.9" fill={p.markLight} />
                    </g>
                );
            case 'converted':
                return (
                    <g fill="none" stroke={p.mark} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d={`M${markX - 15.2} ${centerY - 1.2} a6.2 6.2 0 0 1 10.4-3.2 l2.2 2`} />
                        <path d={`M${markX - 2.4} ${centerY - 4.6} v4 l-4-.2`} />
                        <path d={`M${markX - 0.4} ${centerY + 1.2} a6.2 6.2 0 0 1-10.4 3.2 l-2.2-2`} />
                        <path d={`M${markX - 12.4} ${centerY + 4.6} v-4 l4 .2`} />
                    </g>
                );
            case 'unknown':
                return (
                    <g>
                        <circle
                            cx={markX - 8.2}
                            cy={centerY}
                            r="7.3"
                            fill="none"
                            stroke={p.mark}
                            strokeOpacity=".85"
                            strokeWidth="1.3"
                            strokeDasharray="2 2.2"
                            strokeLinecap="round"
                        />
                        <path
                            d={`M${markX - 10.4} ${centerY - 3.4} a2.3 2.3 0 1 1 3.6 2.2 c-.9.8-1.2 1.1-1.2 2.2 m0 2.4 v.2`}
                            fill="none"
                            stroke={p.markLight}
                            strokeWidth="1.6"
                            strokeLinecap="round"
                        />
                    </g>
                );
            case 'web':
                return (
                    <g fill="none" stroke={p.mark} strokeWidth="1.9" strokeLinecap="round">
                        <rect x={markX - 16.6} y={centerY - 6.4} width="16" height="12.6" rx="2.2" />
                        <path d={`M${markX - 16.2} ${centerY - 2.6} h15.2`} />
                        <path d={`M${markX - 13.4} ${centerY - 4.9} h.1 M${markX - 10.4} ${centerY - 4.9} h.1 M${markX - 7.4} ${centerY - 4.9} h.1`} strokeWidth="2.4" />
                        <path d={`M${markX - 11.6} ${centerY + 4.4} h2.4 l1.4-2.4 1.9 3.2 1.5-2.2 h2.2`} strokeWidth="1.5" strokeLinejoin="round" />
                    </g>
                );
            case 'external':
                return (
                    <g fill="none" stroke={p.mark} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                        <rect x={markX - 16.4} y={centerY - 3.4} width="11" height="9.4" rx="1.9" />
                        <path d={`M${markX - 5.4} ${centerY - 7} h4.6 v4.6`} stroke={p.markLight} />
                        <path d={`M${markX - 1} ${centerY - 6.8} l-6.2 6.2`} stroke={p.markLight} />
                    </g>
                );
            default:
                return null;
        }
    })();

    return (
        <svg
            width={width}
            height={height}
            viewBox={`0 0 ${BADGE_DESIGN_WIDTH} ${BADGE_DESIGN_HEIGHT}`}
            role="img"
            aria-hidden
            focusable="false"
            data-signal-mode={mode}
            data-signal-attachment={attachment}
            data-hifi-ornament={tier}
            style={{ display: 'block', opacity: faint ? 0.78 : 1 }}
        >
            <defs>
                {/* 填充：左上亮 → 右下暗，再做一层横向压暗，让胶囊看起来是弧面。 */}
                <linearGradient id={`${id}-fill`} x1="0" y1="0" x2=".85" y2="1">
                    <stop offset="0" stopColor={p.fillTop} />
                    <stop offset=".55" stopColor={p.fillTop} stopOpacity=".72" />
                    <stop offset="1" stopColor={p.fillBottom} />
                </linearGradient>
                {/* 字标渐变：顶端近白，底端染色。 */}
                <linearGradient id={`${id}-text`} gradientUnits="userSpaceOnUse" x1="7" y1="4" x2="31" y2="22">
                    <stop offset="0" stopColor={p.textFrom} />
                    <stop offset="1" stopColor={p.textTo} />
                </linearGradient>
                {/* 右下角那道斜扫光。 */}
                <linearGradient id={`${id}-sweep`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor={p.gloss} stopOpacity="0" />
                    <stop offset=".45" stopColor={p.gloss} stopOpacity=".34" />
                    <stop offset="1" stopColor={p.gloss} stopOpacity=".14" />
                </linearGradient>
                {/* 顶沿高光。 */}
                <linearGradient id={`${id}-top`} x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0" stopColor={p.gloss} stopOpacity=".55" />
                    <stop offset=".55" stopColor={p.gloss} stopOpacity=".18" />
                    <stop offset="1" stopColor={p.gloss} stopOpacity="0" />
                </linearGradient>
                <clipPath id={`${id}-clip`}>
                    <rect x={pill.x} y={pill.y} width={pill.w} height={pill.h} rx={pill.r} />
                </clipPath>
            </defs>

            {/* 胶囊底 */}
            <rect
                x={pill.x}
                y={pill.y}
                width={pill.w}
                height={pill.h}
                rx={pill.r}
                fill={`url(#${id}-fill)`}
                stroke={p.edge}
                strokeWidth="1.6"
                strokeDasharray={p.dashed ? '2.6 2.6' : undefined}
            />

            <g clipPath={`url(#${id}-clip)`}>
                {/* 内圈暗边：给玻璃一点厚度。 */}
                <rect
                    x={pill.x + 1}
                    y={pill.y + 1}
                    width={pill.w - 2}
                    height={pill.h - 2}
                    rx={pill.r - 1}
                    fill="none"
                    stroke={p.inner}
                    strokeOpacity=".55"
                    strokeWidth="1"
                />
                {/* 右下的斜扫光：一条宽 30 的斜带，跨过整枚胶囊的右下角。 */}
                <rect
                    x={BADGE_DESIGN_WIDTH - 46}
                    y="-14"
                    width="34"
                    height="60"
                    fill={`url(#${id}-sweep)`}
                    transform={`rotate(-26 ${BADGE_DESIGN_WIDTH - 29} ${centerY})`}
                />
                {/* 顶沿高光：贴着上边的那道细亮线。 */}
                <rect x={pill.x + 2} y={pill.y + 1.4} width={pill.w - 4} height="1.5" rx=".75" fill={`url(#${id}-top)`} />
                {/* 左上角的柔光：样张里字标背后的那团亮。 */}
                <ellipse cx="16" cy="4" rx="22" ry="10" fill={p.gloss} opacity=".12" />
                {/* 左下角一层极淡的返光，避免整块发死。 */}
                <ellipse cx="10" cy={BADGE_DESIGN_HEIGHT - 3} rx="16" ry="7" fill={p.gloss} opacity=".07" />
            </g>

            {/* HiFi 字标：与设计稿同一套写法（SVG 文本，Arial 700，字距收紧），
                只是放进加宽后的胶囊里，随整体缩放。 */}
            <text
                x="8.4"
                y="18.8"
                data-wordmark={wordmark}
                fill={`url(#${id}-text)`}
                fontFamily="Arial, Helvetica, sans-serif"
                fontSize="15.6"
                fontWeight="700"
                letterSpacing="-.55"
                {...(wordmark === 'HiFi' ? {} : { textLength: WORDMARK_MAX_W, lengthAdjust: 'spacingAndGlyphs' })}
            >
                {wordmark}
            </text>

            {/* 参数读数：速率在上、位深在下，紧接字标。 */}
            <text
                x={PARAM_X}
                y="12.9"
                textAnchor="end"
                {...fitParams(rate, 8)}
                fill={p.textFrom}
                fillOpacity=".92"
                fontFamily="Arial, Helvetica, sans-serif"
                fontSize="8"
                fontWeight="700"
                letterSpacing="-.15"
            >
                {rate}
            </text>
            <text
                x={PARAM_X}
                y="21.2"
                textAnchor="end"
                {...fitParams(depth, 7.4)}
                fill={p.textTo}
                fillOpacity=".8"
                fontFamily="Arial, Helvetica, sans-serif"
                fontSize="7.4"
                fontWeight="600"
                letterSpacing="-.1"
            >
                {depth}
            </text>

            {/* 分级记号 */}
            {ornament}
        </svg>
    );
};
