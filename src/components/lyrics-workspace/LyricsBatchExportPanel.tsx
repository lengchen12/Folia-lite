import React, { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Download, ListMusic } from 'lucide-react';
import { FloatingPanelFrame, FloatingPanelHeader } from '../floating-base/FloatingPanelFrame';
import { SettingsKitThemeContext, settingsTokens } from '../modal/settings/kit/kitTheme';
import ConfirmDialog from '../shared/ConfirmDialog';
import { useBatchExportStore, type BatchExportTab as BatchExportTabId } from '../../stores/useBatchExportStore';
import { returnToLyricsHub, useLyricsWorkspaceStore } from '../../stores/useLyricsWorkspaceStore';
import type { Theme } from '../../types';
import BatchSelectSongsTab from './batch-export/BatchSelectSongsTab';
import BatchExportTab from './batch-export/BatchExportTab';

// src/components/lyrics-workspace/LyricsBatchExportPanel.tsx
// 歌词批量导出浮窗：选歌 → 导出两步，关闭 / 返回时若有导出在跑先确认中止。
type LyricsBatchExportPanelProps = {
    isDaylight: boolean;
    theme?: Theme;
};

const FALLBACK_PRIMARY = { light: '#18181b', dark: '#f4f4f5' };
type LeaveAction = 'back' | 'close';

const LyricsBatchExportPanel: React.FC<LyricsBatchExportPanelProps> = ({ isDaylight, theme }) => {
    const { t } = useTranslation();
    const open = useLyricsWorkspaceStore(state => state.batchExportOpen);
    const close = useLyricsWorkspaceStore(state => state.closeBatchExport);
    const tab = useBatchExportStore(state => state.tab);
    const setTab = useBatchExportStore(state => state.setTab);
    const loadLibrary = useBatchExportStore(state => state.loadLibrary);
    const resetSession = useBatchExportStore(state => state.resetSession);
    const running = useBatchExportStore(state => state.running);
    const overwritePrompt = useBatchExportStore(state => state.overwritePrompt);
    const confirmOverwrite = useBatchExportStore(state => state.confirmOverwrite);
    const cancelOverwrite = useBatchExportStore(state => state.cancelOverwrite);
    const cancelExport = useBatchExportStore(state => state.cancelExport);
    const [pendingLeave, setPendingLeave] = useState<LeaveAction | null>(null);

    const kitTheme = useMemo(() => ({ isDaylight, theme }), [isDaylight, theme]);
    const style = useMemo<CSSProperties>(() => ({
        '--text-primary': theme?.primaryColor ?? (isDaylight ? FALLBACK_PRIMARY.light : FALLBACK_PRIMARY.dark),
        ...settingsTokens(isDaylight, theme),
    } as CSSProperties), [isDaylight, theme]);

    useEffect(() => {
        if (!open) return;
        void loadLibrary();
        return () => {
            resetSession();
        };
    }, [open, loadLibrary, resetSession]);

    const finishLeave = (action: LeaveAction) => {
        cancelExport();
        setPendingLeave(null);
        if (action === 'back') returnToLyricsHub();
        else close();
    };

    const requestLeave = (action: LeaveAction) => {
        if (running) {
            setPendingLeave(action);
            return;
        }
        finishLeave(action);
    };

    const tabs: ReadonlyArray<{ id: BatchExportTabId; labelKey: string; icon: React.ReactNode }> = [
        { id: 'select', labelKey: 'lyricsWorkspace.batchExport.tabSelect', icon: <ListMusic size={15} strokeWidth={1.8} /> },
        { id: 'export', labelKey: 'lyricsWorkspace.batchExport.tabExport', icon: <Download size={15} strokeWidth={1.8} /> },
    ];

    return (
        <>
            <FloatingPanelFrame
                id="lyrics-batch-export"
                open={open}
                onClose={() => requestLeave('close')}
                isDaylight={isDaylight}
                label={t('lyricsWorkspace.batchExportTitle')}
                testId="lyrics-batch-export-panel"
                scrim="none"
                glassPreset="work-window"
                className="w-[1080px] max-w-[96vw] h-[860px] max-h-[94vh]"
            >
                <div className="flex h-full min-h-0 flex-col gap-3 p-4" style={style} data-batch-export-surface="">
                    <FloatingPanelHeader
                        title={t('lyricsWorkspace.batchExportTitle')}
                        onClose={() => requestLeave('close')}
                        closeLabel={t('ui.close')}
                    />
                    <SettingsKitThemeContext.Provider value={kitTheme}>
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    data-batch-back-to-hub=""
                                    className="flex items-center gap-1.5 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-3 py-1.5 text-[12px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)]"
                                    onClick={() => requestLeave('back')}
                                >
                                    <ArrowLeft size={14} strokeWidth={1.8} />
                                    {t('lyricsWorkspace.backToHub')}
                                </button>
                                <div className="flex items-center gap-1.5" role="tablist" aria-label={t('lyricsWorkspace.batchExportTitle')}>
                                    {tabs.map(tabItem => {
                                        const active = tabItem.id === tab;
                                        return (
                                            <button
                                                key={tabItem.id}
                                                type="button"
                                                role="tab"
                                                aria-selected={active}
                                                data-batch-tab={tabItem.id}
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
                            </div>
                        </div>
                        <div className="flex min-h-0 flex-1 flex-col" role="tabpanel">
                            {tab === 'select'
                                ? <BatchSelectSongsTab />
                                : <BatchExportTab onClose={() => requestLeave('close')} />}
                        </div>
                    </SettingsKitThemeContext.Provider>
                </div>
            </FloatingPanelFrame>

            <ConfirmDialog
                isOpen={Boolean(overwritePrompt)}
                isDaylight={isDaylight}
                title={t('lyricsWorkspace.batchExport.overwriteTitle')}
                description={overwritePrompt ? (
                    <div className="space-y-1.5">
                        <p>
                            {t('lyricsWorkspace.batchExport.overwriteDesc', {
                                total: overwritePrompt.total,
                                count: overwritePrompt.count,
                            })}
                        </p>
                        <ul className="max-h-36 space-y-0.5 overflow-y-auto rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] p-1.5 text-left text-[11px] leading-[16px] text-[color:var(--st-t2)]">
                            {overwritePrompt.paths.map(path => (
                                <li key={path} className="truncate" title={path}>{path}</li>
                            ))}
                        </ul>
                    </div>
                ) : undefined}
                confirmText={t('lyricsWorkspace.batchExport.overwriteConfirm')}
                confirmVariant="danger"
                onConfirm={() => { void confirmOverwrite(); }}
                onClose={cancelOverwrite}
            />

            <ConfirmDialog
                isOpen={pendingLeave !== null}
                isDaylight={isDaylight}
                title={t('lyricsWorkspace.batchExport.abortTitle')}
                description={t('lyricsWorkspace.batchExport.abortDesc')}
                confirmText={t('lyricsWorkspace.batchExport.abortConfirm')}
                cancelText={t('lyricsWorkspace.batchExport.abortCancel')}
                confirmVariant="danger"
                onConfirm={() => {
                    if (pendingLeave) finishLeave(pendingLeave);
                }}
                onClose={() => setPendingLeave(null)}
            />
        </>
    );
};

export default LyricsBatchExportPanel;
