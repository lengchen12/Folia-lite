import React, { useEffect, useMemo } from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Download, ListMusic } from 'lucide-react';
import { FloatingPanelFrame, FloatingPanelHeader } from '../floating-base/FloatingPanelFrame';
import { SettingsKitThemeContext, settingsTokens } from '../modal/settings/kit/kitTheme';
import {
    closeAmllSource,
    returnToLyricsHub,
    useLyricsWorkspaceStore,
} from '../../stores/useLyricsWorkspaceStore';
import {
    useAmllSourceStore,
    type AmllSourceTab,
} from '../../stores/useAmllSourceStore';
import type { Theme } from '../../types';
import AmllSelectSongsTab from './amll/AmllSelectSongsTab';
import AmllFetchPreviewTab from './amll/AmllFetchPreviewTab';

// src/components/lyrics-workspace/LyricsAmllSourcePanel.tsx
// 歌词工作台「AMLL 在线歌词源」浮窗：顶部两个内部页（选歌 / 获取与预览），
// 关闭或返回工作台都会中止批次并经 reset() 清空会话状态（候选、解析、写入标记）。
type LyricsAmllSourcePanelProps = {
    isDaylight: boolean;
    theme?: Theme;
};

const FALLBACK_PRIMARY = { light: '#18181b', dark: '#f4f4f5' };

const LyricsAmllSourcePanel: React.FC<LyricsAmllSourcePanelProps> = ({ isDaylight, theme }) => {
    const { t } = useTranslation();
    const open = useLyricsWorkspaceStore(state => state.amllSourceOpen);
    const tab = useAmllSourceStore(state => state.tab);
    const setTab = useAmllSourceStore(state => state.setTab);
    const reset = useAmllSourceStore(state => state.reset);
    const loadLibrary = useAmllSourceStore(state => state.loadLibrary);

    useEffect(() => {
        if (!open) return undefined;
        void loadLibrary();
        // 关闭或组件卸载时中止批次并清空会话（StrictMode 下重复 setup 也能重新加载）。
        return () => {
            reset();
        };
    }, [open, loadLibrary, reset]);

    const kitTheme = useMemo(() => ({ isDaylight, theme }), [isDaylight, theme]);
    const style = useMemo<CSSProperties>(() => ({
        '--text-primary': theme?.primaryColor ?? (isDaylight ? FALLBACK_PRIMARY.light : FALLBACK_PRIMARY.dark),
        ...settingsTokens(isDaylight, theme),
    } as CSSProperties), [isDaylight, theme]);

    const tabs: ReadonlyArray<{ id: AmllSourceTab; labelKey: string; icon: React.ReactNode }> = [
        { id: 'select', labelKey: 'lyricsWorkspace.amll.tabSelect', icon: <ListMusic size={15} strokeWidth={1.8} /> },
        { id: 'fetch', labelKey: 'lyricsWorkspace.amll.tabFetch', icon: <Download size={15} strokeWidth={1.8} /> },
    ];

    return (
        <FloatingPanelFrame
            id="lyrics-amll-source"
            open={open}
            onClose={closeAmllSource}
            isDaylight={isDaylight}
            label={t('lyricsWorkspace.amll.title')}
            testId="lyrics-amll-source-panel"
            scrim="none"
            glassPreset="work-window"
            className="w-[1080px] max-w-[96vw] h-[860px] max-h-[94vh]"
        >
            <div className="flex h-full min-h-0 flex-col gap-3 p-4" style={style} data-lyrics-amll-surface="">
                <FloatingPanelHeader
                    title={t('lyricsWorkspace.amll.title')}
                    onClose={closeAmllSource}
                    closeLabel={t('ui.close')}
                />
                <SettingsKitThemeContext.Provider value={kitTheme}>
                    <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-1.5" role="tablist" aria-label={t('lyricsWorkspace.amll.title')}>
                            {tabs.map(tabItem => {
                                const active = tabItem.id === tab;
                                return (
                                    <button
                                        key={tabItem.id}
                                        type="button"
                                        role="tab"
                                        aria-selected={active}
                                        data-amll-tab={tabItem.id}
                                        className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12.5px] transition-colors ${active
                                            ? 'border-[color:var(--st-accent)] bg-[var(--st-fill2)] font-medium text-[color:var(--st-t1)]'
                                            : 'border-[color:var(--st-line)] bg-transparent text-[color:var(--st-t2)] hover:bg-[var(--st-fill1)]'}`}
                                        onClick={() => setTab(tabItem.id)}
                                    >
                                        {tabItem.icon}
                                        {t(tabItem.labelKey)}
                                    </button>
                                );
                            })}
                        </div>
                        <button
                            type="button"
                            data-amll-back-to-hub=""
                            className="flex items-center gap-1.5 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-3 py-1.5 text-[12px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)]"
                            onClick={returnToLyricsHub}
                        >
                            <ArrowLeft size={14} strokeWidth={1.8} />
                            {t('lyricsWorkspace.backToHub')}
                        </button>
                    </div>
                    <div className="flex min-h-0 flex-1 flex-col" role="tabpanel">
                        {tab === 'select' ? <AmllSelectSongsTab /> : <AmllFetchPreviewTab />}
                    </div>
                </SettingsKitThemeContext.Provider>
            </div>
        </FloatingPanelFrame>
    );
};

export default LyricsAmllSourcePanel;
