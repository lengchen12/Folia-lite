import React from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTrackTitlePreview, type TrackNavSide } from '../../hooks/useTrackTitlePreview';
import { usePlayerChromeSettingsStore } from '../../stores/usePlayerChromeSettingsStore';
import { useSupportsFinePointer } from '../../hooks/useSupportsFinePointer';
// src/components/floating-player/TrackTitleNavigator.tsx

const PREVIEW_OPACITY = 0.55;

export interface TrackTitleNavigatorProps {
    title: string;
    /** 副标题：歌曲的备注行（艺人 · 专辑）。空字符串就不画，标题单独居中。 */
    subtitle?: string;
    /** 当前曲目的稳定身份；相邻两首同名时 title 不变，只能靠它识别换歌 */
    trackKey: string;
    prevTitle: string | null;
    nextTitle: string | null;
    /** 相邻曲目的备注行；预告时副标题跟着换，队伍两端时不用 */
    prevSubtitle?: string | null;
    nextSubtitle?: string | null;
    /** 当前曲目就在队列两端：预告改成「已经是第一首 / 最后一首」，副标题不再占位 */
    atQueueStart?: boolean;
    atQueueEnd?: boolean;
    canPrev: boolean;
    canNext: boolean;
    onPrev: () => void;
    onNext: () => void;
    prevLabel: string;
    nextLabel: string;
    color: string;
    isDaylight?: boolean;
    disabled?: boolean;
    /** 主标题右侧的音质徽标；只放当前层，预览另一首时不显示。 */
    titleBadge?: ReactNode;
}

/**
 * 浮动播放条的标题区：上一首/下一首箭头紧贴标题两侧（不再被推到两端），
 * 标题与备注排在同一行，备注字号更小、更淡，没备注时就不占位。
 * 指针靠近某一侧时标题淡出、半透明预览该方向的曲目标题，移开即还原。
 * 切歌后的确认窗口行为见 useTrackTitlePreview。
 *
 * 只有箭头按钮自身会触发切歌并阻止冒泡；标题区其余部分的点击照常冒泡给胶囊，
 * 保留「点击进度条导航到 player 页」的既有行为。
 */
const TrackTitleNavigator: React.FC<TrackTitleNavigatorProps> = ({
    title,
    subtitle,
    trackKey,
    prevTitle,
    nextTitle,
    prevSubtitle = null,
    nextSubtitle = null,
    atQueueStart = false,
    atQueueEnd = false,
    canPrev,
    canNext,
    onPrev,
    onNext,
    prevLabel,
    nextLabel,
    color,
    isDaylight = false,
    disabled = false,
    titleBadge,
}) => {
    const { t } = useTranslation();
    const prevEdgeNotice = atQueueStart ? t('player.queueEdgeFirst') : null;
    const nextEdgeNotice = atQueueEnd ? t('player.queueEdgeLast') : null;
    const {
        displayTitle,
        previewTitle,
        previewSide,
        previewIsEdge,
        shownPreview,
        enterSeq,
        slide,
        enterZone,
        leaveZone,
        beginSwitch,
    } = useTrackTitlePreview({
        title,
        trackKey,
        prevTitle,
        nextTitle,
        prevEdgeNotice,
        nextEdgeNotice,
        disabled,
    });
    // 主指针是触屏时没有悬停可言，箭头常显，等同开了“始终显示切歌按钮”（progress-bar v3）。
    const supportsFinePointer = useSupportsFinePointer();
    const alwaysShowArrows = usePlayerChromeSettingsStore(state => state.alwaysShowTrackSwitchButtons) || !supportsFinePointer;

    const isPreview = previewTitle !== null;
    // 副标题跟着预告走：指针停在左/右箭头上时，念的是那一侧曲目的备注。
    const currentSubtitle = (subtitle ?? '').trim();
    const prevSubtitleText = (prevSubtitle ?? '').trim();
    const nextSubtitleText = (nextSubtitle ?? '').trim();
    const previewSubtitleText = (previewSide === 'prev' ? prevSubtitleText : previewSide === 'next' ? nextSubtitleText : '').trim();
    const shownSubtitle = previewSide === null ? currentSubtitle : previewSubtitleText;
    // 两行结构：曲名一行、备注一行，整块固定宽度并垂直居中，所以箭头永远贴在同一个位置。
    // 宽度定死是这里唯一的稳定性来源——预告只换字，不换布局；备注那行永远占位（空时放不换行空格），高度也不变。
    const arrowClass = [
        'pointer-events-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
        'transition-opacity duration-200 hover:opacity-100!',
        alwaysShowArrows ? 'opacity-70' : 'opacity-0 group-hover/title:opacity-70',
        isDaylight ? 'hover:bg-black/10' : 'hover:bg-white/15',
    ].join(' ');
    const textClass = 'w-full truncate text-center text-sm font-bold';

    const renderArrow = (side: TrackNavSide) => {
        if (disabled || (side === 'prev' ? !canPrev : !canNext)) {
            // 占位保持标题不因缺一颗箭头而左右跳。
            return <span className="h-6 w-6 shrink-0" aria-hidden />;
        }

        const label = side === 'prev' ? prevLabel : nextLabel;
        const target = side === 'prev' ? (prevTitle ?? prevEdgeNotice) : (nextTitle ?? nextEdgeNotice);
        const Icon = side === 'prev' ? ChevronLeft : ChevronRight;

        return (
            <button
                type="button"
                aria-label={label}
                title={target || label}
                className={arrowClass}
                style={{ color }}
                // 手指没有悬停，预告改成按住：按下就预告那一侧的曲名，抬起（click）切歌，滑出箭头取消。
                // 触屏按下时浏览器会把指针隐式捕获到按钮上，先放掉，滑出去才会有 pointerleave、抬起也不再算点到按钮。
                onPointerDown={(e) => {
                    if (e.pointerType !== 'touch') return;
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                    enterZone(side);
                }}
                onPointerLeave={(e) => {
                    if (e.pointerType === 'touch') leaveZone();
                }}
                onPointerCancel={(e) => {
                    if (e.pointerType === 'touch') leaveZone();
                }}
                onClick={(e) => {
                    // 必须拦住冒泡：胶囊自身的 onClick 会导航到 player 页
                    e.stopPropagation();
                    beginSwitch(side);
                    (side === 'prev' ? onPrev : onNext)();
                }}
            >
                <Icon size={16} strokeWidth={2.4} />
            </button>
        );
    };

    return (
        <div className="group/title flex min-w-0 max-w-full select-none items-center justify-center gap-1">
            {/* 箭头贴着标题：感应区就是箭头本身的盒子，指针靠近即刻预告。
                只认鼠标和笔：手指点完后浏览器补发的 mouseenter 会让预告一直挂着，手指的预告走箭头上的按住。 */}
            <div
                className="flex shrink-0 items-center"
                onPointerEnter={(e) => { if (e.pointerType !== 'touch') enterZone('prev'); }}
                onPointerLeave={(e) => { if (e.pointerType !== 'touch') leaveZone(); }}
            >
                {renderArrow('prev')}
            </div>

            {/* 两行文字块：曲名在上、备注在下，垂直居中；宽度定值，长标题与长备注各自截断，
                但不改变块宽，所以两个箭头不会被推来推去。 */}
            <div
                className="pointer-events-none flex min-w-0 flex-col items-center justify-center overflow-hidden"
                style={{ width: 'min(340px, max(150px, 40%))' }}
            >
                {/* 曲名：当前层与预告层同位叠放，箭头悬停时前者淡出、后者以半透明顶上来 */}
                <div className="relative h-5 w-full overflow-hidden">
                    <AnimatePresence initial={false} mode="sync">
                        <motion.div
                            key={enterSeq}
                            className="absolute inset-0 flex items-center justify-center"
                            initial={{ opacity: 0, x: slide }}
                            animate={{ opacity: isPreview ? 0 : 1, x: 0 }}
                            exit={{ opacity: 0, x: -slide }}
                            transition={{ duration: 0.22, ease: 'easeOut' }}
                        >
                            {!isPreview && titleBadge ? (
                                <span className="flex w-full min-w-0 max-w-full items-center justify-center gap-1">
                                    <span className="min-w-0 flex-1 truncate text-center text-sm font-bold" style={{ color }}>
                                        {displayTitle}
                                    </span>
                                    {titleBadge}
                                </span>
                            ) : (
                                <span className={textClass} style={{ color }}>{displayTitle}</span>
                            )}
                        </motion.div>
                    </AnimatePresence>

                    <div
                        aria-hidden
                        className="absolute inset-0 flex items-center justify-center transition-opacity duration-200"
                        style={{ opacity: isPreview ? PREVIEW_OPACITY : 0 }}
                    >
                        <span className={textClass} style={{ color }}>{shownPreview}</span>
                    </div>
                </div>

                {/* 备注：小一号、更淡。队首/队尾告示占的是曲名那一行，这里压到 0 但保留行高。 */}
                <span
                    className="w-full truncate text-center text-[11px] leading-[15px]"
                    style={{ color, opacity: previewIsEdge ? 0 : 0.55 }}
                    // title 留着给组件测定位（`span[title]`），文字层不发指针事件所以不会冒系统气泡。
                    title={shownSubtitle || currentSubtitle || undefined}
                    aria-hidden={previewIsEdge || undefined}
                >
                    {shownSubtitle || '\u00A0'}
                </span>
            </div>

            <div
                className="flex shrink-0 items-center"
                onPointerEnter={(e) => { if (e.pointerType !== 'touch') enterZone('next'); }}
                onPointerLeave={(e) => { if (e.pointerType !== 'touch') leaveZone(); }}
            >
                {renderArrow('next')}
            </div>
        </div>
    );
};

export default TrackTitleNavigator;
