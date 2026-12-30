import React from 'react';
import { useTranslation } from 'react-i18next';
import { usePlaybackStore } from '../../stores/usePlaybackStore';
import { useHifiEngineStore } from '../../services/hifi/hifiEngine';
import { SIGNAL_MARK_GUTTER } from './hifiSignalMark';
import { externalMarkSpec, pendingMarkSpec, signalMarkForPath, webMarkSpec } from './hifiSignalTone';
import { BADGE_DESIGN_HEIGHT, BADGE_DESIGN_WIDTH, BADGE_DISPLAY_HEIGHT, HifiBadgeArt, type HifiBadgeTier } from './hifiBadgeSkins';
import { openHifiSignalPath } from './hifiPanelStore';
import { formatBadgeDepth, formatBadgeRate, formatHifiBadge } from './hifiSignalText';
import { useHifiSignalPath, useHifiTrackDeferred } from './useHifiSignalPath';
import type { HifiSignalVerdict } from '../../types/hifi';
import { useWebAudioSignal } from './useWebAudioSignal';

// src/components/hifi/HifiBadge.tsx
// 播放胶囊里的「信号印记」牌子：左边一枚 26px 圆角方（方里是 Hi-Fi 文本块，靠实心/空心/虚线分级），
// 右沿挂变体记号（三点/单横/双横/双人字/问号/斜线），右边一列两行：速率在上、位深在下。
// 三种引擎都画同一块牌子：HiFi 读信号链路、Web 读 Chromium 转码状态、外部播放器只说明「声音不经过这里」。
// 基准尺寸 73×30，四种胶囊形态按 scale 等比缩放（收起细条 0.72、紧凑胶囊 0.85、展开/快捷 1），
// 所以换状态时进度条不会跟着跳，窗口变窄时牌子也不会顶到时间标签。
// 颜色见 hifiSignalTone：金色只给真正的直连，其余结论用绿 / 钢蓝 / 蓝灰 / 淡灰 / Chromium / 紫。

type SignalBadgeProps = {
    isDaylight?: boolean;
    disabled?: boolean;
    /** 相对基准尺寸（73×30）的缩放，1 = 展开/快捷形态。 */
    scale?: number;
};

const BADGE_SCALE = BADGE_DISPLAY_HEIGHT / BADGE_DESIGN_HEIGHT;
/** 展示尺寸：设计稿等比放大到 27 高。 */
const badgeWidth = (scale: number) => Math.round(BADGE_DESIGN_WIDTH * BADGE_SCALE * scale * 100) / 100;
const badgeHeight = (scale: number) => Math.round(BADGE_DISPLAY_HEIGHT * scale * 100) / 100;

export type SignalBadgeViewProps = {
    /** 印记规格：模式、附着物、色名（面板与命令仍读这三个字段）。 */
    spec: { mode: 'solid' | 'ring' | 'dashed' | 'web' | 'web-faint' | 'external'; attachment?: 'dots' | 'dash' | 'equals' | 'merge' | 'question' | 'slash'; tone: 'gold' | 'bronze' | 'green' | 'steel' | 'slate' | 'pale' | 'web' | 'purple' };
    /** 牌子的分级皮肤（胶囊的填充、描边与右下角记号）。 */
    tier: HifiBadgeTier;
    rate: string;
    depth: string;
    /** 完整判决（进 title / aria-label）。 */
    text: string;
    isDaylight?: boolean;
    disabled?: boolean;
    /** 预览工装用：不接点击。 */
    interactive?: boolean;
    /** 判决（测试与外部读数用）。 */
    verdict?: string;
    /** 还在等 mpv 报格式：两格都是破折号。 */
    pending?: boolean;
    /** 相对基准尺寸（92×30）的缩放。 */
    scale?: number;
};

/**
 * 牌子的本体：一枚胶囊，两行读数（上行速率、下行位深），右下角一枚分级记号。
 * 真实组件和预览工装都渲染它，所以预览里看到的宽度、颜色、字形就是胶囊里那一块。
 */
export const SignalBadgeView: React.FC<SignalBadgeViewProps> = ({
    spec, tier, rate, depth, text, isDaylight = false, disabled = false, interactive = true, verdict, pending = false,
    scale = 1,
}) => {
    const { t } = useTranslation();
    const faint = spec.mode === 'web-faint';
    const width = badgeWidth(scale);
    const height = badgeHeight(scale);

    // 整块牌子的图形全部由 SVG 提供：原稿的胶囊、高光、HiFi 字标、记号都在里面，
    // 这里只负面包一层可点的盒子，把读数与状态挂在 data-* 上供面板和测试读。
    const art = (
        <HifiBadgeArt
            tier={tier}
            isDaylight={isDaylight}
            rate={rate}
            depth={depth}
            eqLabel={t('hifi.player.badgeEq')}
            scale={scale}
            mode={spec.mode}
            attachment={spec.attachment}
        />
    );

    const baseStyle: React.CSSProperties = {
        width,
        height,
        opacity: faint ? 0.78 : 1,
        borderRadius: height / 2,
    };

    if (!interactive) {
        return (
            <div
                aria-label={t('hifi.player.badgeAria', { badge: text })}
                title={text}
                data-hifi-verdict={verdict}
                data-hifi-tone={spec.tone}
                data-hifi-tier={tier}
                data-hifi-mode={spec.mode}
                data-hifi-pending={pending ? '' : undefined}
                data-hifi-rate={rate}
                data-hifi-depth={depth}
                data-hifi-scale={scale}
                style={baseStyle}
                className="shrink-0"
            >
                {art}
            </div>
        );
    }

    return (
        <button
            type="button"
            aria-haspopup="dialog"
            aria-label={t('hifi.player.badgeAria', { badge: text })}
            title={text}
            data-hifi-verdict={verdict}
            data-hifi-tone={spec.tone}
            data-hifi-tier={tier}
            data-hifi-mode={spec.mode}
            data-hifi-pending={pending ? '' : undefined}
            data-hifi-rate={rate}
            data-hifi-depth={depth}
            data-hifi-scale={scale}
            disabled={disabled}
            onClick={(event) => {
                // 胶囊本身点一下会去播放页。
                event.stopPropagation();
                openHifiSignalPath();
            }}
            style={baseStyle}
            className="shrink-0 disabled:cursor-not-allowed disabled:opacity-45"
        >
            {art}
        </button>
    );
};

/** 判决 → 分级皮肤。金色给原生直通（premium / equalized）与采样率直通（native），其余按链路朝下依次变淡。 */
const badgeTierForVerdict = (verdict: HifiSignalVerdict | null): HifiBadgeTier => {
    switch (verdict) {
        case 'bit-perfect':
        case 'dop':
            return 'premium';
        case 'rate-passthrough':
            return 'native';
        case 'native-processed':
            return 'equalized';
        case 'converted':
            return 'converted';
        case 'shared-mixer':
            return 'standard';
        // 说不清（unknown）与「还没有判决」都归到最淡的一级。
        case 'unknown':
        case null:
            return 'unknown';
    }
};

const SignalBadge: React.FC<SignalBadgeProps> = ({ isDaylight = false, disabled = false, scale = 1 }) => {
    const { t, i18n } = useTranslation();
    const route = usePlaybackStore(state => state.playbackRoute);
    const path = useHifiSignalPath();
    const deferred = useHifiTrackDeferred();
    const web = useWebAudioSignal();
    // 本次会话独占被设备拖垮过：牌子照实显示，但把原因放进 title / aria，别让人对着灰标猜。
    const exclusiveFallback = useHifiEngineStore(state => state.engine?.exclusiveFallback ?? null);

    const spec = path && route === 'hifi'
        ? (deferred ? pendingMarkSpec() : signalMarkForPath(path))
        : route === 'external'
            ? externalMarkSpec()
            : webMarkSpec(web.transcode === 'transcoded');

    let rate = '—';
    let depth = '—';
    let text: string;
    if (path && route === 'hifi') {
        text = formatHifiBadge(path, t, i18n.language, { deferred }).text;
        if (exclusiveFallback) text = `${text} · ${t('hifi.player.badgeSharedFallback')}`;
        if (!deferred) {
            rate = formatBadgeRate(path);
            depth = formatBadgeDepth(path);
        }
    } else if (route === 'external') {
        text = t('hifi.player.badgeExternal');
    } else {
        // Web 引擎：速率不归我们管（浏览器内部一律 float32 混音），位深照实写 32f。
        text = `${t('hifi.player.badgeWeb')} · ${t(web.transcode === 'transcoded' ? 'hifi.route.transcoded' : 'hifi.route.webEngine')}`;
        depth = web.active ? '32f' : '—';
    }

    const tier: HifiBadgeTier = !(path && route === 'hifi')
        ? (route === 'external' ? 'external' : 'web')
        : (deferred ? 'unknown' : badgeTierForVerdict(path.verdict));

    return (
        <SignalBadgeView
            spec={spec}
            tier={tier}
            rate={rate}
            depth={depth}
            text={text}
            isDaylight={isDaylight}
            disabled={disabled}
            verdict={path && route === 'hifi' ? (deferred ? 'pending' : path.verdict) : route}
            pending={deferred && route === 'hifi'}
            scale={scale}
        />
    );
};

type SignalProgressRowProps = {
    /** 这一行在胶囊网格里的位置。 */
    className: string;
    isDaylight?: boolean;
    disabled?: boolean;
    /** 牌子相对基准尺寸的缩放（展开/快捷为 1，紧凑为 0.85）。 */
    scale?: number;
    /** 进度条（两头的时间加中间的条）。 */
    children: React.ReactNode;
};

/**
 * 胶囊的进度行：进度条在前、定宽信号牌子在后。进度条至少留 10rem（两头时间共 88px，条本身至少 72px），
 * 牌子按 scale 等比缩放，所以状态变化时不会把进度条挤动。
 */
export const SignalProgressRow: React.FC<SignalProgressRowProps> = ({ className, isDaylight, disabled, scale = 1, children }) => (
    <div className={`${className} flex items-center gap-2`}>
        <div className="min-w-40 flex-1">{children}</div>
        <SignalBadge isDaylight={isDaylight} disabled={disabled} scale={scale} />
    </div>
);

/** 兼容旧名字：外部只有胶囊在用，行为已经统一到 SignalProgressRow。 */
export const HifiProgressRow = SignalProgressRow;

export const signalBadgeMetrics = (scale: number) => ({ width: badgeWidth(scale), height: badgeHeight(scale) });

export { SIGNAL_MARK_GUTTER, SignalBadge };
export default SignalBadge;
