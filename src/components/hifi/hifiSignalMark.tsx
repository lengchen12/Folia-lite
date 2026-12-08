import React from 'react';

// src/components/hifi/hifiSignalMark.tsx
// 牌子左侧那枚「信号印记」：一个 26px 的圆角方，方里是「Hi / Fi」两行字标（等宽字体、文本块整体居中，
// 不靠矩形拼位置，四语环境完全一致），方外右沿挂「变体记号」。
//
// 分级的读法只有三档笔法与一组记号：
//   实心方 + 挖孔字母 = 直连（最高级，金色的那块「贴纸」）；
//   空心方 + 实心字母 = 还在独占流里，但数据被改过 / 只是速率对得上 / 混音去了；
//   虚线方           = 说不清（未确认、未载入）。
// 记号（圆右侧）：三点 = 1-bit 原始流、单横 = 只确认了速率、双横 = 数值不变、
// 双人字 = 汇入混音、问号 = 未确认、斜线压过圆 = 数据被改过。
// 图标族的另外两支：Web 用 Chromium 三轮辐（牌面上唯一的彩色），外部播放器用出框箭头。

export type SignalMarkMode = 'solid' | 'ring' | 'dashed' | 'web' | 'web-faint' | 'external';
export type SignalMarkAttachment = 'dots' | 'dash' | 'equals' | 'merge' | 'question' | 'slash';

export const SIGNAL_MARK_SIZE = 26;
/** 右侧那条放记号的窄槽；任何状态下都留着，牌子宽度才不会跟着状态跳。 */
export const SIGNAL_MARK_GUTTER = 0;

type Props = {
    mode: SignalMarkMode;
    attachment?: SignalMarkAttachment;
    /** 圆与字母的颜色（CSS 颜色值）。 */
    tone: string;
    size?: number;
};

/**
 * 字标：一个「文本块」——两行等宽的 Hi / Fi，行距与字距压到刚好让四个字母构成一个方块。
 * 对齐靠 textAnchor="middle" + dominantBaseline="central" 两行各自以中线为基准，
 * 所以不管外面套的是圆、圆角方还是别的形状，字母永远落在正中（不是拿矩形去凑）。
 */
const renderWordmark = (fill: string, size: number) => {
    const center = size / 2;
    const gap = size * 0.175;
    return (
        <text
            textAnchor="middle"
            fill={fill}
            fontSize={size * 0.4}
            fontWeight={700}
            letterSpacing={-size * 0.004}
            fontFamily="ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace"
        >
            {/* 印字是图形（Hi / Fi 两行拼成一个方块），不随语言变：写成表达式，免得被当成待翻译的界面文字。 */}
            <tspan x={center} y={center - gap} dominantBaseline="central">{'Hi'}</tspan>
            <tspan x={center} y={center + gap} dominantBaseline="central">{'Fi'}</tspan>
        </text>
    );
};

const ChromiumGlyph: React.FC<{ tone?: string }> = () => (
    <g fill="none" strokeLinecap="round" strokeWidth={1.6}>
        <path d="M12 4.6a7.4 7.4 0 0 1 6.4 3.7" stroke="#ea4335" />
        <path d="M18.4 8.3A7.4 7.4 0 0 1 8.8 18.6" stroke="#fbbc05" />
        <path d="M8.8 18.6A7.4 7.4 0 0 1 5.6 8.3" stroke="#34a853" />
        <path d="M5.6 8.3A7.4 7.4 0 0 1 12 4.6" stroke="#4285f4" />
        <circle cx="12" cy="12" r="3.2" fill="#4285f4" stroke="#fff" strokeOpacity={0.85} strokeWidth={1.1} />
    </g>
);

const ExternalGlyph: React.FC<{ tone: string }> = ({ tone }) => (
    <g fill="none" stroke={tone} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
        <path d="M6.4 5.6h11.2v12.8H6.4z" />
        <path d="M14.2 5.8h4.4v4.4" />
        <path d="M18.4 6 11.6 12.8" />
    </g>
);

const Attachment: React.FC<{ kind: SignalMarkAttachment; tone: string; size: number }> = ({ kind, tone, size }) => {
    const cy = size / 2;
    // 附着物压在圆的右沿上（不再单独占一条槽），这样右边的两行文本能贴住图标。
    const x = size - 1.6;
    if (kind === 'dots') {
        return (
            <g fill={tone}>
                <circle cx={x + 0.9} cy={cy} r={0.85} />
                <circle cx={x + 2.5} cy={cy} r={0.85} />
                <circle cx={x + 4.1} cy={cy} r={0.85} />
            </g>
        );
    }
    if (kind === 'dash') return <rect x={x + 0.2} y={cy - 0.6} width={4.4} height={1.2} rx={0.6} fill={tone} />;
    if (kind === 'equals') {
        return (
            <g fill={tone}>
                <rect x={x} y={cy - 2} width={4.6} height={1.05} rx={0.5} />
                <rect x={x} y={cy + 1} width={4.6} height={1.05} rx={0.5} />
            </g>
        );
    }
    if (kind === 'merge') {
        return (
            <g fill="none" stroke={tone} strokeWidth={1.1} strokeLinecap="round" strokeLinejoin="round">
                <path d={`M${x} ${cy - 3} L${x + 2.1} ${cy - 3.9} L${x + 4.2} ${cy - 3}`} />
                <path d={`M${x} ${cy + 1.2} L${x + 2.1} ${cy + 0.3} L${x + 4.2} ${cy + 1.2}`} />
            </g>
        );
    }
    if (kind === 'question') {
        return (
            <text x={x + 2.2} y={cy + 2.4} textAnchor="middle" fontSize={7} fontWeight={700} fill={tone}
                fontFamily="'Segoe UI',system-ui,sans-serif">?</text>
        );
    }
    // slash：斜线压过整个圆，读作「这个流被改过」；不额外占宽。
    return (
        <path
            d={`M2.4 ${size - 1.6} L${size - 2.4} 1.6`}
            stroke={tone}
            strokeWidth={1.5}
            strokeLinecap="round"
            opacity={0.9}
        />
    );
};

const SignalMark: React.FC<Props> = ({ mode, attachment, tone, size = SIGNAL_MARK_SIZE }) => {
    // 容器是「圆角方」而不是圆：字母块本身是方的，套方形容器才真正对得齐。
    const box = { x: 0.8, y: 0.8, w: size - 1.6, h: size - 1.6, rx: (size - 1.6) * 0.3 };
    const glyphs = mode === 'web' || mode === 'web-faint'
        ? <ChromiumGlyph />
        : mode === 'external'
            ? <ExternalGlyph tone={tone} />
            : null;
    // 实心圆：字母从圆里挖掉，读作一级「金标」；其余：空心圆 + 实心字母。
    const maskId = React.useId();
    const solid = mode === 'solid';

    return (
        <svg
            width={size + SIGNAL_MARK_GUTTER}
            height={size}
            viewBox={`0 0 ${size + SIGNAL_MARK_GUTTER} ${size}`}
            data-signal-mode={mode}
            data-signal-attachment={attachment ?? undefined}
            aria-hidden
        >
            {solid && (
                <mask id={maskId}>
                    <rect x={0} y={0} width={size} height={size} fill="#fff" />
                    <g>{renderWordmark('#000', size)}</g>
                </mask>
            )}
            {glyphs && (
                <g opacity={mode === 'web-faint' ? 0.55 : 1}>{glyphs}</g>
            )}
            {!glyphs && solid && (
                <rect x={0.1} y={0.1} width={size - 0.2} height={size - 0.2} rx={(size - 0.2) * 0.32} fill={tone} mask={`url(#${maskId})`} />
            )}
            {!glyphs && !solid && (
                <>
                    <rect
                        x={box.x}
                        y={box.y}
                        width={box.w}
                        height={box.h}
                        rx={box.rx}
                        fill="none"
                        stroke={tone}
                        strokeWidth={1.2}
                        strokeDasharray={mode === 'dashed' ? '2.8 2.2' : undefined}
                    />
                    {renderWordmark(tone, size)}
                </>
            )}
            {attachment && <Attachment kind={attachment} tone={tone} size={size} />}
        </svg>
    );
};

export default SignalMark;
