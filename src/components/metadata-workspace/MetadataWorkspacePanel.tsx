import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDownToLine, ExternalLink, RefreshCw } from 'lucide-react';
import { FloatingPanelFrame, FloatingPanelHeader } from '../floating-base/FloatingPanelFrame';
import { SettingsKitThemeContext, settingsTokens } from '../modal/settings/kit/kitTheme';
import { useMetadataWorkspaceStore, type MetadataWorkspaceSection } from '../../stores/useMetadataWorkspaceStore';
import { useSettingsModalStore } from '../../stores/useSettingsModalStore';
import { musicTagPath } from '../../stores/useIntegrationSettingsStore';
import { setStatusMessage } from '../../stores/useStatusMessageStore';
import type { Theme } from '../../types';
import type { CoverSizeMap, MetadataRow, MetadataWorkspaceData } from '../../services/metadata/metadataWorkspace';
import {
    applyCoverSizes,
    loadMetadataWorkspace,
    measureCoverSizes,
    readCoverSizes,
} from '../../services/metadata/metadataWorkspace';
import OverviewSection from './OverviewSection';
import IssuesSection from './IssuesSection';
import ArtistsSection from './ArtistsSection';
import { Btn, Hint } from './ui';
import SidecarSyncDialog from './SidecarSyncDialog';
import { LOCAL_MUSIC_SCAN_PROGRESS_EVENT, LOCAL_MUSIC_UPDATED_EVENT } from '../../services/localMusicService';

// src/components/metadata-workspace/MetadataWorkspacePanel.tsx
// 元数据工作台：浮在播放页上的一块玻璃面板，和歌词工作台同一个壳（FloatingPanelFrame）。
//
// 数据只在这里读一次：两个分区看的是同一批行，「总览里筛出来的」和「筛查里列出来的」必须是
// 同一份东西，否则用户会以为是两个库。封面尺寸是唯一的例外——它要解码，所以由「筛查」页
// 按下按钮后再补量，量完只重算问题、不重读曲库。
type MetadataWorkspacePanelProps = {
    isDaylight: boolean;
    theme?: Theme;
};

const FALLBACK_PRIMARY = { light: '#18181b', dark: '#f4f4f5' };

const TABS: Array<{ id: MetadataWorkspaceSection; labelKey: string }> = [
    { id: 'overview', labelKey: 'metadataWorkspace.tabOverview' },
    { id: 'issues', labelKey: 'metadataWorkspace.tabIssues' },
    { id: 'artists', labelKey: 'metadataWorkspace.tabArtists' },
];

const MetadataWorkspacePanel: React.FC<MetadataWorkspacePanelProps> = ({ isDaylight, theme }) => {
    const { t } = useTranslation();
    const open = useMetadataWorkspaceStore(state => state.open);
    const section = useMetadataWorkspaceStore(state => state.section);
    const setSection = useMetadataWorkspaceStore(state => state.setSection);
    const close = useMetadataWorkspaceStore(state => state.closeMetadataWorkspace);
    const openSettings = useSettingsModalStore(state => state.openSettings);

    const [data, setData] = useState<MetadataWorkspaceData | null>(null);
    const [loading, setLoading] = useState(false);
    const [coverSizes, setCoverSizes] = useState<CoverSizeMap>(() => readCoverSizes());
    const [measuring, setMeasuring] = useState<{ done: number; total: number } | null>(null);
    // 批量「用外挂替换曲库里的歌词」：面板内的覆盖层，不占新的浮层 id。
    const [sidecarSyncOpen, setSidecarSyncOpen] = useState(false);

    // 读一次要扫全库（1687 行 + 重复/异体标注），所以后台触发的重读要满足两件事：落伍的快照不许
    // 覆盖新的（loadSeq），并且不翻「正在读」的加载态（quiet）——否则面板会一直闪。
    const loadSeq = useRef(0);
    const reload = useCallback(async (quiet = false) => {
        const seq = ++loadSeq.current;
        if (!quiet) setLoading(true);
        try {
            const next = await loadMetadataWorkspace();
            if (seq === loadSeq.current) setData(next);
        } finally {
            if (seq === loadSeq.current && !quiet) setLoading(false);
        }
    }, []);

    // 每次打开都重读一次：曲库可能在面板关着的时候被扫描过，缓存的行与统计数字就过期了。
    // （原来只在「第一次打开」读，于是刷新曲库后进来看到的还是旧快照。）
    useEffect(() => {
        if (!open) return;
        void reload();
    }, [open, reload]);

    // 面板开着的时候曲库又变了（扫描完成、删歌、重扫文件夹），也要跟着重读——但只读一次：
    // 一次扫描会连着改库好几次，中间那几遍读出来的是半成品（问题数从一千多往下掉，就是这个）。
    const hydratingRef = useRef(false);
    useEffect(() => {
        if (!open) return;
        let timer: number | null = null;
        const onLibraryUpdated = (): void => {
            if (timer !== null) return;
            timer = window.setTimeout(() => {
                timer = null;
                // 还在补元数据就先不读：等补完那一下（下面的进度监听）再读，读到的才是定稿。
                if (!hydratingRef.current) void reload(true);
            }, 600);
        };
        window.addEventListener(LOCAL_MUSIC_UPDATED_EVENT, onLibraryUpdated);
        return () => {
            if (timer !== null) window.clearTimeout(timer);
            window.removeEventListener(LOCAL_MUSIC_UPDATED_EVENT, onLibraryUpdated);
        };
    }, [open, reload]);

    const [hydrating, setHydrating] = useState<{ done: number; total: number } | null>(null);
    useEffect(() => {
        if (!open) return;
        const onProgress = (event: Event): void => {
            const detail = (event as CustomEvent<{ active?: boolean; completedSongs?: number; totalSongs?: number }>).detail;
            const active = Boolean(detail.active);
            hydratingRef.current = active;
            setHydrating(active ? { done: detail.completedSongs ?? 0, total: detail.totalSongs ?? 0 } : null);
            // 补库结束：这时候读一次，得到的就是落定的数字。
            if (!active) void reload(true);
        };
        window.addEventListener(LOCAL_MUSIC_SCAN_PROGRESS_EVENT, onProgress);
        return () => window.removeEventListener(LOCAL_MUSIC_SCAN_PROGRESS_EVENT, onProgress);
    }, [open, reload]);

    const rows = useMemo<MetadataRow[]>(
        () => (data ? applyCoverSizes(data.rows, coverSizes) : []),
        [data, coverSizes],
    );

    const measureCovers = useCallback(async () => {
        if (!data) return;
        setMeasuring({ done: 0, total: 0 });
        try {
            const sizes = await measureCoverSizes(data.rows, (done, total) => setMeasuring({ done, total }));
            setCoverSizes(sizes);
        } finally {
            setMeasuring(null);
        }
    }, [data]);

    // MusicTag is not bundled: the user installs it and points at it once. Without a path the
    // link is a way into that setting rather than a dead end.
    const openMusicTag = useCallback(async () => {
        const target = musicTagPath();
        if (!target) {
            close();
            openSettings('options', 'app', null, 'externalToolsSettings', 'musicTagPath');
            return;
        }
        const opened = await window.electron?.openExternalTool(target);
        if (!opened) {
            setStatusMessage({ type: 'error', text: t('metadataWorkspace.musicTagMissing'), durationMs: 4000 });
        }
    }, [close, openSettings, t]);

    const title = t('metadataWorkspace.title');
    const kitTheme = useMemo(() => ({ isDaylight, theme }), [isDaylight, theme]);
    const style = useMemo<CSSProperties>(() => ({
        '--text-primary': theme?.primaryColor ?? (isDaylight ? FALLBACK_PRIMARY.light : FALLBACK_PRIMARY.dark),
        ...settingsTokens(isDaylight, theme),
    } as CSSProperties), [isDaylight, theme]);

    return (
        <FloatingPanelFrame
            id="metadata-workspace"
            open={open}
            onClose={close}
            isDaylight={isDaylight}
            label={title}
            testId="metadata-workspace-panel"
            scrim="none"
            className="w-[1120px] max-w-[96vw] h-[760px] max-h-[94vh]"
        >
            <div className="flex h-full min-h-0 flex-col gap-2 p-4" style={style} data-metadata-workspace-surface="">
                <FloatingPanelHeader
                    title={title}
                    onClose={close}
                    closeLabel={t('ui.close')}
                />
                <SettingsKitThemeContext.Provider value={kitTheme}>
                    <div className="flex shrink-0 items-center gap-1.5">
                        {TABS.map(tab => (
                            <button
                                key={tab.id}
                                type="button"
                                data-metadata-tab={tab.id}
                                data-active={section === tab.id ? 'true' : 'false'}
                                onClick={() => setSection(tab.id)}
                                className={`rounded-lg px-3 py-1.5 text-[12.5px] leading-5 transition-colors ${
                                    section === tab.id
                                        ? 'bg-[var(--st-fill2)] text-[color:var(--st-t1)]'
                                        : 'text-[color:var(--st-t3)] hover:bg-[var(--st-fill1)] hover:text-[color:var(--st-t2)]'
                                }`}
                            >
                                {t(tab.labelKey)}
                            </button>
                        ))}
                        <span className="ml-auto flex items-center gap-2">
                            <Hint>
                                {measuring
                                    ? t('metadataWorkspace.measuring', { done: measuring.done, total: measuring.total })
                                    : hydrating
                                        ? t('metadataWorkspace.hydrating', { done: hydrating.done, total: hydrating.total })
                                        : t('metadataWorkspace.countAll', { n: rows.length })}
                            </Hint>
                            <Btn testId="metadata-sidecar-sync" onClick={() => setSidecarSyncOpen(true)}>
                                <ArrowDownToLine size={13} />
                                {t('metadataWorkspace.sidecarSyncEntry')}
                            </Btn>
                            <Btn testId="metadata-open-music-tag" onClick={() => { void openMusicTag(); }}>
                                <ExternalLink size={13} />
                                {t('metadataWorkspace.openMusicTag')}
                            </Btn>
                            <Btn testId="metadata-refresh" onClick={() => { void reload(); }} disabled={loading}>
                                <RefreshCw size={13} />
                                {t('metadataWorkspace.refresh')}
                            </Btn>
                        </span>
                    </div>
                    <div className="flex min-h-0 flex-1 flex-col" data-metadata-workspace-body="">
                        {section === 'artists' ? (
                            <ArtistsSection />
                        ) : section === 'overview' ? (
                            <OverviewSection rows={rows} playlists={data?.playlists ?? []} loading={loading} />
                        ) : (
                            <IssuesSection
                                rows={rows}
                                loading={loading}
                                measuring={measuring !== null}
                                measured={Object.keys(coverSizes).length > 0}
                                onMeasureCovers={() => { void measureCovers(); }}
                            />
                        )}
                    </div>
                </SettingsKitThemeContext.Provider>
                <SidecarSyncDialog isOpen={sidecarSyncOpen} onClose={() => setSidecarSyncOpen(false)} />
            </div>
        </FloatingPanelFrame>
    );
};

export default MetadataWorkspacePanel;
