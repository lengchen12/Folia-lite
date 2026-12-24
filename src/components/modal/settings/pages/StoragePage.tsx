import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ConfirmDialog from '../../../shared/ConfirmDialog';
import { clearCacheOnly, resetAppData } from '../../../../services/db';
import { listHiddenSongIds, rebuildLocalLibraryMetadata, unhideSongsByIds } from '../../../../services/localMusicService';
import { PLAY_EVENT_BYTES, clearPlayEvents, countPlayEvents } from '../../../../services/history/historyMaintenance';
import {
    clearLocalFavorites,
    clearLocalPlaylists,
    clearPlayStatistics,
    clearTasteModel,
    countLocalUserData,
    type LocalUserDataCounts,
} from '../../../../services/localUserData';
import { sweepOrphanArtifacts } from '../../../../services/artifactHousekeeping';
import {
    clearSpectrumCache,
    getSpectrumCacheStats,
    type SpectrumCacheStats,
} from '../../../../services/spectrum/spectrumClient';
import { formatBytes, useStorageUsage, type CoverStorageUsage } from './storage/useStorageUsage';
import { closeSettings } from '../../../../stores/useSettingsModalStore';
import { Button, Group, Row, Value, useSettingsKitTheme, type SettingsOptionDef } from '../kit';
import { openLyricExportDialog } from '../../../../stores/useLyricExportDialogStore';
import { openLyricsRebuild } from '../../../../stores/useLyricsRebuildPanelStore';
import { openSongMatch } from '../../../../stores/useSongMatchPanelStore';
import { openFileReconcile } from '../../../../stores/useFileReconcilePanelStore';
import { setStatusMessage } from '../../../../stores/useStatusMessageStore';
import { useSettingsPage } from './settingsPageContext';
import FolderWatchGroup from './storage/FolderWatchGroup';
import IgnoreRulesGroup from './storage/IgnoreRulesGroup';
import { CACHE_ROWS, CACHES, MAINTENANCE, O, USER_DATA } from './storage/options';

// src/components/modal/settings/pages/StoragePage.tsx
// The 应用数据 page answers three questions, as three cards:
//
// 应用缓存 — what the app can throw away and rebuild: covers, analysis results, the volume-balance
// table, the Chromium cache, logs and the artifacts directory. Nothing here is the listener's, so
// every row clears on its own without a dialog.
//
// 用户数据 — what only the listener has: the play history detail, playlists, favorites, statistics,
// the taste model, and the lyrics they exported. Every one of those asks before it deletes.
//
// 维护 — actions that rewrite part of the library (metadata, lyrics, old-song matching). They are
// not data of their own, so they live on their own card instead of blurring the two above.
//
// The sizes of the four cache tables come from the settings dialog's own state; the covers are files
// in userData, so that row measures the directory, which is why it is the only row here that can say
// how much it will actually free.

export const OPTIONS: SettingsOptionDef[] = [
    ...Object.values(O).filter(row => row.group.id !== 'importExportTitle'),
    ...CACHE_ROWS.map(row => row.option),
];

/** The five rows of the 用户数据 card that delete something; one dialog serves them all. */
type UserDataAction = 'history' | 'playlists' | 'favorites' | 'stats' | 'taste';

const PENDING_TITLE: Record<UserDataAction, string> = {
    history: 'options.historyDetail',
    playlists: 'options.userPlaylists',
    favorites: 'options.userFavorites',
    stats: 'options.userStats',
    taste: 'options.userTaste',
};

const PENDING_CONFIRM: Record<UserDataAction, string> = {
    history: 'options.confirmClearHistoryDetail',
    playlists: 'options.confirmClearPlaylists',
    favorites: 'options.confirmClearFavorites',
    stats: 'options.confirmClearStats',
    taste: 'options.confirmClearTaste',
};

const StoragePage: React.FC = () => {
    const { t } = useTranslation();
    const { isElectron, viewProps } = useSettingsPage();
    const { isDaylight } = useSettingsKitTheme();
    const { cacheSizes, isCleaning, onClear } = viewProps.storage;
    // Re-measured after anything clears, so the numbers follow the buttons.
    const [usageKey, setUsageKey] = useState(0);
    const usage = useStorageUsage(isElectron, usageKey);
    const [clearingAll, setClearingAll] = useState<'no' | 'asking' | 'running'>('no');
    const [clearingCaches, setClearingCaches] = useState<'no' | 'asking' | 'running'>('no');
    const [clearingChromium, setClearingChromium] = useState(false);
    const [clearingLogs, setClearingLogs] = useState(false);
    // 影子频谱：一首一份频段文件，磁盘目录不在 Dexie 里，所以这一行的数字走频谱宿主去量。
    const [spectrum, setSpectrum] = useState<SpectrumCacheStats | null>(null);
    const [clearingSpectrum, setClearingSpectrum] = useState(false);
    // One dialog serves the five user-data rows: which one was asked for, and whether it is running.
    const [pending, setPending] = useState<UserDataAction | null>(null);
    const [clearingUser, setClearingUser] = useState<UserDataAction | null>(null);
    const [counts, setCounts] = useState<LocalUserDataCounts | null>(null);
    const [sweep, setSweep] = useState<{ orphans: number; removed: number } | 'running' | null>(null);
    // 播放历史的明细行数：null 表示还没读完，0 表示没有明细可清（按钮随之禁用）。
    const [detailRows, setDetailRows] = useState<number | null>(null);
    // 重构元数据：重读标签与歌词，只更新已有行，不新建条目、不碰播放历史。
    const [rebuild, setRebuild] = useState<'idle' | 'asking' | 'running'>('idle');
    const [rebuilt, setRebuilt] = useState<number | null>(null);
    // 隐藏的歌曲：行与全部数据都在，只是被藏起来了。打开页面时读一次数量，恢复后清零。
    const [hiddenSongs, setHiddenSongs] = useState<string[] | null>(null);

    const readDetailRows = useCallback(async () => {
        try {
            setDetailRows(await countPlayEvents());
        } catch (error) {
            console.error('[Storage] the play history detail could not be counted:', error);
            setDetailRows(null);
        }
    }, []);

    const readHiddenSongs = useCallback(async () => {
        try {
            setHiddenSongs(await listHiddenSongIds());
        } catch (error) {
            console.error('[Storage] the hidden songs could not be counted:', error);
            setHiddenSongs(null);
        }
    }, []);

    const readCounts = useCallback(async () => {
        try {
            setCounts(await countLocalUserData());
        } catch (error) {
            console.error('[Storage] the user data could not be counted:', error);
            setCounts(null);
        }
    }, []);

    useEffect(() => {
        void readDetailRows();
        void readCounts();
        void readHiddenSongs();
    }, [readDetailRows, readCounts, readHiddenSongs]);

    const readSpectrum = useCallback(async () => {
        try {
            setSpectrum(await getSpectrumCacheStats());
        } catch (error) {
            console.error('[Storage] the spectrum cache could not be measured:', error);
            setSpectrum(null);
        }
    }, []);

    useEffect(() => {
        void readSpectrum();
    }, [readSpectrum, usageKey]);

    /** One confirmed delete per user-data row, then the numbers are read again. */
    const runUserDataAction = async (action: UserDataAction) => {
        setClearingUser(action);
        try {
            if (action === 'history') await clearPlayEvents();
            else if (action === 'playlists') await clearLocalPlaylists();
            else if (action === 'favorites') await clearLocalFavorites();
            else if (action === 'stats') await clearPlayStatistics();
            else await clearTasteModel();
        } catch (error) {
            console.error(`[Storage] "${action}" could not be cleared:`, error);
        } finally {
            setClearingUser(null);
            await readDetailRows();
            await readCounts();
        }
    };

    const countValue = (count: number) => t('options.userDataCount', { count });

    // Everything the listener produced goes, so the app starts again from an empty state.
    const clearEverything = async () => {
        setClearingAll('running');
        await resetAppData();
        window.location.reload();
    };

    // The safe branch: only what can be regenerated. Library index, playlists and history stay.
    const clearCaches = async () => {
        setClearingCaches('running');
        await clearCacheOnly();
        // The shadow spectrum is one of those regenerable caches even though it lives outside Dexie.
        await clearSpectrumCache();
        window.location.reload();
    };

    /** The shadow spectrum: one file per song, all of it rebuilt on the next HiFi play. */
    const clearSpectrum = async () => {
        setClearingSpectrum(true);
        try {
            await clearSpectrumCache();
            setStatusMessage({ type: 'success', text: t('options.spectrumCacheCleared') });
            setUsageKey(key => key + 1);
        } catch (error) {
            console.error('[Storage] the spectrum cache could not be cleared:', error);
        } finally {
            setClearingSpectrum(false);
        }
    };

    /** One cache table. No dialog: none of these is the listener's data. */
    const clearRow = (category: Parameters<typeof onClear>[0]) => {
        onClear(category);
        setUsageKey(key => key + 1);
    };

    /** The Chromium profile cache: 400 MB on a used install, and nothing in it is ours. */
    const clearChromiumCache = async () => {
        setClearingChromium(true);
        try {
            await window.electron?.clearBrowserCache();
            setStatusMessage({ type: 'success', text: t('options.browserCacheCleared') });
            setUsageKey(key => key + 1);
        } catch (error) {
            console.error('[Storage] the browser cache could not be cleared:', error);
        } finally {
            setClearingChromium(false);
        }
    };

    /** The log files: diagnostics only. The one being written is truncated, never deleted. */
    const clearLogs = async () => {
        setClearingLogs(true);
        try {
            await window.electron?.clearAppLogs();
            setStatusMessage({ type: 'success', text: t('options.logsCleared') });
            setUsageKey(key => key + 1);
        } catch (error) {
            console.error('[Storage] the logs could not be cleared:', error);
        } finally {
            setClearingLogs(false);
        }
    };

    const runSweep = async () => {
        setSweep('running');
        try {
            setSweep(await sweepOrphanArtifacts());
            setUsageKey(key => key + 1);
        } catch (error) {
            console.error('[Storage] the orphan sweep failed:', error);
            setSweep(null);
        }
    };

    const runRebuild = async () => {
        setRebuild('running');
        try {
            const result = await rebuildLocalLibraryMetadata();
            setRebuilt(result?.length ?? 0);
        } catch (error) {
            console.error('[Storage] the metadata rebuild failed:', error);
            setRebuilt(null);
        } finally {
            setRebuild('idle');
        }
    };

    const value = (bytes: number | undefined) => (usage === null ? '—' : formatBytes(bytes ?? 0));
    const coverValue = (covers: CoverStorageUsage | undefined) => {
        if (covers === undefined) return '—';
        const parts = [
            t('options.usageCoversOriginal', { size: formatBytes(covers.original) }),
            ...[256, 512, 1024].map(width => t('options.usageCoversThumbnail', {
                width,
                size: formatBytes(covers.thumbnails[String(width)] ?? 0),
            })),
        ];
        if (covers.legacy > 0) parts.push(t('options.usageCoversLegacy', { size: formatBytes(covers.legacy) }));
        return parts.join(' | ');
    };

    return (
        <>
            <Group def={CACHES} foot={t('options.cacheDetailsNote')}>
                {CACHE_ROWS.map(({ category, option }) => (
                    <Row key={category} option={option}>
                        <Value>
                            {category === 'cover'
                                ? coverValue(usage?.covers)
                                : cacheSizes[category]}
                        </Value>
                        <Button onClick={() => clearRow(category)} disabled={isCleaning === category}>
                            {isCleaning === category ? t('options.cacheClearing') : t('ui.clear')}
                        </Button>
                    </Row>
                ))}
                {/* 影子频谱：HiFi 路由按曲缓存的频段文件，可以整份重算，所以不需要确认。 */}
                <Row option={O.usageSpectrum}>
                    <Value>
                        {spectrum === null
                            ? '—'
                            : `${formatBytes(spectrum.bytes)} · ${t('options.usageSpectrumFiles', { count: spectrum.files })}`}
                    </Value>
                    <Button onClick={() => void clearSpectrum()} disabled={!isElectron || clearingSpectrum}>
                        {clearingSpectrum ? t('options.cacheClearing') : t('ui.clear')}
                    </Button>
                </Row>
                {/* Chromium 的 profile 缓存：这是这台机器上最大的一块，却不在任何一张表里。 */}
                <Row option={O.usageChromium}>
                    <Value>{value(usage?.chromiumCache)}</Value>
                    <Button onClick={() => void clearChromiumCache()} disabled={!isElectron || clearingChromium}>
                        {clearingChromium ? t('options.cacheClearing') : t('ui.clear')}
                    </Button>
                </Row>
                {/* 产物目录：封面原图 / 解析好的歌词稿 / 分离音轨，按 song 的 asset id 引用，所以不能整份清空。 */}
                <Row option={O.usageArtifacts} sub note={t('options.usageArtifactsNote')}>
                    <Value>{value(usage?.artifacts)}</Value>
                </Row>
                {/* 孤儿回收紧跟产物目录：这也是它唯一能清的东西。 */}
                <Row option={O.orphanSweep} note={t('options.orphanSweepNote')}>
                    <Value>
                        {sweep === 'running'
                            ? t('options.cacheClearing')
                            : sweep === null
                                ? t('options.orphanSweepNever')
                                : sweep.orphans === 0
                                    ? t('options.orphanSweepEmpty')
                                    : t('options.orphanSweepResult', { removed: sweep.removed })}
                    </Value>
                    <Button onClick={() => void runSweep()} disabled={sweep === 'running'}>
                        {t('options.orphanSweep')}
                    </Button>
                </Row>
                {/* 日志：诊断用，可以清；正在写的那个文件只截断不删。 */}
                <Row option={O.usageLogs} note={t('options.usageLogsNote')}>
                    <Value>{value(usage?.logs)}</Value>
                    <Button onClick={() => void clearLogs()} disabled={!isElectron || clearingLogs}>
                        {clearingLogs ? t('options.cacheClearing') : t('options.clearLogs')}
                    </Button>
                </Row>
                {/* 一次清掉上面全部；仍然不含任何用户数据，所以只有一颗确认。 */}
                <Row option={O.clearAppCaches} note={t('options.clearAppCachesNote')}>
                    <Button variant="quiet" onClick={() => setClearingCaches('asking')} disabled={clearingCaches === 'running'}>
                        {clearingCaches === 'running' ? t('options.cacheClearing') : t('options.clearCaches')}
                    </Button>
                </Row>
            </Group>

            <Group def={USER_DATA} foot={t('options.userDataNote')}>
                {/* 播放历史的明细（M3-02e）。清掉它只影响时段与周几那两张图：按天的汇总、完成率、
                    最常听都读 play_daily，那一份永不剪枝。 */}
                <Row option={O.historyDetail} note={t('options.historyDetailNote')}>
                    <Value>
                        {detailRows === null
                            ? t('options.historyDetailUnknown')
                            : t('options.historyDetailValue', {
                                count: detailRows,
                                size: (detailRows * PLAY_EVENT_BYTES / (1024 * 1024)).toFixed(1),
                            })}
                    </Value>
                    <Button
                        onClick={() => setPending('history')}
                        disabled={detailRows === null || detailRows === 0 || clearingUser !== null}
                    >
                        {clearingUser === 'history' ? t('options.cacheClearing') : t('ui.clear')}
                    </Button>
                </Row>
                {/* 歌单：收藏是同一张表里 kind='favorite' 的那份，所以这一行只删有名有姓的。 */}
                <Row option={O.userPlaylists} note={t('options.userPlaylistsNote')}>
                    <Value>{counts === null ? '—' : countValue(counts.playlists)}</Value>
                    <Button
                        onClick={() => setPending('playlists')}
                        disabled={counts === null || counts.playlists === 0 || clearingUser !== null}
                    >
                        {clearingUser === 'playlists' ? t('options.cacheClearing') : t('ui.clear')}
                    </Button>
                </Row>
                <Row option={O.userFavorites} note={t('options.userFavoritesNote')}>
                    <Value>{counts === null ? '—' : countValue(counts.favorites)}</Value>
                    <Button
                        onClick={() => setPending('favorites')}
                        disabled={counts === null || counts.favorites === 0 || clearingUser !== null}
                    >
                        {clearingUser === 'favorites' ? t('options.cacheClearing') : t('ui.clear')}
                    </Button>
                </Row>
                {/* 播放统计：只把终身计数清零；按天的那张表在上一行单独清。 */}
                <Row option={O.userStats} note={t('options.userStatsNote')}>
                    <Value>{counts === null ? '—' : countValue(counts.playedSongs)}</Value>
                    <Button
                        onClick={() => setPending('stats')}
                        disabled={counts === null || counts.playedSongs === 0 || clearingUser !== null}
                    >
                        {clearingUser === 'stats' ? t('options.cacheClearing') : t('ui.clear')}
                    </Button>
                </Row>
                <Row option={O.userTaste} note={t('options.userTasteNote')}>
                    <Value>{counts === null ? '—' : countValue(counts.tasteSongs)}</Value>
                    <Button
                        onClick={() => setPending('taste')}
                        disabled={counts === null || counts.tasteSongs === 0 || clearingUser !== null}
                    >
                        {clearingUser === 'taste' ? t('options.cacheClearing') : t('ui.clear')}
                    </Button>
                </Row>
                {/* 导出歌词：把它放在用户数据这一侧，因为导出的正是用户已经改过的内容。 */}
                <Row option={O.exportLyrics} note={t('options.exportLyricsNote')}>
                    <span data-ponder-lyric-export-settings-entry className="contents">
                        <Button
                            onClick={() => {
                                openLyricExportDialog();
                                closeSettings();
                            }}
                        >
                            {t('lyricExport.settingsEntry')}
                        </Button>
                    </span>
                </Row>
                {/* 危险区：这一颗会连曲库索引、歌单、播放历史一起删。 */}
                <Row option={O.resetAppData} note={t('options.clearAllNote')}>
                    <Button variant="quiet" onClick={() => setClearingAll('asking')} disabled={clearingAll === 'running'}>
                        {clearingAll === 'running' ? t('options.cacheClearing') : t('options.clearAll')}
                    </Button>
                </Row>
            </Group>

            <Group def={MAINTENANCE} foot={t('options.maintenanceNote')}>
                {/* 重构元数据：重读标签与歌词，只更新已有行。 */}
                <Row option={O.rebuildMetadata} note={t('options.rebuildMetadataNote')}>
                    <Value>
                        {rebuild === 'running'
                            ? t('options.rebuildMetadataRunning')
                            : rebuilt === null
                                ? null
                                : t('options.rebuildMetadataDone', { n: rebuilt })}
                    </Value>
                    <Button onClick={() => setRebuild('asking')} disabled={rebuild === 'running'}>
                        {t('options.rebuildMetadata')}
                    </Button>
                </Row>
                {/* 重构歌词：把内嵌 / 外挂里的歌词与时间写回曲库，逐条可预览。 */}
                <Row option={O.rebuildLyrics} note={t('options.rebuildLyricsShortNote')}>
                    <Button onClick={() => {
                        // 面板挂在 AppOverlays 上：先开它，再把设置关掉（反过来会连它一起卸载）。
                        openLyricsRebuild();
                        closeSettings();
                    }}>
                        {t('options.rebuildLyrics')}
                    </Button>
                </Row>
                {/* 隐藏的歌曲：行与全部数据都在，只是被藏起来了。恢复只把它们重新露出来，不重扫、不重导。 */}
                <Row option={O.restoreHiddenSongs} note={t('options.restoreHiddenSongsNote')}>
                    <Value>
                        {hiddenSongs === null
                            ? null
                            : t('options.restoreHiddenSongsValue', { count: hiddenSongs.length })}
                    </Value>
                    <Button
                        onClick={() => {
                            const ids = hiddenSongs ?? [];
                            if (ids.length === 0) return;
                            void unhideSongsByIds(ids).then(({ restored, missing }) => {
                                setHiddenSongs([]);
                                const text = missing > 0
                                    ? `${t('options.restoreHiddenSongsDone', { count: restored })} · ${t('options.restoreHiddenSongsMissing', { count: missing })}`
                                    : t('options.restoreHiddenSongsDone', { count: restored });
                                setStatusMessage({ type: missing > 0 ? 'info' : 'success', text });
                            });
                        }}
                        disabled={hiddenSongs === null || hiddenSongs.length === 0}
                    >
                        {t('options.restoreHiddenSongs')}
                    </Button>
                </Row>
                {/* 匹配旧歌曲：文件换了名或重新导入时，把现在的行认回旧档案。 */}
                <Row option={O.matchOldSongs} note={t('options.matchOldSongsNote')}>
                    <Button onClick={() => {
                        openSongMatch();
                        closeSettings();
                    }}>
                        {t('options.matchOldSongs')}
                    </Button>
                </Row>
                {/* 文件对账：只读报告磁盘音频文件与曲库行的差异。 */}
                <Row option={O.fileReconcile} note={t('options.fileReconcileNote')}>
                    <Button onClick={() => {
                        openFileReconcile();
                        closeSettings();
                    }}>
                        {t('options.fileReconcile')}
                    </Button>
                </Row>
            </Group>

            <FolderWatchGroup />

            <IgnoreRulesGroup />

            <ConfirmDialog
                isOpen={pending !== null}
                title={pending ? t(PENDING_TITLE[pending]) : ''}
                description={pending ? t(PENDING_CONFIRM[pending]) : ''}
                confirmVariant="danger"
                isDaylight={isDaylight}
                onConfirm={() => {
                    const action = pending;
                    setPending(null);
                    if (action) void runUserDataAction(action);
                }}
                onClose={() => setPending(null)}
            />

            <ConfirmDialog
                isOpen={clearingCaches === 'asking'}
                title={t('options.clearCaches')}
                description={t('options.confirmClearCaches')}
                confirmVariant="danger"
                isDaylight={isDaylight}
                onConfirm={() => void clearCaches()}
                onClose={() => setClearingCaches('no')}
            />

            <ConfirmDialog
                isOpen={rebuild === 'asking'}
                title={t('options.rebuildMetadata')}
                description={t('options.confirmRebuildMetadata')}
                confirmVariant="danger"
                isDaylight={isDaylight}
                onConfirm={() => void runRebuild()}
                onClose={() => setRebuild('idle')}
            />

            <ConfirmDialog
                isOpen={clearingAll === 'asking'}
                title={t('options.clearAll')}
                description={t('options.confirmClearAll')}
                confirmVariant="danger"
                isDaylight={isDaylight}
                onConfirm={() => void clearEverything()}
                onClose={() => setClearingAll('no')}
            />
        </>
    );
};

export default StoragePage;
