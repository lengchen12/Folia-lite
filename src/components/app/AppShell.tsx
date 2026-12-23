import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { Smartphone, Wallpaper } from 'lucide-react';
import type { Theme } from '../../types';
import { SettingsKitThemeContext } from '../modal/settings/kit/kitTheme';
import { SheetLayerContext } from '../shared/Sheet';
import TitlebarDragZone from '../TitlebarDragZone';
import WindowControls from '../WindowControls';
import ClickThroughMediaControls from './ClickThroughMediaControls';
import type { TransportButtonAction } from './playback/bridges/useTransportCommandRefs';
import { usePlayerOverlayRoot, usePlayerOverlayReservation } from '../../hooks/usePlayerOverlayLayout';
import { usePlayerChromeSettingsStore } from '../../stores/usePlayerChromeSettingsStore';
import {
    CLICK_THROUGH_MEDIA_CONTROLS_GAP,
    CLICK_THROUGH_UNLOCK_BUTTON_GAP,
    CLICK_THROUGH_TITLEBAR_ENTRIES_WIDTH,
    resolveWindowControlsAnchorStyle,
    resolveWindowControlsExtent,
} from '../../utils/clickThroughUnlockHotspot';
import type { FoliumLayoutRect } from '../../types/playerLayout';

// Shared shell for the app container, Electron titlebar, and mounted audio node.
type AppShellProps = {
    appStyle: React.CSSProperties;
    isElectronWindow: boolean;
    hideFullscreenButton: boolean;
    usesCustomWindowChrome: boolean;
    useCustomWindowRadius: boolean;
    showTransparentWindowBorder: boolean;
    isPlayerView: boolean;
    isTitlebarRevealed: boolean;
    alwaysShowMainWindowTitlebar: boolean;
    isMainWindowClickThroughEnabled: boolean;
    showTitlebarWallpaperEntry: boolean;
    onEnterWallpaperMode: () => void;
    onOpenLanRemote?: () => void;
    onClickThroughTransportAction: (action: TransportButtonAction) => void;
    isDaylight: boolean;
    theme: Theme;
    audioElement: React.ReactNode;
    children: React.ReactNode;
};

const TITLEBAR_REVEAL_HEIGHT = 56;
const titlebarRevealArea = (bounds: FoliumLayoutRect): FoliumLayoutRect => ({
    left: bounds.left, top: bounds.top, width: bounds.width, height: TITLEBAR_REVEAL_HEIGHT,
});

// 透明播放窗口的圆角跟 Windows 11 原生窗口一致（8px）。
export const resolveWindowCornerRadius = (): string => '8px';

const AppShell: React.FC<AppShellProps> = ({
    appStyle,
    isElectronWindow,
    hideFullscreenButton,
    usesCustomWindowChrome,
    useCustomWindowRadius,
    showTransparentWindowBorder,
    isPlayerView,
    isTitlebarRevealed,
    alwaysShowMainWindowTitlebar,
    isMainWindowClickThroughEnabled,
    showTitlebarWallpaperEntry,
    onEnterWallpaperMode,
    onOpenLanRemote,
    onClickThroughTransportAction,
    isDaylight,
    theme,
    audioElement,
    children,
}) => {
    const { t } = useTranslation();
    const layoutRootRef = useRef<HTMLDivElement>(null);
    usePlayerOverlayRoot(layoutRootRef, isPlayerView, { top: usesCustomWindowChrome ? TITLEBAR_REVEAL_HEIGHT : 0, right: 0, bottom: 0, left: 0 });
    usePlayerOverlayReservation('window-titlebar-reveal', 'window', titlebarRevealArea, usesCustomWindowChrome);
    // Light or dark and the theme, for the shared parts that colour themselves wherever they open (a dialog's sheet).
    const kitTheme = useMemo(() => ({ isDaylight, theme }), [isDaylight, theme]);
    const [sheetLayer, setSheetLayer] = useState<HTMLDivElement | null>(null);
    const [isWindowMaximized, setIsWindowMaximized] = useState(false);
    const [isWindowFullscreen, setIsWindowFullscreen] = useState(false);
    const hasFullscreenTitlebarButton = isElectronWindow && !hideFullscreenButton;
    const playerHeaderBlur = usePlayerChromeSettingsStore(state => state.playerHeaderBlur);
    // 窗口按钮靠左时，壁纸入口和切歌按钮照镜像排在它们右边，离窗口左缘的距离与靠右时离右缘的一样。
    const titlebarSide = usePlayerChromeSettingsStore(state => state.titlebarSide);
    const leftControls = titlebarSide === 'left';
    const windowControlsExtent = resolveWindowControlsExtent({
        hasFullscreenButton: hasFullscreenTitlebarButton,
    });
    const titlebarEdge = leftControls ? 'left' : 'right';
    const titlebarButtonOffset = windowControlsExtent + CLICK_THROUGH_UNLOCK_BUTTON_GAP;
    const clickThroughMediaOffset = titlebarButtonOffset + CLICK_THROUGH_TITLEBAR_ENTRIES_WIDTH + CLICK_THROUGH_MEDIA_CONTROLS_GAP;
    const titlebarEntryVisibilityClass = showTitlebarWallpaperEntry
        ? 'click-through-interactive pointer-events-auto opacity-100 translate-y-0'
        : 'pointer-events-none opacity-0 -translate-y-1';
    const titlebarEntryToneClass = isDaylight
        ? 'border-black/[0.06] bg-white/40 text-zinc-700 hover:bg-white/80 hover:text-zinc-900 shadow-[0_4px_12px_rgba(0,0,0,0.04)]'
        : 'border-white/15 bg-transparent text-white/75 hover:bg-black/20 hover:text-white';
    const titlebarEntryClassName = `flex h-7 w-7 items-center justify-center rounded-full border shadow-[0_8px_24px_rgba(0,0,0,0.28)] backdrop-blur-md transition-all duration-200 ${titlebarEntryVisibilityClass} ${titlebarEntryToneClass}`;

    useEffect(() => {
        if (!useCustomWindowRadius || !window.electron?.isWindowMaximized) {
            setIsWindowMaximized(false);
            return;
        }

        let isCancelled = false;

        const syncMaximizedState = async () => {
            try {
                const nextValue = await window.electron!.isWindowMaximized();
                if (!isCancelled) {
                    setIsWindowMaximized(nextValue);
                }
            } catch {
                if (!isCancelled) {
                    setIsWindowMaximized(false);
                }
            }
        };

        void syncMaximizedState();
        window.addEventListener('resize', syncMaximizedState);

        return () => {
            isCancelled = true;
            window.removeEventListener('resize', syncMaximizedState);
        };
    }, [useCustomWindowRadius]);

    // 全屏不等于「最大化」，不排除它，透明播放窗口在全屏下仍会保留圆角、露出背后的桌面。
    // 与 WindowControls 一样，先读一次再订阅 enter/leave-full-screen 事件，覆盖菜单和快捷键触发的全屏。
    useEffect(() => {
        if (!useCustomWindowRadius || !window.electron?.isWindowFullscreen) {
            setIsWindowFullscreen(false);
            return;
        }

        let isCancelled = false;
        let fullscreenEventReceived = false;

        const unsubscribe = window.electron!.onWindowFullscreenChanged(fullscreen => {
            fullscreenEventReceived = true;
            if (!isCancelled) {
                setIsWindowFullscreen(fullscreen);
            }
        });

        const syncFullscreenState = async () => {
            try {
                const nextValue = await window.electron!.isWindowFullscreen();
                if (!isCancelled && !fullscreenEventReceived) {
                    setIsWindowFullscreen(nextValue);
                }
            } catch {
                if (!isCancelled && !fullscreenEventReceived) {
                    setIsWindowFullscreen(false);
                }
            }
        };

        void syncFullscreenState();

        return () => {
            isCancelled = true;
            unsubscribe();
        };
    }, [useCustomWindowRadius]);

    const shouldApplyWindowRadius = useCustomWindowRadius && !isWindowMaximized && !isWindowFullscreen;
    const areTitlebarControlsVisible = isTitlebarRevealed || alwaysShowMainWindowTitlebar;
    // 播放页顶栏模糊背景：浅色主题压在深色画面上时，标题栏按钮看不清，开了就给播放页也垫上主页那层磨砂底。
    // 跟着按钮一起出现（悬停顶部或「始终显示标题栏控制按钮」），点击穿透时按钮都藏了，底也不画。
    const showsPlayerHeaderBlur = isPlayerView && playerHeaderBlur && !isMainWindowClickThroughEnabled;
    const shouldRenderTitlebarBackdrop = !isPlayerView || showsPlayerHeaderBlur || (useCustomWindowRadius && !isMainWindowClickThroughEnabled);
    const isTitlebarBackdropVisible = isTitlebarRevealed || (showsPlayerHeaderBlur && alwaysShowMainWindowTitlebar);
    // 开了顶栏模糊时用更实的一层：0.18 的白在深色画面上只会混成深灰，浅色主题的深色按钮照样看不清，
    // 得把底色抬到接近浅色主题的底；深色主题同理压暗。透明窗口原有的 0.18 样式不变。
    const titlebarBackdropClassName = showsPlayerHeaderBlur
        ? `absolute inset-0 backdrop-blur-md border-b ${
            isDaylight
                ? 'bg-white/65 border-black/5 shadow-[0_8px_28px_rgba(0,0,0,0.06)]'
                : 'bg-black/40 border-white/10 shadow-[0_8px_28px_rgba(0,0,0,0.20)]'
        }`
        : `absolute inset-0 backdrop-blur-sm ${
            isDaylight
                ? isPlayerView
                    ? 'bg-white/[0.18] border-b border-white/25 shadow-[0_8px_28px_rgba(0,0,0,0.06)]'
                    : 'bg-white/[0.12] border-b border-white/15'
                : isPlayerView
                    ? 'bg-black/[0.18] border-b border-white/10 shadow-[0_8px_28px_rgba(0,0,0,0.20)]'
                    : ''
        }`;

    return (
        <div
            ref={layoutRootRef}
            data-app-shell-root=""
            className="fixed inset-0 w-full h-full flex flex-col overflow-hidden font-sans transition-colors duration-500"
            style={{
                ...appStyle,
                // 左上角有窗口按钮时（自绘的靠左），墙面左上角那一排（返回、刷新、分区）下移 28px 让开，见 WallBackButton.css。
                ...(usesCustomWindowChrome && leftControls ? { '--window-buttons-drop': '28px' } : null),
                borderRadius: shouldApplyWindowRadius ? resolveWindowCornerRadius() : undefined,
                boxShadow: showTransparentWindowBorder ? 'inset 0 0 0 1px rgba(255,255,255,0.24)' : undefined,
            }}
        >
            {usesCustomWindowChrome && (
                <div className="absolute top-0 left-0 right-0 z-[9999] h-8 pointer-events-none">
                    {shouldRenderTitlebarBackdrop && (
                        <motion.div
                            initial={false}
                            animate={{
                                opacity: isTitlebarBackdropVisible ? 1 : 0,
                            }}
                            transition={{ duration: 0.18, ease: 'easeOut' }}
                            className={titlebarBackdropClassName}
                        />
                    )}
                    <div className="relative h-full">
                        <TitlebarDragZone active={usesCustomWindowChrome} />
                        <div
                            className="pointer-events-auto absolute top-0 z-20 h-full flex items-center gap-[6px]"
                            style={{ WebkitAppRegion: 'no-drag', [titlebarEdge]: titlebarButtonOffset } as React.CSSProperties}
                        >
                            {onOpenLanRemote && (
                                <button
                                    type="button"
                                    aria-label={t('remote.lanRemoteEntry')}
                                    title={t('remote.lanRemoteEntry')}
                                    onClick={onOpenLanRemote}
                                    className={titlebarEntryClassName}
                                >
                                    <Smartphone size={14} />
                                </button>
                            )}
                            <button
                                type="button"
                                aria-label={t('remote.enterWallpaperMode')}
                                title={t('remote.enterWallpaperMode')}
                                onClick={onEnterWallpaperMode}
                                className={titlebarEntryClassName}
                            >
                                <Wallpaper size={14} />
                            </button>
                        </div>
                        {/* 点击穿透时窗口按钮都藏了，切歌按钮放在壁纸入口的左边，跟它一起出现（#471）。
                            右缘离两个入口 6px：入口组离右边 180px/224px、宽 62px，这组宽 86px（位置由 resolveWindowControlsExtent 算）。
                            不放入口右边：那样热区要伸到离右边 84px，压住下面窗口的最小化/最大化按钮。 */}
                        <div
                            className="pointer-events-none absolute top-0 z-20 h-full flex items-center"
                            // 只在点击穿透时扣出不可拖的区域：平时这组按钮不出现，标题栏这一段照常能拖窗口。
                            style={{
                                [titlebarEdge]: clickThroughMediaOffset,
                                ...(isMainWindowClickThroughEnabled ? { WebkitAppRegion: 'no-drag' } : null),
                            } as React.CSSProperties}
                        >
                            <ClickThroughMediaControls
                                visible={isMainWindowClickThroughEnabled && showTitlebarWallpaperEntry}
                                isDaylight={isDaylight}
                                onAction={onClickThroughTransportAction}
                            />
                        </div>
                        <div
                            className="pointer-events-auto absolute top-0 z-10 h-full"
                            style={resolveWindowControlsAnchorStyle(titlebarSide)}
                        >
                            <WindowControls
                                side={titlebarSide}
                                revealed={areTitlebarControlsVisible}
                                isDaylight={isDaylight}
                                isMainWindowClickThroughEnabled={isMainWindowClickThroughEnabled}
                                hideFullscreenButton={hideFullscreenButton}
                            />
                        </div>
                    </div>
                </div>
            )}

            {audioElement}
            <SettingsKitThemeContext.Provider value={kitTheme}>
                <SheetLayerContext.Provider value={sheetLayer}>
                    {children}
                </SheetLayerContext.Provider>
            </SettingsKitThemeContext.Provider>
            {/* Dialogs are drawn here: after every page and window of the app, inside its colour variables. */}
            <div ref={setSheetLayer} />
        </div>
    );
};

export default AppShell;
