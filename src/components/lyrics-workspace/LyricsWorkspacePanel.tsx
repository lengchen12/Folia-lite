import React from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import { FloatingPanelFrame, FloatingPanelHeader } from '../floating-base/FloatingPanelFrame';
import { SettingsKitThemeContext, settingsTokens } from '../modal/settings/kit/kitTheme';
import { Button } from '../modal/settings/kit';
import { returnToLyricsHub, useLyricsWorkspaceStore } from '../../stores/useLyricsWorkspaceStore';
import type { Theme } from '../../types';
import LyricsSectionBody from './LyricsSectionBody';

// src/components/lyrics-workspace/LyricsWorkspacePanel.tsx
// 歌词工作台：浮在播放页上的一块玻璃面板。主工作区是纵向时间轴，所以比音频处理工作台更高。
// 壳（玻璃、层级、Esc）全部交给 FloatingPanelFrame；这里只负责标题、左分区与右分区正文。
// 里面的控件是设置窗口那套 kit 原语，所以这里要自带一层 kit 变量（-st-*）：
// 设置窗口在外面时那层变量不存在。
type LyricsWorkspacePanelProps = {
    isDaylight: boolean;
    theme?: Theme;
};

const FALLBACK_PRIMARY = { light: '#18181b', dark: '#f4f4f5' };

const LyricsWorkspacePanel: React.FC<LyricsWorkspacePanelProps> = ({ isDaylight, theme }) => {
    const { t } = useTranslation();
    const open = useLyricsWorkspaceStore(state => state.open);
    const mode = useLyricsWorkspaceStore(state => state.mode);
    const close = useLyricsWorkspaceStore(state => state.closeLyricsWorkspace);
    const title = t(mode === 'translation' ? 'lyricsTranslation.title' : 'lyricsWorkspace.titleTiming');
    const kitTheme = React.useMemo(() => ({ isDaylight, theme }), [isDaylight, theme]);
    const style = React.useMemo<CSSProperties>(() => ({
        '--text-primary': theme?.primaryColor ?? (isDaylight ? FALLBACK_PRIMARY.light : FALLBACK_PRIMARY.dark),
        ...settingsTokens(isDaylight, theme),
    } as CSSProperties), [isDaylight, theme]);

    return (
        <FloatingPanelFrame
            id="lyrics-workspace"
            open={open}
            onClose={close}
            isDaylight={isDaylight}
            label={title}
            testId="lyrics-workspace-panel"
            scrim="none"
            className="w-[1080px] max-w-[96vw] h-[860px] max-h-[94vh]"
        >
            <div className="flex h-full min-h-0 flex-col gap-2 p-4" style={style} data-lyrics-workspace-surface="">
                <FloatingPanelHeader
                    title={title}
                    onClose={close}
                    closeLabel={t('ui.close')}
                />
                <SettingsKitThemeContext.Provider value={kitTheme}>
                    <div>
                        <Button icon={ArrowLeft} onClick={returnToLyricsHub}>
                            {t('lyricsWorkspace.backToHub')}
                        </Button>
                    </div>
                    <div className="flex min-h-0 flex-1">
                        <LyricsSectionBody />
                    </div>
                </SettingsKitThemeContext.Provider>
            </div>
        </FloatingPanelFrame>
    );
};

export default LyricsWorkspacePanel;
