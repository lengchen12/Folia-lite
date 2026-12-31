import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { Command } from 'lucide-react';
import { type MotionValue } from 'framer-motion';
import ProgressBar from './ProgressBar';
import { PlayerState, type LyricData, type Theme } from '../types';
import TrackTitleNavigator from './floating-player/TrackTitleNavigator';
import PlayerBottomBarPositioner from './floating-player/PlayerBottomBarPositioner';
import PlayerControlSlotPicker from './floating-player/PlayerControlSlotPicker';
import PlayerControlSlotSuggestion from './floating-player/PlayerControlSlotSuggestion';
import CapsuleSlotBar, { useCapsuleSlotBarDwell } from './floating-player/CapsuleSlotBar';
import CapsuleTitleSlots from './floating-player/CapsuleTitleSlots';
import CapsuleVolumeBar from './floating-player/CapsuleVolumeBar';
import StemMixerPanel from './floating-player/StemMixerPanel';
import AudioWorkspacePanel from './audio-workspace/AudioWorkspacePanel';
import LyricsWorkspacePanel from './lyrics-workspace/LyricsWorkspacePanel';
import LyricsWorkspaceHubPanel from './lyrics-workspace/LyricsWorkspaceHubPanel';
import LyricsBatchExportPanel from './lyrics-workspace/LyricsBatchExportPanel';
import LyricsAmllSourcePanel from './lyrics-workspace/LyricsAmllSourcePanel';
import MetadataWorkspacePanel from './metadata-workspace/MetadataWorkspacePanel';
import { openAudioWorkspace } from '../stores/useAudioWorkspaceStore';
import {
    CAPSULE_COLLAPSE_DELAY_MS,
    CAPSULE_COVER_LAYOUT_ID,
    CAPSULE_EXPAND_DELAY_MS,
    CAPSULE_RADIUS_PX,
    CapsuleCoverButton,
    CapsuleGlass,
    CapsuleRest,
} from './floating-player/capsule';
import { usePlayerControlSlotCustomization } from './floating-player/usePlayerControlSlotCustomization';
import { usePlayerBottomBarBottomPx } from '../hooks/usePlayerBottomBarBottomPx';
import { playerBottomBarLiveOffset } from '../stores/motionSignals';
import { usePlayerBottomBarLayoutStore } from '../stores/usePlayerBottomBarLayoutStore';
import { usePlayerChromeSettingsStore } from '../stores/usePlayerChromeSettingsStore';
import { openSettings } from '../stores/useSettingsModalStore';
import { PLAYER_BOTTOM_BAR_BASE_OFFSET_PX, clampPlayerBottomBarOffset, resolvePlayerBottomBarMaxOffset } from '../utils/playerBottomBarLayout';
import type { PlayerControlSlotContext } from './floating-player/playerControlSlotActions';
import { usePlayerOverlayObstacle } from '../hooks/usePlayerOverlayLayout';
import { useSupportsFinePointer } from '../hooks/useSupportsFinePointer';
import { resolvePlayerCapsuleNavigationTarget } from '../hooks/useAppNavigation';
import { useCapsulePaletteStore } from '../stores/useCapsulePaletteStore';
import { openCommandPalette, setPanelTab, setIsPanelOpen, useAppViewStore } from '../stores/useAppViewStore';
import { usePlaybackEntryViewStore } from '../stores/usePlaybackEntryViewStore';
import { usePlaybackStore } from '../stores/usePlaybackStore';
import { isShuffleMode, type PlayMode } from '../player/sequencing';
import { SignalBadge, SignalProgressRow } from './hifi/HifiBadge';
import type { AudioQualityInfo } from '../utils/audioQuality';
import QualityBadge from './shared/QualityBadge';
import { formatPlaybackSongTitle, joinPlaybackSongTitle } from '../utils/playbackSongMeta';

// 牌子在四种形态里的缩放：展开/快捷 1，紧凑胶囊 0.85，收起细条 0.72（细条只有 32px 高）。
const COMPACT_BADGE_SCALE = 0.85;
const REST_BADGE_SCALE = 0.72;
import { prepareHifiSeek } from './hifi/hifiRouteTransport';
import { useAutomixProgress } from './floating-player/chrome/useCapsuleChrome';
import { selectWallLocate, useBottomDockStore, type DockCapsuleState } from '../stores/useBottomDockStore';
import { useLyricsStatusStore } from '../stores/useLyricsStatusStore';
import LyricsStatusBadge from './ui/LyricsStatusBadge';
import { CAPSULE_TIMING } from './floating-player/capsuleTiming';
import { resolveCapsuleMode } from './floating-player/resolveCapsuleMode';
import { resolveCapsuleVisibility } from './floating-player/capsuleVisibility';
import { COMPACT_CAPSULE_BASE_BOTTOM_PX } from '../utils/playerBottomBarLayout';
import { PLAYER_CONTROL_SLOT_COUNT, type PlayerControlSlots, type PlayerControlTitleSlots } from '../types/playerControlSlots';
import {
    COMPACT_CAPSULE_RADIUS_PX,
    CompactCapsuleBorder,
    type CompactCapsuleCard,
    type CompactCapsuleInfo,
} from './floating-player/compact/CompactCapsuleViews';
import CompactCapsuleContent from './floating-player/compact/CompactCapsuleContent';
import { useTransitionBorderCue } from './app/overlays/now-playing-toast/useTransitionBorderCue';
import type { NowPlayingToastSong } from './app/overlays/NowPlayingToast';
import { useTrackEndCountdownStore } from './app/overlays/now-playing-toast/trackEndCountdownStore';
import './floating-player/bottomDock.css';

export interface TrackNavigation {
    /** 当前曲目的稳定身份，用于识别「确实换歌了」；相邻两首同名时标题字符串不变，不能拿标题判断 */
    currentTrackKey: string;
    onPrev: () => void;
    onNext: () => void;
    canPrev: boolean;
    canNext: boolean;
    prevTitle: string | null;
    nextTitle: string | null;
    /** 相邻曲目的备注行；预告时副标题跟着换，不再挂着当前这首歌的备注 */
    prevSubtitle: string | null;
    nextSubtitle: string | null;
    /** 当前曲目就在队列两端：标题区的预告改为「已经是第一首 / 最后一首」，而不是报出另一端 */
    atQueueStart: boolean;
    atQueueEnd: boolean;
    prevLabel: string;
    nextLabel: string;
}

const CONTROL_LAYOUT_SPRING = {
    type: 'spring' as const,
    stiffness: 280,
    damping: 24,
};
/** 紧凑档：布局照常跟踪，但不做补间，换形态的样子交给 bottomDock.css 的 clip-path。 */
const INSTANT_LAYOUT = { duration: 0 };

/** 紧凑档收起的那一下：展开的内容再画这么久，clip-path 往下收完再换成收起的样子（bottomDock.css 同一个时长）。 */
const COMPACT_CLOSE_MS = 280;
/** 展开/收起的迟滞：和胶囊皮同一套口径（capsuleMetrics），这里不再另写字面量。 */
const HOVER_EXPAND_DELAY_MS = CAPSULE_EXPAND_DELAY_MS;
const HOVER_COLLAPSE_DELAY_MS = CAPSULE_COLLAPSE_DELAY_MS;
/**
 * 紧凑档的悬停稍慢一点：胶囊在窄窗口里占满底边，指针路过就展开、一离开就收，一闪一闪很毛糙。
 * 进来多等一下，离开多留一会儿（也给指针挪到挂在右端的按钮上留出余地）。
 */
const COMPACT_HOVER_EXPAND_DELAY_MS = 70;
const COMPACT_HOVER_COLLAPSE_DELAY_MS = 180;
const HOVER_HITBOX_BOTTOM_BUFFER_PX = 32;
/** 手指浮出的那排命令（连同它撑开的胶囊）这么久没碰就收起。 */
const TOUCH_REVEAL_MS = 4000;
/** 手指按下到抬起挪得比这少才算点了一下胶囊，多了是在拖进度条。 */
const TOUCH_TAP_SLOP_PX = 10;
/** 手指点出那排之后，这么久内补发的那一下 click 不算数（见 swallowStrayClick）。 */
const TOUCH_STRAY_CLICK_MS = 400;
/** 鼠标或手指按下到 click 挪得比这多，是拖（多半在拖进度条、拖偏了几像素），不算点胶囊。 */
const CLICK_DRAG_SLOP_PX = 10;
/**
 * 进度条的轨道（ProgressBar 的 progress.track，拖动用的 range 就在里面）。
 * 收起态胶囊那条 range 不算：它是 20px 的热区带，普通点击也压在上面（#1056 见
 * test/component/playerBottomBar.spec.ts），一律当成按轨道会把「点胶囊开面板」吞掉。
 */
const isOnSeekTrack = (target: EventTarget | null): boolean => (
    target instanceof Element && target.closest('[data-folium-part="progress.track"]') !== null
);

/**
 * 槽位上下文里由 App 提供的部分。循环模式、歌词时间轴和上一首/下一首的可用性
 * 胶囊自己已经有了，不让调用方重复传一遍。
 */
export type SlotContextFromApp = Omit<
    PlayerControlSlotContext,
    'playMode' | 'onToggleLoop' | 'canPrev' | 'canNext' | 'onPrev' | 'onNext'
>;

interface FloatingPlayerControlsProps {
    currentSong: {
        name: string;
        artists?: ReadonlyArray<{ name: string }>;
        album?: { name: string } | null;
        comment?: string;
    } | null;
    playerState: PlayerState;
    currentTime: MotionValue<number>;
    lyricCurrentTime?: MotionValue<number>;
    duration: number;
    loopMode: 'off' | 'all' | 'one';
    /** The five-way playback mode the mode slot draws itself from. */
    playMode: PlayMode;
    currentView: 'home' | 'player' | 'lattice';
    audioSrc: string | null;
    canTogglePlay?: boolean;
    lyrics: LyricData | null;
    onSeek: (time: number) => void;
    onTogglePlay: () => void;
    onToggleLoop: () => void;
    onNavigateToPlayer: () => void;

    noTrackText?: string;
    primaryColor?: string;
    secondaryColor?: string;
    theme?: Theme;
    isDaylight: boolean;
    isHidden?: boolean;
    hideControlBar?: boolean;
    controlsDisabled?: boolean;
    trackNavigation?: TrackNavigation | null;
    /** 右侧 6 个用户槽位放什么，顺序即显示顺序。 */
    slots: PlayerControlSlots;
    /** 展开胶囊里歌名右侧那两颗。 */
    titleSlots: PlayerControlTitleSlots;
    /** 槽位共用的播放上下文里，胶囊自己能提供的那几项在内部补齐。 */
    slotContext: SlotContextFromApp;
    /** 提交定位结果；由 App 写回持久化设置。 */
    onCommitBottomBarOffset: (offsetPx: number) => void;
    /**
     * 紧凑档（窗口窄于 960）要显示的那一行字。应用内那张正在播放卡片已经退场（M2-13），
     * 胶囊自己画歌名、歌手和封面，不再由卡片喂数据。
     */
    songLine?: { title: string; artist: string | null; album: string | null; } | null;
    /** 下一首预告（automix 交接或曲末倒计时），紧凑档的封面和字跟着它换。 */
    nextUp?: NowPlayingToastSong | null;
    /** 预览态：标题带上「接下来播放」。 */
    isNextUp?: boolean;
    /** 当前本地曲目的音质档位与规格；非本地曲、未知档不画徽标。 */
    currentQuality?: AudioQualityInfo | null;
    /** 当前曲目封面：收起态那颗珠子和展开态的 48 封面都用它。 */
    coverUrl?: string | null;
    /**
     * 胶囊上按音量键弹出来的那条小滑杆。它和播放页面板里那条滑杆是同一份音量：
     * 预览与写回都用 App 交给面板的那三个回调，不在这里另开一份状态。
     */
    volume?: number;
    isMuted?: boolean;
    onVolumePreview?: (volume: number) => void;
    onVolumeChange?: (volume: number) => void;
    onToggleMute?: () => void;
}

/**
 * 紧凑档的槽位条最多放几格（不算命令面板那一颗）：按胶囊此刻能有的宽度（窗口宽减两侧 12、最宽 520，再减内边距）
 * 和按钮大小（手指 44、鼠标 32，各带 2px 间隔）算。只在这一行出现时按窗口宽度算一次，不量元素。
 * 放不下的格子不是消失了：设置页照样能改，宽屏上照样显示。
 */
const resolveCompactSlotLimit = (touch: boolean): number => {
    if (typeof window === 'undefined') return PLAYER_CONTROL_SLOT_COUNT;
    const inner = Math.min(window.innerWidth - 24, 520) - 16;
    const button = (touch ? 44 : 32) + 2;
    return Math.max(2, Math.min(PLAYER_CONTROL_SLOT_COUNT, Math.floor((inner - button - 8) / button)));
};


const FloatingPlayerControls: React.FC<FloatingPlayerControlsProps> = ({
    currentSong,
    playerState,
    currentTime,
    lyricCurrentTime,
    duration,
    playMode,
    currentView,
    canTogglePlay = false,
    onSeek,
    onTogglePlay,
    onToggleLoop,
    onNavigateToPlayer,

    noTrackText = 'No Track',
    primaryColor = 'var(--text-primary)',
    secondaryColor = 'var(--text-secondary)',
    theme,
    isDaylight,
    isHidden: isChromeHidden = false,
    hideControlBar = false,
    controlsDisabled = false,
    trackNavigation = null,
    slots,
    titleSlots,
    slotContext,
    onCommitBottomBarOffset,
    songLine = null,
    nextUp = null,
    isNextUp = false,
    currentQuality = null,
    coverUrl = null,
    volume = 1,
    isMuted = false,
    onVolumePreview,
    onVolumeChange,
    onToggleMute,
}) => {
    const { t } = useTranslation();
    // 紧凑档（progress-bar v3）：卡片收进胶囊左端，面板按钮或墙工具按钮挂到右端（它们各自登记成“挂件”）。
    const isCompact = useBottomDockStore(state => state.layout === 'compact');
    const companionCount = useBottomDockStore(state => Object.keys(state.companions).length);
    const companionHovered = useBottomDockStore(state => state.companionHovered);
    const isCompanionOpen = useBottomDockStore(state => Object.keys(state.openCompanions).length > 0);
    const wallLocate = useBottomDockStore(selectWallLocate);
    const hasCompanion = isCompact && companionCount > 0;
    // 首页上没有挂件（网格集合页右下角是它自己的按钮）时胶囊照旧让出两边，底距也照旧。
    // Which wall is up decides what a click on the bar means; the view alone does not say it.
    const isCompactWide = isCompact && (currentView !== 'home' || hasCompanion);
    const capsuleBaseBottomPx = isCompactWide ? COMPACT_CAPSULE_BASE_BOTTOM_PX : PLAYER_BOTTOM_BAR_BASE_OFFSET_PX;
    // 挂件的面板开着：胶囊不再悬停展开，两块玻璃不叠在一起。
    const isHoverSuppressed = isCompact && isCompanionOpen;
    const slotCustomization = usePlayerControlSlotCustomization(slots);
    // 标题旁那两颗是另一份数据，但走同一个 hook 与同一个 picker：右键哪颗改哪颗。
    // 写入口必须显式给：hook 默认写的是六格那份存档，给错键就是「设了又还原」。
    const setTitleSlot = usePlayerChromeSettingsStore(state => state.handleSetPlayerControlTitleSlot);
    const titleSlotCustomization = usePlayerControlSlotCustomization(titleSlots, { setSlot: setTitleSlot });
    const { slotPicker, closeSlotPicker, slotSuggestion } = slotCustomization;
    const { slotPicker: titleSlotPicker, closeSlotPicker: closeTitleSlotPicker } = titleSlotCustomization;
    // 面板正以胶囊为外壳开着：胶囊自己淡出，免得两个叠在一起。
    const isMorphedIntoPalette = useCapsulePaletteStore(state => state.isMorphed);
    // 过渡预览要画在胶囊外沿上，而面板开着时 chrome 会隐藏胶囊——所以 cue 活着的时候算「有浮层」，
    // 让胶囊留着。这正是预览的意义：看得见才算演示过。
    const transitionCue = useTransitionBorderCue();
    // 「胶囊为什么看不见 / 节点该不该存在 / 现在看得见吗」只由这一处回答（见 capsuleVisibility.ts）。
    // 槽位浮层开着时 chrome 的自动隐藏要压住：那排浮层贴着胶囊，胶囊跟着淡出就悬空了。
    const capsuleVisibility = resolveCapsuleVisibility({
        controlBarHidden: hideControlBar,
        chromeHidden: isChromeHidden,
        inPalette: isMorphedIntoPalette,
        overlayOpen: slotPicker !== null || titleSlotPicker !== null || transitionCue !== null,
    });
    const isHidden = capsuleVisibility.reason === 'chrome';
    const isCapsuleVisible = capsuleVisibility.visible;
    const isCapsuleMounted = capsuleVisibility.mounted;
    // 遮挡登记只认「看不见但还挂着」这一档：palette 形态也要留着（它正被人量尺寸）。
    const { ref: layoutRef, invalidate: invalidateLayout } = usePlayerOverlayObstacle('player-controls', 'playback', isCapsuleMounted && !isHidden);
    // 命令面板从胶囊原地长出来时要量它，所以胶囊节点除了交给遮挡登记，也留一份自己的。
    const capsuleElementRef = useRef<HTMLDivElement | null>(null);
    const capsuleRef = useCallback((element: HTMLDivElement | null) => {
        layoutRef(element);
        capsuleElementRef.current = element;
    }, [layoutRef]);
    // 刚从命令面板交还回来的那一次渲染：淡入要快，才能接上面板最后那点淡出。
    // 动画只在开始时读一次 transition，所以只要翻转的那一次渲染判断对就够了。
    const wasMorphedRef = useRef(false);
    const morphJustEnded = wasMorphedRef.current && !isMorphedIntoPalette;
    useEffect(() => {
        wasMorphedRef.current = isMorphedIntoPalette;
    }, [isMorphedIntoPalette]);
    // const isDaylight = theme?.name === 'Daylight Default'; // Deprecated, passed as prop
    // 胶囊自己的描边和投影；换按钮的浮层、上方的浮动命令照这个底色做成 capsuleGlass，边沿另用面板那条线。
    const glassBgExpanded = isDaylight ? 'bg-white/60 border border-white/20 shadow-xl' : 'bg-black/40 border border-white/5';
    const trackColor = isDaylight ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.1)';
    const [isHovered, setIsHovered] = useState(false);
    // 最近一次进入悬停区的是不是手指。只在进入和按下时写、值不变就不更新，不跟指针移动。
    const [isTouchHover, setIsTouchHover] = useState(false);
    // 手指没有悬停：播放页上点开胶囊、或者一暂停，上方那排命令就直接浮出，连同撑开的胶囊
    // TOUCH_REVEAL_MS 没碰就一起收起；点胶囊以外的地方立刻收。
    const [isTouchRevealed, setIsTouchRevealed] = useState(false);
    const touchRevealTimerRef = useRef<number | null>(null);
    // 悬停区：胶囊和浮在它上方的那两样。在这里面按下算「还在用」，在外面按下就收。
    const hoverAreaRef = useRef<HTMLDivElement | null>(null);
    const stopTouchRevealTimer = useCallback(() => {
        if (touchRevealTimerRef.current !== null) {
            window.clearTimeout(touchRevealTimerRef.current);
            touchRevealTimerRef.current = null;
        }
    }, []);
    const startTouchRevealTimer = useCallback(() => {
        stopTouchRevealTimer();
        touchRevealTimerRef.current = window.setTimeout(() => {
            touchRevealTimerRef.current = null;
            setIsTouchRevealed(false);
        }, TOUCH_REVEAL_MS);
    }, [stopTouchRevealTimer]);
    const revealOnTouch = useCallback(() => {
        setIsTouchRevealed(true);
        startTouchRevealTimer();
    }, [startTouchRevealTimer]);
    const endTouchReveal = useCallback(() => {
        stopTouchRevealTimer();
        setIsTouchRevealed(false);
    }, [stopTouchRevealTimer]);
    // 触屏上点胶囊本身：那排命令已经浮着就开命令面板，没浮着这一下只把它（和胶囊）点出来。
    // 那排此刻出不来（提议条占着、整排失效）时照旧：展开着就开面板，收起着就只展开。
    const showExpandedRef = useRef(false);
    const touchRowShownRef = useRef(false);
    const touchRowAllowedRef = useRef(false);
    const pressRevealsRef = useRef(true);
    const touchTapRevealsRef = useRef(false);
    // 这一下手指按下时要不要把那排点出来，以及按在哪：抬起时没怎么挪才算点，拖进度条不算。
    const touchRevealPressRef = useRef<{ x: number; y: number; } | null>(null);
    const swallowClickUntilRef = useRef(0);
    // 这一下按在哪、是不是按在进度条上：按在进度条上或按下后拖开了的，是拖进度，不是点胶囊（#1056）。
    const pressRef = useRef<{ x: number; y: number; onSeek: boolean; } | null>(null);
    const noteHoverPointer = useCallback((event: React.PointerEvent) => {
        setIsTouchHover(event.pointerType === 'touch');
        if (event.type === 'pointerdown') {
            // 又按下了一次：上一下点出那排补发的 click 早该过去了，这一下的 click 是真的。
            swallowClickUntilRef.current = 0;
            pressRef.current = { x: event.clientX, y: event.clientY, onSeek: isOnSeekTrack(event.target) };
            // 鼠标按下总是「点开」，手指按下只有收着的那排才需要点出来。
            pressRevealsRef.current = event.pointerType !== 'touch'
                || touchRowShownRef.current
                || (showExpandedRef.current && !touchRowAllowedRef.current);
            touchRevealPressRef.current = event.pointerType === 'touch' && touchTapRevealsRef.current && !pressRevealsRef.current
                ? { x: event.clientX, y: event.clientY }
                : null;
        }
    }, []);
    // 20 秒活跃窗口：最近一次活跃（进胶囊、按下、拖动、浮层开合）的时刻，0 = 从没活跃过。
    const [lastActivityAt, setLastActivityAt] = useState(0);
    // 音量条开着的时候胶囊不该在这次交互里缩回去：滑杆就浮在它上面。
    const [isVolumeBarOpen, setIsVolumeBarOpen] = useState(false);
    const volumeBarCallbacks =
        onVolumePreview && onVolumeChange && onToggleMute
            ? { onPreview: onVolumePreview, onChange: onVolumeChange, onToggleMute }
            : null;
    const canShowVolumeBar = volumeBarCallbacks !== null;
    // 窗口到期的那一刻把 now 推一下，让判定重新跑一遍；没有它，指针离开后它就一直展开着。
    const [nowTick, setNowTick] = useState(() => Date.now());
    const expandTimeoutRef = useRef<number | null>(null);
    const collapseTimeoutRef = useRef<number | null>(null);

    const bottomBarBottomPx = usePlayerBottomBarBottomPx(capsuleBaseBottomPx);
    const isPositioning = usePlayerBottomBarLayoutStore(state => state.isPositioning);
    const commitPositioning = usePlayerBottomBarLayoutStore(state => state.commitPositioning);
    const cancelPositioning = usePlayerBottomBarLayoutStore(state => state.cancelPositioning);
    // 拖动起点：按下时的指针 Y 和当时的偏移量。位移是相对的，靠这两个值换算成绝对偏移量。
    const dragOriginRef = useRef<{ pointerY: number; offset: number; } | null>(null);
    const [maxOffsetPx, setMaxOffsetPx] = useState(() => (
        typeof window === 'undefined'
            ? PLAYER_BOTTOM_BAR_BASE_OFFSET_PX
            : resolvePlayerBottomBarMaxOffset(window.innerHeight)
    ));

    const canAutoExpand = canTogglePlay && duration > 0;
    const showSlotSuggestion = slotSuggestion !== null && !isHidden && !isPositioning && slotPicker === null;
    // 浮动命令和提议占同一块地方，提议优先；换按钮的浮层开着时也让开。
    // 停留浮出只给能悬停的指针：触屏点一下也会补发 mouseenter，不拦的话点胶囊去播放页后这排会一直挂着。
    // 主指针是触屏的设备不走停留；带触屏的笔记本主指针是鼠标，再按这一次进来的是不是手指拦。
    // 手指另走下面的 showTouchQuickActions：点开胶囊或暂停时直接浮出。
    const supportsFinePointer = useSupportsFinePointer();
    // 紧凑档里指针从胶囊挪到挂在右端的按钮上时，胶囊当作还在悬停（按钮不是胶囊的子节点）。
    const isHoverActive = (isHovered || (isCompact && companionHovered)) && !isHoverSuppressed;
    const hasDwelled = useCapsuleSlotBarDwell(isHoverActive && !isTouchHover);
    // 手指浮出的只在播放页：首页点胶囊是去播放页，歌曲墙上是定位到当前歌曲，都不是要这排。
    const touchRowAllowed = currentView === 'player' && !showSlotSuggestion && slotPicker === null
        && !isHidden && !isPositioning && !controlsDisabled && !isHoverSuppressed;
    const showTouchQuickActions = isTouchRevealed && touchRowAllowed;
    touchRowShownRef.current = showTouchQuickActions;
    touchRowAllowedRef.current = touchRowAllowed;
    const showQuickActions = showTouchQuickActions || (supportsFinePointer && hasDwelled && !showSlotSuggestion && slotPicker === null
        && !isHidden && !isPositioning && !controlsDisabled);
    // 播放页上点胶囊本来就在要去的地方，这一下改成把胶囊变成命令面板；播放入口设成歌曲墙时
    // 这一下仍然去墙，不抢原有的跳转。
    const playbackEntryView = usePlaybackEntryViewStore(state => state.playbackEntryView);
    const isFmMode = usePlaybackStore(state => state.isFmMode);
    // 播放页的胶囊：手指点一下是「把这排点出来」，不是「去播放页」（本来就在播放页）。
    const touchTapReveals = currentView === 'player'
        && resolvePlayerCapsuleNavigationTarget('player', playbackEntryView, isFmMode) === 'player';

    // 手指点胶囊就点出那排的地方，补发的 mouseenter 不再撑开胶囊，撑开交给浮出计时，
    // 不然 4 秒后那排收了胶囊还开着。播放入口设成歌曲墙时手指点不出那排，胶囊照旧靠补发的 mouseenter 撑开，
    // 不然正在放时收起的胶囊里只有进度条，拿不到暂停和切歌。
    const hoverExpands = isHoverActive && !(isTouchHover && touchTapReveals);
    // 定位模式强制展开：用户要看到的是最终形态的胶囊，而不是一条细进度条。
    // 更换浮层和提议开着时也展开：两者说的都是槽位按钮，按钮得看得见；提议条贴在胶囊上沿，
    // 要是悬停才展开，指针移上提议条那一下胶囊长高、提议条被顶走，会在展开和收起之间来回抖。
    // 刚换完按钮也再展开一会儿，让人看见换上去的结果。
    // 变成命令面板期间胶囊照常收起或展开，只是看不见：它在面板接手的那一刻就立刻隐去，
    // 收起时透过遮罩看不到它往下缩；面板收回时量的正是它此刻的样子，收回去的宽度就对得上。
    const showExpanded = isPositioning || hoverExpands || (isTouchRevealed && currentView === 'player') || slotPicker !== null || showSlotSuggestion || slotCustomization.isShowingChange || (canAutoExpand && playerState !== PlayerState.PLAYING && currentView !== 'home' && !isHoverSuppressed);
    showExpandedRef.current = showExpanded;

    // 轨道两端的「上一首 / 下一首」小珠子：队列本身就是播放顺序，当前曲的邻居就是前后各一首。
    // 这里只取封面做路标，换歌仍然走 trackNavigation 的 onPrev / onNext，不另开一条播放路径。
    const playQueue = usePlaybackStore((state) => state.playQueue);
    const playingSongId = usePlaybackStore((state) => state.currentSong?.id ?? null);
    const neighborCovers = useMemo(() => {
        const empty = { prev: null as string | null, next: null as string | null };
        if (!playingSongId || playQueue.length < 2) return empty;
        const index = playQueue.findIndex((song) => song.id === playingSongId);
        if (index < 0) return empty;
        return {
            prev: playQueue[index - 1]?.album?.coverUrl ?? null,
            next: playQueue[index + 1]?.album?.coverUrl ?? null,
        };
    }, [playQueue, playingSongId]);

    // 胶囊的离散状态写进 store（再写到 <html data-capsule>）：挂件、卡片让位、字幕按它摆，不量胶囊。
    // 胶囊淡出了（播放页控件自动隐藏、或者它正当着命令面板）就算收着：暂停时它虽然“展开”，
    // 但看不见，字幕和卡片不该为它让位；挂件仍算挂着，免得控件一隐一现时右下角的按钮来回跳。
    // isCapsuleVisible / isCapsuleMounted 由上面的 capsuleVisibility 给出，这里不再二次判断。
    // 胶囊此刻是什么样，只由这一个纯函数决定（docs/plans/capsule-states.md §三）：这里只把开关
    // 翻译成它的输入。判定的先后顺序、时间窗口都在 resolveCapsuleMode 里，不在 JSX、CSS、store
    // 里各写一份；哪天要调优先级，只改那张表。
    const capsuleMode = resolveCapsuleMode({
        layout: isCompact ? 'compact' : 'desktop',
        controlBarHidden: capsuleVisibility.reason === 'control-bar',
        chromeHidden: !isCapsuleVisible,
        // 触屏那 4 秒只在播放页撑开：首页点胶囊是去播放页，不该顺带张开。
        isTouchRevealed: isTouchRevealed && currentView === 'player',
        pointerInside: isHovered && !isHoverSuppressed,
        companionHovered: isCompact && companionHovered && !isHoverSuppressed,
        // 指针在胶囊上时不看窗口（resolver 里 pointerInside 会先短路），离开后从最后一次活跃算 20 s。
        lastActivityAt,
        now: nowTick,
        quickDwelled: showQuickActions,
        isPositioning,
        overlayOpen: slotPicker !== null || showSlotSuggestion || slotCustomization.isShowingChange,
        // 暂停时自动张开、以及刚换完按钮要让人看见结果：这些都算「被迫展开」，与指针无关。
        autoExpanded: canAutoExpand && playerState !== PlayerState.PLAYING && currentView !== 'home' && !isHoverSuppressed,
    });
    const dockCapsuleState: DockCapsuleState = capsuleMode;
    useEffect(() => {
        useBottomDockStore.getState().setCapsule(dockCapsuleState);
    }, [dockCapsuleState]);
    useEffect(() => () => useBottomDockStore.getState().setCapsule('none'), []);

    // 紧凑档的形态切换不走 framer 的 layout 动画（那是缩放，按钮会被拉扁、内容会从顶边往上挪）：胶囊直接定到
    // 最终尺寸，用 clip-path 从底边往上展开（open）、快捷行多出的那一截往上长（grow）、收起时往下收（close，
    // 这 200ms 里还画着展开的内容，收完再换）。最下一行离底边的距离两种形态一样，所以它全程不动。
    const [compactPhase, setCompactPhase] = useState<'none' | 'open' | 'grow' | 'close'>('none');
    // 从带快捷行的样子收起时，收的那 200ms 里快捷行也留着，胶囊顶边不先跳下一截。
    const [closingQuick, setClosingQuick] = useState<{ touch: boolean; limit: number; } | null>(null);
    const compactQuick = showQuickActions && showExpanded
        ? { touch: showTouchQuickActions, limit: resolveCompactSlotLimit(showTouchQuickActions) }
        : null;
    const prevDockCapsuleRef = useRef(dockCapsuleState);
    // 上一次提交时的快捷行（下面第二个 layout effect 每次提交后更新）：收起那一刻要知道刚才有没有它。
    const prevCompactQuickRef = useRef(compactQuick);
    useLayoutEffect(() => {
        const prev = prevDockCapsuleRef.current;
        const prevQuick = prevCompactQuickRef.current;
        prevDockCapsuleRef.current = dockCapsuleState;
        if (prev === dockCapsuleState) return;
        if (!isCompact || dockCapsuleState === 'none') {
            setCompactPhase('none');
        } else if (dockCapsuleState === 'rest') {
            const closing = prev === 'expanded' || prev === 'quick';
            setClosingQuick(closing && prev === 'quick' ? prevQuick : null);
            setCompactPhase(closing ? 'close' : 'none');
        } else if (prev === 'rest' || prev === 'none') {
            setCompactPhase('open');
        } else if (dockCapsuleState === 'quick') {
            setCompactPhase('grow');
        }
    }, [dockCapsuleState, isCompact]);
    useLayoutEffect(() => {
        prevCompactQuickRef.current = compactQuick;
    });
    useEffect(() => {
        if (compactPhase !== 'close') return undefined;
        const timer = window.setTimeout(() => {
            setCompactPhase('none');
            setClosingQuick(null);
        }, COMPACT_CLOSE_MS);
        return () => window.clearTimeout(timer);
    }, [compactPhase]);
    const renderCompactExpanded = showExpanded || compactPhase === 'close';

    // 紧凑档：胶囊自己画歌名/歌手/封面，预告时换成下一首。没有卡片、也就没有「限时退场」。
    const previewing = Boolean(isNextUp && nextUp);
    const compactCard: CompactCapsuleCard | null = isCompact && songLine
        ? {
            song: { ...songLine, coverUrl: coverUrl ?? null },
            trackKey: '',
            nextUp: nextUp ?? null,
            isNextUp: previewing,
            mode: 'always',
            timeoutSec: 10,
        }
        : null;
    const cardSong = compactCard ? (compactCard.isNextUp && compactCard.nextUp ? compactCard.nextUp : compactCard.song) : null;
    const compactInfo: CompactCapsuleInfo | null = compactCard && cardSong
        ? {
            title: joinPlaybackSongTitle(cardSong.title, cardSong.artist),
            subtitle: previewing ? null : ((currentSong?.comment ?? '').trim() || null),
            coverUrl: cardSong.coverUrl,
            label: previewing ? t('ui.stageTrackPillNext') : null,
        }
        : null;
    // 墙上（首页的资料库墙、Lattice）封面就是定位按钮，原来叠在墙工具按钮上方的那颗紧凑档里不画。
    const compactLocate = isCompact && currentView !== 'player' ? wallLocate : null;

    // 一暂停就浮出：只在播放页、主指针是触屏（或者上一次碰胶囊的是手指）时。只认从播放到暂停那一下，
    // 打开应用、切到播放页时本来就停着的不算。
    const previousPlayerStateRef = useRef(playerState);
    useEffect(() => {
        const wasPlaying = previousPlayerStateRef.current === PlayerState.PLAYING;
        previousPlayerStateRef.current = playerState;
        // 控件隐着、胶囊正当着命令面板时不浮：那时收起的 effect 不会再跑，浮出去就没人收。
        const mustStayDown = isHidden || isPositioning || isMorphedIntoPalette;
        if (wasPlaying && playerState === PlayerState.PAUSED && currentView === 'player' && !mustStayDown
            && (!supportsFinePointer || isTouchHover)) {
            revealOnTouch();
        }
    }, [currentView, isHidden, isMorphedIntoPalette, isPositioning, isTouchHover, playerState, revealOnTouch, supportsFinePointer]);

    // 离开播放页、控件自动隐藏、进定位模式、胶囊变成命令面板：浮出的那排都不该留着，面板交还时胶囊照常收着。
    const touchRevealMustEnd = currentView !== 'player' || isHidden || isPositioning || isMorphedIntoPalette || isHoverSuppressed;
    useEffect(() => {
        if (touchRevealMustEnd) {
            endTouchReveal();
        }
    }, [endTouchReveal, touchRevealMustEnd]);

    // 浮着的时候：在悬停区里按下先停住计时（拖进度条、长按槽位时不能半路收起），抬起再重新数 4 秒；
    // 在外面按下（包括命令面板、换按钮的浮层）立刻收。只在浮着时挂监听，都是按下抬起级别的事件。
    useEffect(() => {
        if (!isTouchRevealed) {
            return;
        }
        const onPointerDown = (event: PointerEvent) => {
            if (event.target instanceof Node && hoverAreaRef.current?.contains(event.target)) {
                stopTouchRevealTimer();
                return;
            }
            endTouchReveal();
        };
        const onPointerUp = () => {
            if (touchRevealTimerRef.current === null) {
                startTouchRevealTimer();
            }
        };
        window.addEventListener('pointerdown', onPointerDown, true);
        window.addEventListener('pointerup', onPointerUp, true);
        window.addEventListener('pointercancel', onPointerUp, true);
        return () => {
            window.removeEventListener('pointerdown', onPointerDown, true);
            window.removeEventListener('pointerup', onPointerUp, true);
            window.removeEventListener('pointercancel', onPointerUp, true);
        };
    }, [endTouchReveal, isTouchRevealed, startTouchRevealTimer, stopTouchRevealTimer]);

    // 上限依赖视口高度，窗口变矮时要跟着收，否则虚线框会画到屏幕外。
    useEffect(() => {
        if (!isPositioning) {
            return;
        }

        const syncMax = () => setMaxOffsetPx(resolvePlayerBottomBarMaxOffset(window.innerHeight));
        syncMax();
        window.addEventListener('resize', syncMax);
        return () => window.removeEventListener('resize', syncMax);
    }, [isPositioning]);

    const handlePositionDragStart = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        if (!isPositioning) {
            return;
        }
        dragOriginRef.current = { pointerY: e.clientY, offset: playerBottomBarLiveOffset.get() };
        e.currentTarget.setPointerCapture(e.pointerId);
    }, [isPositioning]);

    const handlePositionDragMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        const origin = dragOriginRef.current;
        if (!origin) {
            return;
        }
        // 只写 MotionValue，不进 React 更新路径：这是 pointer move 级别的高频回调。
        // 指针往上走 clientY 变小，偏移量要变大，所以是 origin.pointerY - e.clientY。
        playerBottomBarLiveOffset.set(clampPlayerBottomBarOffset(
            origin.offset + (origin.pointerY - e.clientY),
            window.innerHeight,
        ));
    }, []);

    const handlePositionDragEnd = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        if (!dragOriginRef.current) {
            return;
        }
        dragOriginRef.current = null;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
        }
    }, []);

    // 定位模式只在播放页的控制条上成立。离开播放页或把控制条整条隐藏后，
    // 拖手和退出按钮都不在场了，状态留着会把胶囊永久钉在展开且不可交互的样子上。
    useEffect(() => {
        if (isPositioning && (currentView !== 'player' || hideControlBar)) {
            cancelPositioning();
        }
    }, [cancelPositioning, currentView, hideControlBar, isPositioning]);

    // 卸载时兜底：当前歌曲被清空会让整条控制条不再渲染，上面那个 effect 也就没机会跑，
    // 定位状态会残留成一个谁也退不出的模式。用 getState 读，避免把 cleanup 绑到回调身份上。
    const isPositioningRef = useRef(isPositioning);
    isPositioningRef.current = isPositioning;
    useEffect(() => () => {
        if (isPositioningRef.current) {
            usePlayerBottomBarLayoutStore.getState().cancelPositioning();
        }
    }, []);

    // 胶囊看得见、能点时才让命令面板从它长出来；隐藏、定位模式或整条不画时面板回到顶上的遮罩。
    const canAnchorPalette = isCapsuleMounted && !isHidden && !isPositioning;
    useEffect(() => {
        const element = capsuleElementRef.current;
        if (!canAnchorPalette || !element) {
            return;
        }
        const store = useCapsulePaletteStore.getState();
        store.setAnchor(element);
        return () => {
            if (useCapsulePaletteStore.getState().anchor === element) {
                useCapsulePaletteStore.getState().setAnchor(null);
            }
        };
    }, [canAnchorPalette]);

    // 进入定位模式或整排失效时，浮层指着的那个按钮已经不能用了。
    useEffect(() => {
        if (titleSlotPicker && (isPositioning || controlsDisabled)) {
            closeTitleSlotPicker();
        }
        if (slotPicker && (isPositioning || controlsDisabled)) {
            closeSlotPicker();
        }
    }, [closeSlotPicker, closeTitleSlotPicker, controlsDisabled, isPositioning, slotPicker, titleSlotPicker]);

    const handleCommitPositioning = useCallback(() => {
        onCommitBottomBarOffset(commitPositioning());
    }, [commitPositioning, onCommitBottomBarOffset]);

    // Esc 取消回滚，Enter 确认。定位模式是个全屏态，键盘出口是必须的。
    useEffect(() => {
        if (!isPositioning) {
            return;
        }

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                cancelPositioning();
            } else if (event.key === 'Enter') {
                event.preventDefault();
                handleCommitPositioning();
            }
        };

        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [cancelPositioning, handleCommitPositioning, isPositioning]);

    // 命中区补丁按离底距离收敛。抬高后胶囊下面不再是屏幕边缘，多出来的 padding
    // 只会变成一块吃掉指针事件的死区。
    //
    // 读的是已保存值而不是拖动中的 MotionValue：这个数要参与 padding/margin 的布局计算，
    // 跟着每帧变就得每帧 setState。拖动过程中 hover 展开本来也不起作用，落定后自然就对了。
    const savedBottomBarOffset = usePlayerChromeSettingsStore(state => state.playerBottomBarOffset);
    // 补丁的高度就是胶囊离底边的距离：桌面 32，紧凑档 16。
    const hoverHitboxBufferPx = Math.max(
        0,
        Math.round(Math.min(HOVER_HITBOX_BOTTOM_BUFFER_PX, capsuleBaseBottomPx) - (savedBottomBarOffset - PLAYER_BOTTOM_BAR_BASE_OFFSET_PX)),
    );

    // 槽位上下文：调用方给的那份，加上胶囊自己掌握的播放模式、歌词时间轴和相邻曲目可用性。
    const resolvedSlotContext = useMemo<PlayerControlSlotContext>(() => ({
        ...slotContext,
        playMode,
        onToggleLoop,
        canPrev: !!trackNavigation?.canPrev,
        canNext: !!trackNavigation?.canNext,
        onPrev: trackNavigation?.onPrev ?? (() => { }),
        onNext: trackNavigation?.onNext ?? (() => { }),
        // 音量是胶囊上唯一一条「就地调、不开面板」的命令：快捷行和两个槽位都从这里派发，
        // 所以只在这一处改口，不碰命令本身（面板里输入 0-100 的那条路还在）。
        invokeCommandById: (commandId: string) => {
            if (commandId === 'playback-volume' && canShowVolumeBar) {
                setIsVolumeBarOpen(open => !open);
                return;
            }
            slotContext.invokeCommandById(commandId);
        },
    }), [canShowVolumeBar, playMode, onToggleLoop, slotContext, trackNavigation]);

    // 窗口到期时推一次 now，判定就会自己回落到 rest；没到期就不挂定时器。
    useEffect(() => {
        const remaining = lastActivityAt + CAPSULE_TIMING.activeWindowMs - Date.now();
        if (remaining <= 0) return undefined;
        const timer = window.setTimeout(() => setNowTick(Date.now()), remaining + 20);
        return () => window.clearTimeout(timer);
    }, [lastActivityAt, nowTick]);

    // 浮层开合与拖动都算活跃：否则打着开着浮层，20 秒一到它自己收回去了。
    useEffect(() => {
        if (!isPositioning && slotPicker === null && !showSlotSuggestion && !slotCustomization.isShowingChange && !isVolumeBarOpen) return;
        setLastActivityAt(Date.now());
        setNowTick(Date.now());
    }, [isPositioning, isVolumeBarOpen, slotPicker, showSlotSuggestion, slotCustomization.isShowingChange]);

    // 控制条整体淡出时把音量条一并收掉：那颗珠子已经不在了，滑杆不该悬在空中。
    useEffect(() => {
        if (isHidden) {
            setIsVolumeBarOpen(false);
        }
    }, [isHidden]);

    useEffect(() => {
        return () => {
            if (expandTimeoutRef.current !== null) {
                window.clearTimeout(expandTimeoutRef.current);
            }
            if (collapseTimeoutRef.current !== null) {
                window.clearTimeout(collapseTimeoutRef.current);
            }
            if (touchRevealTimerRef.current !== null) {
                window.clearTimeout(touchRevealTimerRef.current);
            }
        };
    }, []);


    const handleMouseEnter = () => {
        // 进胶囊是活跃：窗口从这里重新算 20 s。
        setLastActivityAt(Date.now());
        setNowTick(Date.now());
        if (collapseTimeoutRef.current !== null) {
            window.clearTimeout(collapseTimeoutRef.current);
            collapseTimeoutRef.current = null;
        }

        if (expandTimeoutRef.current !== null) {
            return;
        }

        expandTimeoutRef.current = window.setTimeout(() => {
            setIsHovered(true);
            expandTimeoutRef.current = null;
        }, isCompact ? COMPACT_HOVER_EXPAND_DELAY_MS : HOVER_EXPAND_DELAY_MS);
    };

    const handleMouseLeave = () => {
        if (expandTimeoutRef.current !== null) {
            window.clearTimeout(expandTimeoutRef.current);
            expandTimeoutRef.current = null;
        }

        if (!isHovered || collapseTimeoutRef.current !== null) {
            return;
        }

        collapseTimeoutRef.current = window.setTimeout(() => {
            setIsHovered(false);
            collapseTimeoutRef.current = null;
        }, isCompact ? COMPACT_HOVER_COLLAPSE_DELAY_MS : HOVER_COLLAPSE_DELAY_MS);
    };

    touchTapRevealsRef.current = touchTapReveals && !isPositioning;

    // 手指抬起时点出来：收起的胶囊大半是进度条（range input），点它浏览器不发 click，只能看抬起。
    // 只认点在胶囊本身上、又不是里面的按钮：暂停着胶囊本来就开着，点播放键是要继续放，不是要这排。
    const handleTouchRevealRelease = (event: React.PointerEvent) => {
        const press = touchRevealPressRef.current;
        touchRevealPressRef.current = null;
        const target = event.target instanceof Element ? event.target : null;
        if (!press || !target || !capsuleElementRef.current?.contains(target) || target.closest('button')) {
            return;
        }
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < TOUCH_TAP_SLOP_PX) {
            revealOnTouch();
            // 胶囊这就撑开了；点在别处时浏览器随后补发的 click 按手指位置落到展开后的内容上，
            // 多半是播放键，点一下歌就停了。这一下 click 在捕获阶段吞掉。
            swallowClickUntilRef.current = performance.now() + TOUCH_STRAY_CLICK_MS;
        }
    };
    const swallowStrayClick = (event: React.MouseEvent) => {
        if (performance.now() < swallowClickUntilRef.current) {
            swallowClickUntilRef.current = 0;
            event.preventDefault();
            event.stopPropagation();
        }
    };

    // 拖进度条松开时浏览器补发的 click 落到胶囊上，就成了点胶囊开命令面板（#1056）。进度条只有
    // 6px 高，按偏几像素就按在了胶囊空白处，按下和松开都在胶囊里，click 照常补发；按准了的，
    // 进度条在拖动中展开时被换掉、按住的元素没了，click 也会落到两处的共同祖先上。所以到了胶囊
    // 这里的 click，按下后挪开过、或者按在进度条上的，都不算点胶囊。按钮、模组的按钮和图层、
    // 进度条自己的 click 各自拦着，到不了这里，不受影响；键盘和读屏发的 click 没有按下（detail 为 0），照常算。
    const isDragRelease = (event: React.MouseEvent): boolean => {
        const press = pressRef.current;
        pressRef.current = null;
        if (!press || event.detail === 0) return false;
        return press.onSeek || Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_DRAG_SLOP_PX;
    };

    // 按住封面键 500 ms：封面页在播放页上，所以先落到播放页再开面板——否则 App 那边
    // 「不在播放页就把面板收起来」的规则会立刻把它关上。
    const openCoverPanel = useCallback(() => {
        useAppViewStore.getState().setView('player');
        setPanelTab('cover');
        setIsPanelOpen(true);
    }, []);

    // 点击胶囊本身：在卡片墙上定位当前歌，在别处去播放页，已经在播放页就什么都不做。
    // 命令面板只走右上角那颗固定按钮，胶囊的点击不再有第二种含义。
    const handleClick = (event: React.MouseEvent) => {
        if (isDragRelease(event) || isPositioning || currentView === 'player') {
            return;
        }
        // 一个含义，所有场景：进播放页（可视化）。墙上的「定位当前歌」是另一颗槽位
        // （locate-playing-song），不再藏在胶囊的点击里——它曾经让墙上的点击看起来是坏的。
        onNavigateToPlayer();
    };

    if (!isCapsuleMounted) {
        return null;
    }

    return (
        <>
            {/*
                定位层和动画层必须分开。这一层用 Tailwind 的 `-translate-x-1/2` 做水平居中，
                而下面那层的 animate 会写 y/scale —— framer-motion 生成的 transform 会整个
                盖掉同一节点上的 Tailwind transform，合并两层会让胶囊丢失居中、向右偏出去。
                bottom 走共享 MotionValue（默认 32，即原来的 bottom-8），不是 transform 属性，
                所以挂在这一层不会干扰居中。
            */}
            <motion.div
                className={`absolute left-1/2 -translate-x-1/2 z-60 w-full flex justify-center pointer-events-none
                    ${isCompactWide
                        // 紧凑档：两侧各留 12，最宽 520（再加模组的加宽量）；bottomDock.css 里挂件的位置按同一组数算。
                        ? 'max-w-[min(calc(544px_+_var(--folium-player-bar-extra,0px)),100vw)] px-3'
                        : currentView === 'home'
                            ? 'max-w-[calc(100vw-120px)] md:max-w-[min(calc(40rem_+_var(--folium-player-bar-extra,0px)),calc(100vw-120px))]'
                            : 'max-w-[min(calc(40rem_+_var(--folium-player-bar-extra,0px)),100vw)] px-4'}`}
                style={{ bottom: bottomBarBottomPx }}
                onUpdate={invalidateLayout}
            >
            {/* 这一层的透明度、位移和缩放全由下面的 animate 驱动，不再叠一层 CSS transition：
                那样 framer 每帧写的值又被 CSS 拖慢 300ms，变成命令面板那一刻胶囊没法立刻让出来。 */}
            <motion.div
                className="w-full flex justify-center pointer-events-none"
                onUpdate={invalidateLayout}
                initial={false}
                animate={{
                    opacity: isHidden || isMorphedIntoPalette ? 0 : 1,
                    y: isHidden ? 24 : 0,
                    scale: isHidden ? 0.97 : 1,
                }}
                // 面板接手的那一刻胶囊立刻让出来；交还时在面板最后的淡出里很快接上，两边只交叉一下。
                transition={{ duration: isMorphedIntoPalette ? 0 : morphJustEnded ? 0.1 : 0.26, ease: 'easeOut' }}
                style={{ pointerEvents: isHidden || isMorphedIntoPalette ? 'none' : 'auto' }}
                onClick={(e) => e.stopPropagation()}
            >
                <div
                    ref={hoverAreaRef}
                    className="pointer-events-auto relative w-full flex justify-center"
                    onMouseEnter={handleMouseEnter}
                    // 时间线是临时展开：指针离开整颗胶囊才收，胶囊内部横移不打断。
                        onMouseLeave={handleMouseLeave}
                    onPointerEnter={noteHoverPointer}
                    onPointerDown={noteHoverPointer}
                    onPointerUp={handleTouchRevealRelease}
                    onClickCapture={swallowStrayClick}
                    style={{
                        // 这块向下的命中区补丁只在胶囊贴底时才有意义；抬高之后按当前偏移量收敛，
                        // 否则胶囊下方会留一条既不可点也挡不住东西的死区。
                        paddingBottom: `${hoverHitboxBufferPx}px`,
                        marginBottom: `${-hoverHitboxBufferPx}px`,
                    }}
                >
                    {/* 定位层和动画层分开，理由同上：提示条的 y 动画不能盖掉居中用的布局。 */}
                    <div className="pointer-events-none absolute bottom-full left-0 right-0 mb-3 flex justify-center">
                        <AnimatePresence>
                            {showSlotSuggestion && (
                                <PlayerControlSlotSuggestion
                                    key={slotSuggestion}
                                    actionId={slotSuggestion}
                                    slots={slots}
                                    onReplace={slotCustomization.acceptSuggestion}
                                    onDismiss={slotCustomization.dismissSuggestion}
                                    isDaylight={isDaylight}
                                />
                            )}
                        </AnimatePresence>
                    </div>
                    {/* 包一层是为了紧凑档的 automix 描边：它贴着胶囊外沿画，得是胶囊的兄弟、和胶囊同一个参照框。 */}
                    <div className="relative flex w-full justify-center">
                    {/* 宽屏档也是「卡片」：描边贴着胶囊外沿画，否则桌面窗口里点预览什么都不会出现。 */}
                    {transitionCue && (isCompact ? compactInfo : true) && (
                        <CompactCapsuleBorder
                            targetRef={capsuleElementRef}
                            cue={transitionCue}
                            shape={dockCapsuleState}
                            radius={isCompact ? COMPACT_CAPSULE_RADIUS_PX : CAPSULE_RADIUS_PX}
                            isDaylight={isDaylight}
                            theme={theme}
                        />
                    )}
                    <motion.div
                        ref={capsuleRef}
                        onUpdate={invalidateLayout}
                        onLayoutAnimationComplete={invalidateLayout}
                        // layout 一直开着（framer 只在挂载时决定要不要跟踪布局，中途打开不生效：窗口从窄拉宽后
                        // 宽屏胶囊的伸缩动画会没了）。紧凑档里把它的时长设成 0：那里的形态切换交给 clip-path，
                        // 不能有缩放把按钮拉扁。
                        layout
                        transition={{ layout: isCompact ? INSTANT_LAYOUT : CONTROL_LAYOUT_SPRING }}
                        data-compact-phase={isCompact ? compactPhase : undefined}
                        onClick={handleClick}
                        // 用原生 pointer 事件而不是 framer-motion 的 drag：位移已经由 playerBottomBarLiveOffset
                        // 经外层 lift 表达，再让 drag 往这个节点写一份 y 会叠加成两倍位移；
                        // 而且 dragConstraints 依赖的起始值放在 ref 里不会触发重渲染，读到的会是上一帧的。
                        data-ponder="player-bar"
                        onPointerDown={handlePositionDragStart}
                        onPointerMove={handlePositionDragMove}
                        onPointerUp={handlePositionDragEnd}
                        onPointerCancel={handlePositionDragEnd}
                        style={{
                            touchAction: isPositioning ? 'none' : undefined,
                            // 宽屏三态的圆角在这里定：外层带 overflow-hidden，它是真正裁形的那个盒子，
                            // 只靠 CapsuleGlass 的 --capsule-radius 会被这里的 rounded-full 再裁成端头半圆
                            // （210 高时半径被 CSS 压成 105）。rest 32 高时 28 会被按比例压回 16，仍是标准药丸。
                            borderRadius: isCompact ? COMPACT_CAPSULE_RADIUS_PX : CAPSULE_RADIUS_PX,
                            // 多出快捷行那一截的高度（grow 从这里往上展开）：手指 44 一格，鼠标 32，加分隔线和间距。
                            '--compact-quick-h': showTouchQuickActions ? '65px' : '53px',
                        } as React.CSSProperties}
                        // rounded-full 只为历史选择器留着（test/component 的 CAPSULE 选中它）；真正的圆角由上面的
                        // 行内 borderRadius 覆盖：宽屏三态 28（rest 32 高时被 CSS 按比例压回 16，仍是药丸），
                        // 紧凑档 28（56 高 → 整圆端头）。改这里前先想清楚谁在裁形——外层这个盒子在裁，不是 CapsuleGlass。
                        className={`relative overflow-hidden rounded-full transition-colors duration-300
                            ${isPositioning ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}
                            ${isCompact
                                // 紧凑档收起和展开同一个宽度、同一个圆角（展开是圆角卡片，不是更高的胶囊），内边距交给里面的排布。
                                ? `compact-capsule w-full backdrop-blur-xl shadow-2xl ${glassBgExpanded}`
                                // 宽屏档的材质、圆角、高度全部归 CapsuleGlass；这里只管布局盒，不要再写 padding/圆角。
                                : 'w-full'}`}
                    >
                        {/* rest 和 expanded 是两棵不同的树，封面靠同一个 layoutId 从珠子长成 48 圆，
                            这一层 LayoutGroup 是它们共同的参照祖先，缺了就只能看到淡入。 */}
                        <LayoutGroup>
                        <motion.div
                            layout
                            transition={{ layout: isCompact ? INSTANT_LAYOUT : CONTROL_LAYOUT_SPRING }}
                            // 定位模式下 seek 和所有按钮一起失效：这时胶囊是个被拖的物体，不是控件。
                            className={`w-full ${isPositioning ? 'pointer-events-none select-none' : ''}`}
                        >
                            {isCompact ? (
                                <CompactCapsuleContent
                                    expanded={renderCompactExpanded}
                                    info={compactInfo}
                                    card={compactCard}
                                    cardSong={cardSong}
                                    locate={compactLocate}
                                    hasCompanion={hasCompanion}
                                    currentSong={currentSong}
                                    currentQuality={currentQuality}
                                    playerState={playerState}
                                    currentTime={currentTime}
                                    duration={duration}
                                    canTogglePlay={canTogglePlay}
                                    onSeek={onSeek}
                                    onTogglePlay={onTogglePlay}
                                    noTrackText={noTrackText}
                                    primaryColor={primaryColor}
                                    secondaryColor={secondaryColor}
                                    trackColor={trackColor}
                                    isDaylight={isDaylight}
                                    controlsDisabled={controlsDisabled || isPositioning}
                                    trackNavigation={trackNavigation}
                                    slots={slots}
                                    slotContext={resolvedSlotContext}
                                    onCustomizeSlot={slotCustomization.openSlotPicker}
                                    quick={compactQuick ?? (compactPhase === 'close' ? closingQuick : null)}
                                />
                            ) : showExpanded ? (
                                <CapsuleGlass
                                    state={dockCapsuleState === 'none' || dockCapsuleState === 'rest' ? 'expanded' : dockCapsuleState}
                                    isDaylight={isDaylight}
                                    accent={primaryColor}
                                >
                                    {/* ③ 槽位行：6 颗全由用户指定，悬停/触屏点开时才浮出来。
                                        自己就是一行 32 的按钮（整行高度按按钮算，不另外加 padding，否则整行 56，
                                        quick 态 104 装不下）。悬停歌词时间轴那一格要临时展开胶囊，逐个看过标签再判定。 */}
                                    {showQuickActions && (
                                        <div
                                            className="relative w-full pr-11"
                                            data-ponder-slots
                                        >
                                            <CapsuleSlotBar
                                                slots={slots}
                                                context={resolvedSlotContext}
                                                primaryColor={primaryColor}
                                                isDaylight={isDaylight}
                                                touch={showTouchQuickActions}
                                                controlsDisabled={controlsDisabled}
                                                onCustomizeSlot={slotCustomization.openSlotPicker}
                                            />
                                            {/* 命令面板的唯一入口：跟这一行同高、同尺寸，但不属于八格。
                                                紧凑档没有这一行，所以它只在宽档出现。 */}
                                            <button
                                                type="button"
                                                data-testid="capsule-palette-button"
                                                aria-label={t('ui.openCommandPalette')}
                                                title={t('ui.openCommandPalette')}
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    openCommandPalette();
                                                }}
                                                onPointerDown={(event) => event.stopPropagation()}
                                                className={`absolute right-2 top-1/2 z-30 grid -translate-y-1/2 place-items-center rounded-full p-2 transition-colors ${isDaylight ? 'text-black/55 hover:bg-black/10' : 'text-white/65 hover:bg-white/20 hover:text-white'}`}
                                            >
                                                <Command size={20} className="sm:h-[18px] sm:w-[18px]" />
                                            </button>
                                        </div>
                                    )}
                                    <ExpandedView
                                        currentSong={currentSong}
                                        currentQuality={currentQuality}
                                        playerState={playerState}
                                        currentTime={currentTime}
                                        lyricCurrentTime={lyricCurrentTime}
                                        duration={duration}
                                        canTogglePlay={canTogglePlay}
                                        onSeek={onSeek}
                                        onTogglePlay={onTogglePlay}
                                        noTrackText={noTrackText}
                                        primaryColor={primaryColor}
                                        secondaryColor={secondaryColor}
                                        trackColor={trackColor}
                                        isDaylight={isDaylight}
                                        controlsDisabled={controlsDisabled || isPositioning}
                                        trackNavigation={trackNavigation}
                                        slotContext={resolvedSlotContext}
                                        titleSlots={titleSlots}
                                        onCustomizeTitleSlot={titleSlotCustomization.openSlotPicker}
                                        coverUrl={coverUrl}
                                        onOpenCoverPanel={openCoverPanel}
                                        nextUp={nextUp}
                                        isNextUp={isNextUp}
                                    />
                                </CapsuleGlass>
                            ) : (
                                <CapsuleGlass state="rest" isDaylight={isDaylight} accent={primaryColor}>
                                    {/* 收起态也挂信号牌子：轨道让出右侧 86px，牌子宽度定死，不会随状态跳。 */}
                                    <div className="flex w-full items-center gap-2">
                                    <div className="min-w-0 flex-1">
                                    <CapsuleRest
                                        currentTime={currentTime}
                                        duration={duration}
                                        onSeek={onSeek}
                                        onSeekStart={prepareHifiSeek}
                                        coverUrl={coverUrl}
                                        disabled={controlsDisabled || isPositioning}
                                        layoutId={CAPSULE_COVER_LAYOUT_ID}
                                        isPlaying={playerState === PlayerState.PLAYING}
                                        onTogglePlay={
                                            canTogglePlay && !controlsDisabled ? onTogglePlay : undefined
                                        }
                                        prevCoverUrl={neighborCovers.prev}
                                        nextCoverUrl={neighborCovers.next}
                                        // 珠子本身就是「上一首 / 下一首」的按钮：能不能按，跟标题两侧的箭头同一口径。
                                        onPrev={trackNavigation?.canPrev ? trackNavigation.onPrev : undefined}
                                        onNext={trackNavigation?.canNext ? trackNavigation.onNext : undefined}
                                        prevLabel={trackNavigation?.prevLabel}
                                        nextLabel={trackNavigation?.nextLabel}
                                        label={t('player.seekLabel')}
                                    />
                                    </div>
                                    <SignalBadge isDaylight={isDaylight} disabled={controlsDisabled} scale={REST_BADGE_SCALE} />
                                    </div>
                                </CapsuleGlass>
                            )}
                        </motion.div>
                        </LayoutGroup>
                    </motion.div>
                    {/* 音量条是胶囊的兄弟而不是子节点：胶囊自己 overflow:hidden，放里面会被裁掉。 */}
                    {isVolumeBarOpen && volumeBarCallbacks && (
                        <CapsuleVolumeBar
                            {...volumeBarCallbacks}
                            volume={volume}
                            isMuted={isMuted}
                            onClose={() => setIsVolumeBarOpen(false)}
                            onOpenMixer={() => {
                                setIsVolumeBarOpen(false);
                                openAudioWorkspace();
                            }}
                        />
                    )}
                    </div>
                </div>
            </motion.div>
            </motion.div>

            {slotPicker && (
                <PlayerControlSlotPicker
                    anchorRect={slotPicker.anchorRect}
                    index={slotPicker.index}
                    current={slots[slotPicker.index]}
                    slots={slots}
                    onSelect={(actionId) => {
                        slotCustomization.assignSlot(slotPicker.index, actionId);
                        closeSlotPicker();
                    }}
                    onOpenSettings={() => {
                        closeSlotPicker();
                        openSettings('options', 'appearance', null, 'bottomUiSettings', 'playerControlSlots');
                    }}
                    onClose={closeSlotPicker}
                    isDaylight={isDaylight}
                />
            )}

            <StemMixerPanel isDaylight={isDaylight} />
            <AudioWorkspacePanel isDaylight={isDaylight} />
            <LyricsWorkspaceHubPanel isDaylight={isDaylight} />
            <LyricsWorkspacePanel isDaylight={isDaylight} />
            <LyricsBatchExportPanel isDaylight={isDaylight} />
            <LyricsAmllSourcePanel isDaylight={isDaylight} theme={theme} />
            <MetadataWorkspacePanel isDaylight={isDaylight} />

            {titleSlotPicker && (
                <PlayerControlSlotPicker
                    anchorRect={titleSlotPicker.anchorRect}
                    index={titleSlotPicker.index}
                    current={titleSlots[titleSlotPicker.index]}
                    slots={titleSlots}
                    onSelect={(actionId) => {
                        titleSlotCustomization.assignSlot(titleSlotPicker.index, actionId);
                        closeTitleSlotPicker();
                    }}
                    onOpenSettings={() => {
                        closeTitleSlotPicker();
                        openSettings('options', 'appearance', null, 'bottomUiSettings', 'playerControlTitleSlots');
                    }}
                    onClose={closeTitleSlotPicker}
                    isDaylight={isDaylight}
                />
            )}

            <AnimatePresence>
                {isPositioning && (
                    <PlayerBottomBarPositioner
                        maxOffsetPx={maxOffsetPx}
                        accentColor={primaryColor}
                        isDaylight={isDaylight}
                        onReset={() => playerBottomBarLiveOffset.set(PLAYER_BOTTOM_BAR_BASE_OFFSET_PX)}
                        onCommit={handleCommitPositioning}
                        onCancel={cancelPositioning}
                    />
                )}
            </AnimatePresence>

        </>
    );
};

// 展开视图组件
interface ExpandedViewProps {
    currentSong: {
        name: string;
        artists?: ReadonlyArray<{ name: string }>;
        album?: { name: string } | null;
        comment?: string;
    } | null;
    playerState: PlayerState;
    currentTime: MotionValue<number>;
    lyricCurrentTime?: MotionValue<number>;
    duration: number;
    canTogglePlay: boolean;
    onSeek: (time: number) => void;
    onTogglePlay: () => void;
    noTrackText: string;
    primaryColor: string;
    secondaryColor: string;
    trackColor?: string;
    isDaylight?: boolean;
    controlsDisabled?: boolean;
    trackNavigation?: TrackNavigation | null;
    slotContext: PlayerControlSlotContext;
    /** 展开胶囊里歌名右侧那两颗。 */
    titleSlots: PlayerControlTitleSlots;
    onCustomizeTitleSlot: (index: number, anchorRect: DOMRect) => void;
    coverUrl?: string | null;
    /** 按住封面键 500 ms：开封面页。 */
    onOpenCoverPanel?: () => void;
    /** 下一首：混音自报的那一首，或队列里的下一首。 */
    nextUp?: NowPlayingToastSong | null;
    /** 混音已经在为 `nextUp` 铺路（自报）。 */
    isNextUp?: boolean;
    currentQuality?: AudioQualityInfo | null;
}

const ExpandedView: React.FC<ExpandedViewProps> = ({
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
    controlsDisabled = false,
    trackNavigation = null,
    slotContext,
    titleSlots,
    onCustomizeTitleSlot,
    coverUrl = null,
    onOpenCoverPanel,
    nextUp = null,
    isNextUp = false,
    currentQuality = null,
}) => {
    // 紧凑胶囊里的牌子要按比例缩一号（0.85），与 CompactCapsuleContent 保持一致。
    const compactLayout = useBottomDockStore(state => state.layout === 'compact');
    const { t } = useTranslation();
    // 这首歌的歌词是哪一种：形状看粒度、深浅看来源。rest 与 timeline 不挂，
    // 而这里本来就不是 rest（rest 走 CapsuleRest）；timeline 的封面被串走了（coverUrl 为空），
    // 所以用 coverUrl 一起兜住。
    const capsuleLyricsStatus = useLyricsStatusStore(state => state.status);
    const lyricsBadgeTitle = capsuleLyricsStatus.granularity === null
        ? t('lyricsWorkspace.sidecarIngestNoLyrics')
        : [
            capsuleLyricsStatus.granularity === 'word'
                ? t('lyricsWorkspace.lyricsStatusWord')
                : t('lyricsWorkspace.lyricsStatusLine'),
            capsuleLyricsStatus.provenance === 'app'
                ? t('lyricsWorkspace.lyricsStatusApp')
                : t('lyricsWorkspace.lyricsStatusExternal'),
        ].join(' · ');
    // 混音那一圈：0–1 的 MotionValue，逐帧走；没有混音时是 null，环不画。
    const automixProgress = useAutomixProgress();
    // 曲末那 5 秒由 TrackEndCountdownHost 判定，这里只读结果，不自己数时间。
    const countdownActive = useTrackEndCountdownStore(state => state.active);
    // 自报优先、其次曲末窗口；两种都要真的存在下一首，才算有预告可画。
    const previewSong = nextUp !== null && (isNextUp || countdownActive) ? nextUp : null;
    // 副标题：只念文件里的备注（comment）字段，没有就留空。
    // 不再拼「艺人 · 专辑」——那两项在预告下一首时会读成别的歌的歌手，且大多数文件本来就有备注。
    // 必须和标题读同一个对象：读别处的当前曲会慢一拍，切歌后标题换了、备注还留在上一首。
    const songSubtitle = useMemo(() => (currentSong?.comment ?? '').trim(), [currentSong]);
    const qualityBadge = currentQuality && currentQuality.tier !== 'unknown' && previewSong === null && !isNextUp
        ? <QualityBadge tier={currentQuality.tier} spec={currentQuality.spec} size="xs" isDaylight={isDaylight} hideUnknown />
        : null;
    const progressBar = (
        <ProgressBar
            currentTime={currentTime}
            duration={duration}
            onSeek={onSeek}
            onSeekStart={prepareHifiSeek}
            primaryColor={primaryColor}
            secondaryColor={secondaryColor}
            trackColor={trackColor}
            disabled={controlsDisabled}
        />
    );

    const stopCapsuleClick = (event: React.MouseEvent) => {
        // 封面键自己处理点按，别让这一下冒到胶囊上去开命令面板。
        event.stopPropagation();
    };

    return (
        <>
        <div className="capsule__main">
            {/* 时间线形态：封面已经串到竹签上，但这里仍然占着 48px 的位置，
                否则标题、上一首/下一首、右侧槽位会整体左移。 */}
            <span className="relative shrink-0" onClick={stopCapsuleClick}>
                    <CapsuleCoverButton
                        coverUrl={coverUrl}
                        isPlaying={playerState === PlayerState.PLAYING}
                        onTogglePlay={onTogglePlay}
                        disabled={!canTogglePlay || controlsDisabled}
                        isDaylight={Boolean(isDaylight)}
                        layoutId={CAPSULE_COVER_LAYOUT_ID}
                        automixProgress={automixProgress}
                        onLongPress={onOpenCoverPanel}
                        label={playerState === PlayerState.PLAYING ? t('player.pause') : t('player.play')}
                    />
                    {coverUrl ? (
                        <span className="pointer-events-none absolute -bottom-1 -right-1" data-capsule-lyrics-badge="">
                            <LyricsStatusBadge
                                granularity={capsuleLyricsStatus.granularity}
                                provenance={capsuleLyricsStatus.provenance}
                                size={13}
                                title={lyricsBadgeTitle}
                            />
                        </span>
                    ) : null}
                </span>

            <div className="capsule__body">
                <div className="capsule__headline">
                    <div className="capsule__meta">
                        {previewSong !== null ? (
                            <>
                                    <div className="capsule__title" style={{ color: primaryColor }}>
                                            {previewSong.title}
                                    </div>
                                    <div className="capsule__sub">
                                            {[t('ui.stageTrackPillNext'), previewSong.artist].filter(Boolean).join(' · ')}
                                    </div>
                            </>
                        ) : trackNavigation ? (
                            <TrackTitleNavigator
                                title={formatPlaybackSongTitle(currentSong, noTrackText)}
                                shuffle={isShuffleMode(slotContext.playMode)}
                                subtitle={songSubtitle || undefined}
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
                            />
                        ) : (
                            <div className="capsule__meta-row">
                                {qualityBadge ? (
                                    <div className="flex min-w-0 items-center justify-center gap-1">
                                        <div className="capsule__title" style={{ color: primaryColor }}>
                                            {formatPlaybackSongTitle(currentSong, noTrackText)}
                                        </div>
                                        {qualityBadge}
                                    </div>
                                ) : (
                                    <div className="capsule__title" style={{ color: primaryColor }}>
                                        {formatPlaybackSongTitle(currentSong, noTrackText)}
                                    </div>
                                )}
                                {songSubtitle ? (
                                    <div className="capsule__sub" title={songSubtitle}>{songSubtitle}</div>
                                ) : null}
                            </div>
                        )}
                    </div>

                    <CapsuleTitleSlots
                        slots={titleSlots}
                        context={slotContext}
                        primaryColor={primaryColor}
                        isDaylight={isDaylight}
                        controlsDisabled={controlsDisabled}
                        onCustomizeSlot={onCustomizeTitleSlot}
                    />

                </div>

                {/* 进度行尾巴上挂信号牌子：HiFi / Web / 外部播放器都画，宽度定死所以进度条不会被挤动。 */}
                <div className="capsule__progress">
                    <SignalProgressRow className="w-full" isDaylight={isDaylight} disabled={controlsDisabled} scale={compactLayout ? COMPACT_BADGE_SCALE : 1}>
                        {progressBar}
                    </SignalProgressRow>
                </div>
            </div>
        </div>
        </>
    );
};

export default FloatingPlayerControls;
