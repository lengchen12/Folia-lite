import React from 'react';
import { useTranslation } from 'react-i18next';
import type { MotionValue } from 'framer-motion';
import { Pause, Play } from 'lucide-react';
import ProgressBar from '../../ProgressBar';
import { PlayerState } from '../../../types';
import { isShuffleMode } from '../../../player/sequencing';
import { formatPlaybackSongTitle } from '../../../utils/playbackSongMeta';
import TrackTitleNavigator from '../TrackTitleNavigator';
import CapsuleSlotBar from '../CapsuleSlotBar';
import { SignalProgressRow } from '../../hifi/HifiBadge';
import type { PlayerControlSlotContext } from '../playerControlSlotActions';
import type { PlayerControlSlots } from '../../../types/playerControlSlots';
import type { TrackNavigation } from '../../FloatingPlayerControls';
import type { WallLocateAction } from '../../../stores/useBottomDockStore';
import type { NowPlayingToastSong } from '../../app/overlays/NowPlayingToast';
import type { AudioQualityInfo } from '../../../utils/audioQuality';
import QualityBadge from '../../shared/QualityBadge';
import {
    CompactCollapsedView,
    CompactCover,
    CompactExpandedView,
    type CompactCapsuleCard,
    type CompactCapsuleInfo,
    type CompactCapsuleMeta,
} from './CompactCapsuleViews';

// src/components/floating-player/compact/CompactCapsuleContent.tsx
// 紧凑档胶囊里的内容：把宽屏胶囊用的那批零件（ProgressBar、TrackTitleNavigator、槽位按钮、快捷操作、HiFi 进度行）
// 交给 CompactCapsuleViews 排成收起和展开两种样子。FloatingPlayerControls 只决定用哪一种。

type CompactCapsuleContentProps = {
    expanded: boolean;
    info: CompactCapsuleInfo | null;
    card: CompactCapsuleCard | null;
    /** 卡片此刻展示的那首（预告时是下一首）。 */
    cardSong: NowPlayingToastSong | null;
    locate: WallLocateAction | null;
    hasCompanion: boolean;
    currentSong: { name: string; comment?: string | null; artists?: ReadonlyArray<{ name: string }>; album?: { name: string } | null } | null;
    playerState: PlayerState;
    currentTime: MotionValue<number>;
    duration: number;
    canTogglePlay: boolean;
    onSeek: (time: number) => void;
    onTogglePlay: () => void;
    noTrackText: string;
    primaryColor: string;
    secondaryColor: string;
    trackColor: string;
    isDaylight: boolean;
    controlsDisabled: boolean;
    trackNavigation: TrackNavigation | null;
    currentQuality?: AudioQualityInfo | null;
    slots: PlayerControlSlots;
    slotContext: PlayerControlSlotContext;
    onCustomizeSlot: (index: number, anchorRect: DOMRect) => void;
    /** 快捷操作那一行：null 是不出，touch 是手指点出来的（44px 一格）。 */
    quick: { touch: boolean; limit: number; } | null;
};

const CompactCapsuleContent: React.FC<CompactCapsuleContentProps> = ({
    expanded,
    info,
    card,
    cardSong,
    locate,
    hasCompanion,
    currentSong,
    playerState,
    currentTime,
    duration,
    canTogglePlay,
    onSeek,
    onTogglePlay,
    noTrackText,
    primaryColor,
    secondaryColor,
    trackColor,
    isDaylight,
    controlsDisabled,
    trackNavigation,
    currentQuality = null,
    slots,
    slotContext,
    onCustomizeSlot,
    quick,
}) => {
    const { t } = useTranslation();
    const isPlaying = playerState === PlayerState.PLAYING;

    // 收起和展开各画一颗播放键，但大小、位置完全一样（都在最下一行的右端），换形态时看不出换过，不滑也不闪。
    const playButton = (size: 'sm' | 'lg') => (
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation();
                onTogglePlay();
            }}
            disabled={!canTogglePlay || controlsDisabled}
            aria-label={isPlaying ? t('player.pause') : t('player.play')}
            title={isPlaying ? t('player.pause') : t('player.play')}
            className={`flex shrink-0 items-center justify-center rounded-full border-none shadow-lg transition-transform ${size === 'lg' ? 'h-12 w-12' : 'h-10 w-10'} ${controlsDisabled ? 'cursor-not-allowed opacity-45' : 'hover:scale-105'}`}
            style={{ backgroundColor: primaryColor, color: 'var(--bg-color)' }}
        >
            {isPlaying
                ? <Pause size={size === 'lg' ? 20 : 17} fill="currentColor" />
                : <Play size={size === 'lg' ? 20 : 17} fill="currentColor" className="ml-0.5" />}
        </button>
    );

    const progressBar = (variant: 'line' | 'full', collapsed: boolean) => (
        <ProgressBar
            currentTime={currentTime}
            duration={duration}
            onSeek={onSeek}
            primaryColor={primaryColor}
            secondaryColor={secondaryColor}
            trackColor={trackColor}
            disabled={controlsDisabled}
            collapsed={collapsed}
            variant={variant === 'line' ? 'line' : 'default'}
        />
    );

    // 卡片在场（不是“不显示”）时胶囊里有封面；墙上封面就是定位按钮。卡片不显示、墙上又要能定位时只画定位按钮。
    const locateOnly = locate ? <CompactCover coverUrl={null} isDaylight={isDaylight} locate={locate} locateOnly /> : null;
    const cover = card !== null && card.mode !== 'never' && cardSong !== null
        ? (
            <CompactCover
                coverUrl={cardSong.coverUrl}
                isDaylight={isDaylight}
                locate={locate}
                onActivate={card.onActivate}
                activateLabel={card.activateLabel}
            />
        )
        : locateOnly;

    if (!expanded) {
        return (
            <CompactCollapsedView
                info={info}
                cover={cover}
                // 进度态（卡片限时退场或不显示）在墙上也要能定位：左端留一颗定位按钮。
                progressLeading={info ? null : locateOnly}
                renderProgress={variant => progressBar(variant, true)}
                playButton={playButton('sm')}
                hasCompanion={hasCompanion}
                primaryColor={primaryColor}
            />
        );
    }

    // 封面旁边的字跟着封面走：卡片不在场（没有封面）就不写。预告时封面是下一首的，字也写下一首，带“接下来播放”小标。
    const isNextUp = card !== null && card.isNextUp && card.nextUp !== null;
    const qualityBadge = currentQuality && currentQuality.tier !== 'unknown' && !isNextUp
        ? <QualityBadge tier={currentQuality.tier} spec={currentQuality.spec} size="xs" isDaylight={isDaylight} hideUnknown />
        : null;
    const displayTitle = formatPlaybackSongTitle(currentSong, noTrackText);
    const subtitle = (currentSong?.comment ?? '').trim();
    const shuffle = isShuffleMode(slotContext.playMode);
    const titleRow = trackNavigation ? (
        <TrackTitleNavigator
            title={displayTitle}
            subtitle={subtitle || undefined}
            trackKey={trackNavigation.currentTrackKey}
            prevTitle={trackNavigation.prevTitle}
            nextTitle={trackNavigation.nextTitle}
            prevSubtitle={trackNavigation.prevSubtitle}
            nextSubtitle={trackNavigation.nextSubtitle}
            atQueueStart={trackNavigation.atQueueStart}
            atQueueEnd={trackNavigation.atQueueEnd}
            canPrev={trackNavigation.canPrev}
            canNext={trackNavigation.canNext}
            onPrev={trackNavigation.onPrev}
            onNext={trackNavigation.onNext}
            prevLabel={trackNavigation.prevLabel}
            nextLabel={trackNavigation.nextLabel}
            color={primaryColor}
            isDaylight={isDaylight}
            disabled={controlsDisabled}
            titleBadge={qualityBadge}
            shuffle={shuffle}
        />
    ) : (
        <div className="flex min-w-0 flex-col items-center" style={{ color: primaryColor }}>
            <div className="flex min-w-0 max-w-full items-center justify-center gap-1">
                {qualityBadge ? (
                    <>
                        <span className="min-w-0 truncate text-center text-sm font-bold select-none">{displayTitle}</span>
                        {qualityBadge}
                    </>
                ) : (
                    <span className="min-w-0 truncate text-center text-sm font-bold select-none">{displayTitle}</span>
                )}
            </div>
            {subtitle ? (
                <span className="max-w-full truncate text-center text-[11px] leading-[15px] opacity-55 select-none" title={subtitle}>
                    {subtitle}
                </span>
            ) : null}
        </div>
    );
    const meta: CompactCapsuleMeta | null = card !== null && card.mode !== 'never' && cardSong !== null
        ? isNextUp
            ? { label: t('ui.stageTrackPillNext'), primary: cardSong.title, secondary: cardSong.artist }
            : cardSong.artist
                ? { label: null, primary: cardSong.artist, secondary: cardSong.album ?? null }
                : { label: null, primary: cardSong.album ?? null, secondary: null }
        : null;
    // 紧凑档也在行尾挂信号牌子：三种引擎都画，宽度定死。
    const progressRow = (
        <SignalProgressRow className="w-full" isDaylight={isDaylight} disabled={controlsDisabled} scale={0.85}>
            {progressBar('full', false)}
        </SignalProgressRow>
    );

    return (
        <CompactExpandedView
            quickRow={quick ? (
                <CapsuleSlotBar
                    slots={slots}
                    context={slotContext}
                    primaryColor={primaryColor}
                    isDaylight={isDaylight}
                    touch={quick.touch}
                    limit={quick.limit}
                    controlsDisabled={controlsDisabled}
                    onCustomizeSlot={onCustomizeSlot}
                />
            ) : null}
            titleRow={titleRow}
            progressRow={progressRow}
            cover={cover}
            meta={meta}
            primaryColor={primaryColor}
            playButton={playButton('sm')}
            hasCompanion={hasCompanion}
        />
    );
};

export default CompactCapsuleContent;
