import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Clapperboard, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import type { Theme, ThemeMode, VisualizerMode } from '../../types';
import type { ThemeSourceModel } from '../../hooks/themeControllerState';
import AppearanceSection from '../panelTab/controls/AppearanceSection';
import ThemeNameRow from '../panelTab/controls/ThemeNameRow';
import ThemeSourceRow from '../panelTab/controls/ThemeSourceRow';
import AudioEqualizerDialog from '../panelTab/AudioEqualizerDialog';
import SoundTiles from '../panelTab/controls/SoundTiles';
import SmartBeatSettingsCard from '../visualizer/SmartBeatSettingsCard';
import { useHifiSignalPath } from '../hifi/useHifiSignalPath';
import { GroupLine } from '../panelTab/shell/GroupLine';
import { useEffectsPanelStore } from '../../stores/useEffectsPanelStore';
import { useFloatingPanelHost } from '../floating-base/useFloatingPanelHost';
import { useSettingsModalStore } from '../../stores/useSettingsModalStore';
import { usePlayerBottomBarBottomPx } from '../../hooks/usePlayerBottomBarBottomPx';
import { motion } from 'framer-motion';
import { panelTokens } from '../panelTab/shell/panelTheme';
import { useKitReducedMotion } from '../modal/settings/kit/motion';
import { useVisualizerSettingsStore } from '../../stores/useVisualizerSettingsStore';
import { useThemeSettingsStore } from '../../stores/useThemeSettingsStore';
import { usePlayerChromeSettingsStore } from '../../stores/usePlayerChromeSettingsStore';
import './effectsPanel.css';
import { useGlassSurface } from '../glass/useGlassSurface';

// src/components/effects-panel/EffectsPanel.tsx
// 「歌词可视化」：和「歌曲信息」同一副板子（玻璃、圆角、左下角），装原来「控制」页里的外观那几行
// （场景、歌词样式、背景类型、播放页透明背景、分词），加上主题那两行（来源、当前主题名），
// 以及声音那几块（信号链路、音效器）。右下角那颗按钮去「歌词可视化详情」——完整工作台。

type EffectsPanelProps = {
    theme: Theme;
    isDaylight: boolean;
    /** 歌词样式的动画强度写在主题里，所以改强度要把整个主题交回去。 */
    onThemeChange: (theme: Theme) => void;
    themeSourceModel: ThemeSourceModel;
    onBgModeChange: (mode: ThemeMode) => void;
    hasCustomTheme: boolean;
    defaultTheme: Theme;
    daylightTheme: Theme;
    onToggleDaylight: () => void;
    onGenerateAITheme: () => void;
    isGeneratingTheme: boolean;
    canGenerateAITheme: boolean;
};

const EffectsPanel: React.FC<EffectsPanelProps> = ({
    theme,
    isDaylight,
    onThemeChange,
    themeSourceModel,
    onBgModeChange,
    hasCustomTheme,
    defaultTheme,
    daylightTheme,
    onToggleDaylight,
    onGenerateAITheme,
    isGeneratingTheme,
    canGenerateAITheme,
}) => {
    const { t } = useTranslation();
    const open = useEffectsPanelStore(state => state.open);
    const close = useEffectsPanelStore(state => state.closeEffectsPanel);
    // 临时浮层最多开一个：打开歌词可视化会顶掉队列/那一天。
    useFloatingPanelHost({ id: 'effects', open, onClose: close });
    const openSettings = useSettingsModalStore(state => state.openSettings);
    const visualizerMode = useVisualizerSettingsStore(state => state.visualizerMode);
    const setVisualizerMode = useVisualizerSettingsStore(state => state.handleSetVisualizerMode);
    const useCoverColorBg = useThemeSettingsStore(state => state.useCoverColorBg);
    const toggleCoverColorBg = useThemeSettingsStore(state => state.handleToggleCoverColorBg);
    const transparentPlayerBackground = usePlayerChromeSettingsStore(state => state.transparentPlayerBackground);
    const toggleTransparentPlayerBackground = usePlayerChromeSettingsStore(state => state.handleToggleTransparentPlayerBackground);
    // 这个浮层要当设置套件的「窗口」用：那三行（场景、歌词样式、背景类型）的下拉选择器都是套件的
    // Popover，它只画在最近的 .st-window 里——没有这个类，点三角什么都出不来；套件的 --st-* 变量
    // 也由 panelTokens 给，缺了它们行里的颜色与底色全是空的。
    const hifiSignalPath = useHifiSignalPath();
    const reduced = useKitReducedMotion();
    const tokens = {
        ...panelTokens(isDaylight, theme, reduced),
        // 玻璃面板里不能落实色卡片：让设置套件的卡片底色透出面板本身。
        '--st-card': 'var(--st-fill)',
    } as React.CSSProperties;
    // 底边咬着悬浮播放器的底边：胶囊抬高（用户拖过分隔条）时这一层跟着走，不用另写一份偏移量。
    const bottomPx = usePlayerBottomBarBottomPx();

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            close();
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [open, close]);

    const panelRef = useRef<HTMLElement>(null);
    const glass = useGlassSurface({ preset: 'overlay-panel', targetRef: panelRef, daylight: isDaylight });
    if (!open) return null;

    return (
        <motion.aside
            ref={panelRef}
            className="effects-panel st-window"
            style={{ ...tokens, ...glass.style, bottom: bottomPx }}
            data-daylight={isDaylight}
            data-glass={glass.on ? 'on' : 'off'}
            role="dialog"
            aria-label={t('panel.effects')}
        >
            {glass.defs}
            <header className="effects-panel__head">
                <span className="effects-panel__title">
                    <Sparkles size={14} />
                    {t('panel.effects')}
                </span>
                <div className="effects-panel__actions">
                    {/* 场景的「更多设置」原本藏在下拉里，现在搬到这儿；和右边那颗详情键用不同图标区分。 */}
                    <button
                        type="button"
                        className="effects-panel__close"
                        onClick={() => {
                            close();
                            openSettings('options', 'scene');
                        }}
                        aria-label={t('ui.sceneSettings')}
                        title={t('ui.sceneSettings')}
                    >
                        <Clapperboard size={14} />
                    </button>
                    <button
                        type="button"
                        className="effects-panel__close"
                        onClick={() => {
                            close();
                            openSettings('options', 'visualizer', 'visualizer');
                        }}
                        aria-label={t('panel.effectsDetail')}
                        title={t('panel.effectsDetail')}
                    >
                        <SlidersHorizontal size={14} />
                    </button>
                    <button
                        type="button"
                        className="effects-panel__close"
                        onClick={close}
                        aria-label={t('panel.close')}
                        title={t('panel.close')}
                    >
                        <X size={14} />
                    </button>
                </div>
            </header>
            <div className="effects-panel__body">
                <AppearanceSection
                    theme={theme}
                    onThemeChange={onThemeChange}
                    isDaylight={isDaylight}
                    visualizerMode={visualizerMode}
                    onVisualizerModeChange={(mode: VisualizerMode) => setVisualizerMode(mode)}
                    useCoverColorBg={useCoverColorBg}
                    onToggleCoverColorBg={toggleCoverColorBg}
                    transparentPlayerBackground={transparentPlayerBackground}
                    onToggleTransparentPlayerBackground={toggleTransparentPlayerBackground}
                    onClosePanel={close}
                    variant="inline"
                />
                <GroupLine />
                <ThemeSourceRow
                    themeSourceModel={themeSourceModel}
                    onBgModeChange={onBgModeChange}
                    hasCustomTheme={hasCustomTheme}
                    defaultTheme={defaultTheme}
                    daylightTheme={daylightTheme}
                    isDaylight={isDaylight}
                />
                <ThemeNameRow
                    theme={theme}
                    themeSourceModel={themeSourceModel}
                    defaultTheme={defaultTheme}
                    daylightTheme={daylightTheme}
                    onGenerateAITheme={onGenerateAITheme}
                    isGeneratingTheme={isGeneratingTheme}
                    canGenerateAITheme={canGenerateAITheme}
                    isDaylight={isDaylight}
                    onToggleDaylight={onToggleDaylight}
                />
                {/* HiFi 上的「信号链路」不再放这里：它已经在悬浮播放器那颗徽标上，点了就从那里开。 */}
                {!hifiSignalPath && (
                    <>
                        <GroupLine />
                        <SoundTiles />
                    </>
                )}
                <GroupLine />
                <SmartBeatSettingsCard t={t} />
                <AudioEqualizerDialog isDaylight={isDaylight} />
            </div>
        </motion.aside>
    );
};

export default EffectsPanel;
