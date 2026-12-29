import React, { useMemo } from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Languages, Layers, Pencil, Type } from 'lucide-react';
import { FloatingPanelFrame, FloatingPanelHeader } from '../floating-base/FloatingPanelFrame';
import { SettingsKitThemeContext, settingsTokens } from '../modal/settings/kit/kitTheme';
import { FiaEditorContext } from '../fiaEditor/FiaEditorHost';
import { currentLyricsEditorRequest, editableSource } from '../fiaEditor/EditLyricsButton';
import { usePlaybackStore } from '../../stores/usePlaybackStore';
import {
    openAmllSource,
    openBatchExport,
    openLyricsWorkspace,
    openLyricsTranslationWorkspace,
    closeLyricsHub,
    useLyricsWorkspaceStore,
} from '../../stores/useLyricsWorkspaceStore';
import type { Theme } from '../../types';
import './LyricsWorkspaceHubPanel.css';

// src/components/lyrics-workspace/LyricsWorkspaceHubPanel.tsx
// 歌词工作台的总入口：四张卡片分别进入逐字稿、翻译、AMLL 在线获取与批量导出。
// 子浮窗都由各自面板的 FloatingPanelFrame 管理，进入子页时本浮窗先关掉。
type LyricsWorkspaceHubPanelProps = {
    isDaylight: boolean;
    theme?: Theme;
};

const FALLBACK_PRIMARY = { light: '#18181b', dark: '#f4f4f5' };

type HubCard = {
    id: 'timing' | 'translation' | 'amll-source' | 'batch-export' | 'fia';
    icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
    titleKey: string;
    descKey: string;
    onSelect: () => void;
    disabled?: boolean;
};

const LyricsWorkspaceHubPanel: React.FC<LyricsWorkspaceHubPanelProps> = ({ isDaylight, theme }) => {
    const { t } = useTranslation();
    const open = useLyricsWorkspaceStore(state => state.hubOpen);
    const close = useLyricsWorkspaceStore(state => state.closeLyricsHub);
    const openEditor = React.useContext(FiaEditorContext);
    const hasEditableLyrics = usePlaybackStore(state => Boolean(
        state.currentSong && !state.transitionDisplay && editableSource(state.lyrics)?.lines.length,
    ));
    const kitTheme = useMemo(() => ({ isDaylight, theme }), [isDaylight, theme]);
    const style = useMemo<CSSProperties>(() => ({
        '--text-primary': theme?.primaryColor ?? (isDaylight ? FALLBACK_PRIMARY.light : FALLBACK_PRIMARY.dark),
        ...settingsTokens(isDaylight, theme),
    } as CSSProperties), [isDaylight, theme]);

    const cards: HubCard[] = [
        {
            id: 'timing',
            icon: Type,
            titleKey: 'lyricsWorkspace.hubTimingTitle',
            descKey: 'lyricsWorkspace.hubTimingDesc',
            onSelect: () => openLyricsWorkspace('timing'),
        },
        {
            id: 'translation',
            icon: Languages,
            titleKey: 'lyricsWorkspace.hubTranslationTitle',
            descKey: 'lyricsWorkspace.hubTranslationDesc',
            onSelect: () => openLyricsTranslationWorkspace(),
        },
        {
            id: 'amll-source',
            icon: Download,
            titleKey: 'lyricsWorkspace.hubAmllTitle',
            descKey: 'lyricsWorkspace.hubAmllDesc',
            onSelect: openAmllSource,
        },
        {
            id: 'batch-export',
            icon: Layers,
            titleKey: 'lyricsWorkspace.hubBatchTitle',
            descKey: 'lyricsWorkspace.hubBatchDesc',
            onSelect: openBatchExport,
        },
        {
            id: 'fia',
            icon: Pencil,
            titleKey: 'lyricsWorkspace.hubFiaTitle',
            descKey: 'lyricsWorkspace.hubFiaDesc',
            disabled: !openEditor || !hasEditableLyrics,
            onSelect: () => {
                const request = currentLyricsEditorRequest();
                if (!openEditor || !request) return;
                closeLyricsHub();
                openEditor(request);
            },
        },
    ];

    return (
        <FloatingPanelFrame
            id="lyrics-hub"
            open={open}
            onClose={close}
            isDaylight={isDaylight}
            label={t('lyricsWorkspace.title')}
            testId="lyrics-hub-panel"
            scrim="none"
            glassPreset="work-window"
            className="w-[760px] max-w-[94vw] max-h-[90vh]"
        >
            <div className="flex h-full min-h-0 flex-col gap-4 p-4" style={style} data-lyrics-hub-surface="">
                <div className="flex items-start justify-between gap-4">
                    <div>
                        <FloatingPanelHeader
                            title={t('lyricsWorkspace.title')}
                            subtitle={t('lyricsWorkspace.hubSubtitle')}
                            onClose={close}
                            closeLabel={t('ui.close')}
                        />
                    </div>
                </div>
                <SettingsKitThemeContext.Provider value={kitTheme}>
                    <div className="grid grid-cols-2 gap-3" data-lyrics-hub-grid="">
                        {cards.map(card => {
                            const Icon = card.icon;
                            return (
                                <button
                                    key={card.id}
                                    type="button"
                                    className="lyrics-hub-card"
                                    data-lyrics-hub-card={card.id}
                                    onClick={card.onSelect}
                                    disabled={card.disabled}
                                >
                                    <span className="lyrics-hub-card__icon" aria-hidden="true">
                                        <Icon size={20} strokeWidth={1.7} />
                                    </span>
                                    <span className="lyrics-hub-card__text">
                                        <span className="lyrics-hub-card__title">{t(card.titleKey)}</span>
                                        <span className="lyrics-hub-card__desc">{t(card.descKey)}</span>
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </SettingsKitThemeContext.Provider>
            </div>
        </FloatingPanelFrame>
    );
};

export default LyricsWorkspaceHubPanel;
