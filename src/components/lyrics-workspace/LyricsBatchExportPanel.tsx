import React, { useMemo } from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import { FloatingPanelFrame, FloatingPanelHeader } from '../floating-base/FloatingPanelFrame';
import { SettingsKitThemeContext, settingsTokens } from '../modal/settings/kit/kitTheme';
import { Button } from '../modal/settings/kit';
import { returnToLyricsHub, useLyricsWorkspaceStore } from '../../stores/useLyricsWorkspaceStore';
import type { Theme } from '../../types';

// src/components/lyrics-workspace/LyricsBatchExportPanel.tsx
// 批量导出逐字稿：本轮只提供占位与服务端无关的导航，不实现导出逻辑。
type LyricsBatchExportPanelProps = {
    isDaylight: boolean;
    theme?: Theme;
};

const FALLBACK_PRIMARY = { light: '#18181b', dark: '#f4f4f5' };

const LyricsBatchExportPanel: React.FC<LyricsBatchExportPanelProps> = ({ isDaylight, theme }) => {
    const { t } = useTranslation();
    const open = useLyricsWorkspaceStore(state => state.batchExportOpen);
    const close = useLyricsWorkspaceStore(state => state.closeBatchExport);
    const kitTheme = useMemo(() => ({ isDaylight, theme }), [isDaylight, theme]);
    const style = useMemo<CSSProperties>(() => ({
        '--text-primary': theme?.primaryColor ?? (isDaylight ? FALLBACK_PRIMARY.light : FALLBACK_PRIMARY.dark),
        ...settingsTokens(isDaylight, theme),
    } as CSSProperties), [isDaylight, theme]);

    return (
        <FloatingPanelFrame
            id="lyrics-batch-export"
            open={open}
            onClose={close}
            isDaylight={isDaylight}
            label={t('lyricsWorkspace.batchExportTitle')}
            testId="lyrics-batch-export-panel"
            scrim="none"
            glassPreset="work-window"
            className="w-[640px] max-w-[94vw] max-h-[90vh]"
        >
            <div className="flex h-full min-h-0 flex-col gap-3 p-4" style={style}>
                <FloatingPanelHeader
                    title={t('lyricsWorkspace.batchExportTitle')}
                    onClose={close}
                    closeLabel={t('ui.close')}
                />
                <SettingsKitThemeContext.Provider value={kitTheme}>
                    <Button icon={ArrowLeft} onClick={returnToLyricsHub}>
                        {t('lyricsWorkspace.backToHub')}
                    </Button>
                    <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-[var(--st-line2)] px-6 py-12 text-center text-sm text-[var(--st-t2)]">
                        {t('lyricsWorkspace.batchExportPlaceholder')}
                    </div>
                </SettingsKitThemeContext.Provider>
            </div>
        </FloatingPanelFrame>
    );
};

export default LyricsBatchExportPanel;
