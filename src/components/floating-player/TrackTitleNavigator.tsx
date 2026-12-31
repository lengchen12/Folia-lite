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
    /** 随机播放：悬停切歌箭头时预览「随机」，不预告相邻曲名。 */
    shuffle?: boolean;
}

/**
 * 浮动播放条的标题区：上一首/下一首箭头紧贴标题两侧（不再被推到两端），
 * 标题按内容宽度伸展（尽量不截断），备注另占一行、独立于标题宽度。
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
    shuffle = false,
}) => {
    const { t } = useTranslation();
    const prevEdgeNotice = atQueueStart ? t('player.queueEdgeFirst') : null;
    const nextEdgeNotice = atQueueEnd ? t('player.queueEdgeLast') : null;
    const shufflePreview = shuffle ? t('player.randomPreview') : null;
    const {
        displayTitle,
        previewTitle,
        previewSide,
        previewIsEdge,
        previewHidesSubtitle,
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
        shufflePreview,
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
    const shownSubtitle = previewHidesSubtitle ? '' : previewSide === null ? currentSubtitle : previewSubtitleText;
    // 标题行与备注行分开：箭头只贴着主标题的宽度，主标题由不可见的内容撑开，
    // 尽量不截断；备注可占满可用宽度，与标题宽度无关。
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
        const target = shufflePreview ?? (side === 'prev' ? (prevTitle ?? prevEdgeNotice) : (nextTitle ?? nextEdgeNotice));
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
        <div className="group/title flex w-full min-w-0 max-w-full select-none flex-col items-center">
            {/* 上一首 / 下一首箭头贴在主标题两侧：主标题按内容宽度伸展，箭头跟着它走。 */}
            <div className="flex min-w-0 max-w-full items-center justify-center gap-1">
                {/* 箭头贴着标题：感应区就是箭头本身的盒子，指针靠近即刻预告。
                    只认鼠标和笔：手指点完后浏览器补发的 mouseenter 会让预告一直挂着，手指的预告走箭头上的按住。 */}
                <div
                    className="flex shrink-0 items-center"
                    data-nav-zone="prev"
                    onPointerEnter={(e) => { if (e.pointerType !== 'touch') enterZone('prev'); }}
                    onPointerLeave={(e) => { if (e.pointerType !== 'touch') leaveZone(); }}
                >
                    {renderArrow('prev')}
                </div>

                {/* 曲名：不可见的 sizer 只用来撑出当前标题（含徽标）与边缘/随机告示的宽度，
                    当前层与预览层绝对定位同位叠放；宽度随可用空间收缩，超长时才会截断。 */}
                <div
                    className="relative grid h-5 min-w-0 max-w-full items-center justify-center overflow-hidden"
                    style={{ gridTemplateColumns: 'minmax(0, max-content)' }}
                >
                    <span
                        aria-hidden
                        className="invisible col-start-1 row-start-1 inline-flex min-w-0 items-center justify-center gap-1 whitespace-nowrap"
                    >
                        <span>{displayTitle}</span>
                        {titleBadge}
                    </span>
                    {prevEdgeNotice ? (
                        <span aria-hidden className="invisible col-start-1 row-start-1 whitespace-nowrap">{prevEdgeNotice}</span>
                    ) : null}
                    {nextEdgeNotice ? (
                        <span aria-hidden className="invisible col-start-1 row-start-1 whitespace-nowrap">{nextEdgeNotice}</span>
                    ) : null}
                    {shufflePreview ? (
                        <span aria-hidden className="invisible col-start-1 row-start-1 whitespace-nowrap">{shufflePreview}</span>
                    ) : null}

                    {/* 当前层与预告层同位叠放，箭头悬停时前者淡出、后者以半透明顶上来 */}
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

                <div
                    className="flex shrink-0 items-center"
                    data-nav-zone="next"
                    onPointerEnter={(e) => { if (e.pointerType !== 'touch') enterZone('next'); }}
                    onPointerLeave={(e) => { if (e.pointerType !== 'touch') leaveZone(); }}
                >
                    {renderArrow('next')}
                </div>
            </div>

            {/* 备注独占一行，宽度跟随可用空间：小一号、更淡。队首/队尾或随机告示占的是曲名那一行，
                这里压到 0 但保留行高，避免布局抖动。 */}
            <span
                className="w-full max-w-full truncate text-center text-[11px] leading-[15px]"
                style={{ color, opacity: previewHidesSubtitle ? 0 : 0.55 }}
                // title 留着给组件测定位（`span[title]`），文字层不发指针事件所以不会冒系统气泡。
                title={shownSubtitle || currentSubtitle || undefined}
                aria-hidden={previewHidesSubtitle || undefined}
            >
                {shownSubtitle || '\u00A0'}
            </span>
        </div>
    );
};

export default TrackTitleNavigator;
