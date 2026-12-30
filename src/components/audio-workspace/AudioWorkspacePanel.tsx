import React from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { FloatingPanelFrame, FloatingPanelHeader } from '../floating-base/FloatingPanelFrame';
import { SettingsKitThemeContext, settingsTokens } from '../modal/settings/kit/kitTheme';
import { useAudioWorkspaceStore } from '../../stores/useAudioWorkspaceStore';
import type { Theme } from '../../types';
import AudioQuickStrip from './AudioQuickStrip';
import AudioSectionRail from './AudioSectionRail';
import AudioSectionBody from './AudioSectionBody';

// src/components/audio-workspace/AudioWorkspacePanel.tsx
// 音频处理工作台：浮在播放页上的一块玻璃面板，1060×780。壳（玻璃、层级、Esc）全部交给
// FloatingPanelFrame；这里只负责标题、快速条、左侧分区与右侧分区正文。
//
// 里面的控件是设置窗口那套 kit 原语，所以这里要自己带上一层 kit 变量（--st-*）：设置窗口
// 在外面时那层变量不存在。文本色跟当前主题，其余按昼夜两套（同 panelTab 的做法）。

type AudioWorkspacePanelProps = {
    isDaylight: boolean;
    theme?: Theme;
};

const FALLBACK_PRIMARY = { light: '#18181b', dark: '#f4f4f5' };

const AudioWorkspacePanel: React.FC<AudioWorkspacePanelProps> = ({ isDaylight, theme }) => {
    const { t } = useTranslation();
    const open = useAudioWorkspaceStore(state => state.open);
    const close = useAudioWorkspaceStore(state => state.closeAudioWorkspace);
    const title = t('audioWorkspace.title');
    const kitTheme = React.useMemo(() => ({ isDaylight, theme }), [isDaylight, theme]);
    const style = React.useMemo<CSSProperties>(() => ({
        '--text-primary': theme?.primaryColor ?? (isDaylight ? FALLBACK_PRIMARY.light : FALLBACK_PRIMARY.dark),
        ...settingsTokens(isDaylight, theme),
        // 这个面板本身是液态玻璃：设置里的卡片底色（--st-card 是实色）会在玻璃上糊出一块板子。
        // 组件面板里各分区本来就有的 --st-fill 才是「落在玻璃上」的那层，卡片改用它。
        '--st-card': 'var(--st-fill)',
    } as CSSProperties), [isDaylight, theme]);

    return (
        <FloatingPanelFrame
            id="audio-workspace"
            open={open}
            onClose={close}
            isDaylight={isDaylight}
            label={title}
            testId="audio-workspace-panel"
            scrim="none"
            glassPreset="work-window"
            className="w-[1060px] max-w-[94vw] h-[780px] max-h-[90vh]"
        >
            <div className="st-window flex h-full min-h-0 flex-col gap-2 p-4" style={style} data-audio-workspace-surface="">
                <FloatingPanelHeader
                    title={title}
                    onClose={close}
                    closeLabel={t('ui.close')}
                />
                <AudioQuickStrip />
                <SettingsKitThemeContext.Provider value={kitTheme}>
                    <div className="flex min-h-0 flex-1 pt-1">
                        <AudioSectionRail />
                        <AudioSectionBody />
                    </div>
                </SettingsKitThemeContext.Provider>
            </div>
        </FloatingPanelFrame>
    );
};

export default AudioWorkspacePanel;
