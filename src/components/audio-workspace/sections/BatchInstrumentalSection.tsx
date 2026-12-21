import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle2, Circle, LoaderCircle, Play, Square, Trash2 } from 'lucide-react';
import { Button, Progress, Select } from '../../modal/settings/kit';
import { getLocalPlaylists } from '../../../services/localPlaylistService';
import { subscribeModelAvailability } from '../../../services/analysis/modelAvailability';
import {
    cancelStemBatch,
    canSeparateStemsForBatch,
    getStemBatchState,
    resetStemBatch,
    startStemBatch,
    stemBatchAvailable,
    subscribeStemBatch,
    type StemBatchRow,
    type StemBatchSkipReason,
} from '../../../services/stemMixer/stemBatch';
import type { LocalPlaylist } from '../../../types';

// src/components/audio-workspace/sections/BatchInstrumentalSection.tsx
// 批量生成伴奏：以歌单为单位，逐首去掉人声并保存为立体声 WAV。进度与结果放在 stemBatch.ts 的
// 模块级 store 里；这一块只负责选歌单、开始/取消、以及把每首歌的状态列出来。

const REASON_KEYS: Record<StemBatchSkipReason, string> = {
    tooLong: 'audioWorkspace.batchReasonTooLong',
    noBytes: 'audioWorkspace.batchReasonNoBytes',
    decode: 'audioWorkspace.batchReasonDecode',
    noSeparation: 'audioWorkspace.batchReasonNoSeparation',
    save: 'audioWorkspace.batchReasonSave',
    missingSong: 'audioWorkspace.batchReasonMissingSong',
};

const ERROR_KEYS: Record<string, string> = {
    unavailable: 'audioWorkspace.batchErrorUnavailable',
    loadPlaylists: 'audioWorkspace.batchLoadFailed',
    loadSongs: 'audioWorkspace.batchErrorLoadSongs',
    missingPlaylist: 'audioWorkspace.batchErrorMissingPlaylist',
};

const statusKey = (row: StemBatchRow): string => {
    if (row.outcome === 'done') return 'audioWorkspace.batchDone';
    if (row.outcome === 'skipped') return 'audioWorkspace.batchSkipped';
    if (row.outcome === 'failed') return 'audioWorkspace.batchFailed';
    if (row.outcome === 'cancelled') return 'audioWorkspace.batchCancelled';
    if (row.outcome === 'running') return 'audioWorkspace.batchRunning';
    return 'audioWorkspace.batchQueued';
};

const RowIcon: React.FC<{ row: StemBatchRow }> = ({ row }) => {
    if (row.outcome === 'running') return <LoaderCircle size={15} className="shrink-0 animate-spin text-[color:var(--st-accent)]" />;
    if (row.outcome === 'done') return <CheckCircle2 size={15} className="shrink-0 text-[color:var(--st-ok)]" />;
    if (row.outcome === 'skipped' || row.outcome === 'failed') return <AlertCircle size={15} className="shrink-0 text-[color:var(--st-warn)]" />;
    if (row.outcome === 'cancelled') return <Circle size={15} className="shrink-0 text-[color:var(--st-t3)]" />;
    return <Circle size={15} className="shrink-0 text-[color:var(--st-t3)]" />;
};

const BatchInstrumentalSection: React.FC = () => {
    const { t } = useTranslation();
    const batch = useSyncExternalStore(subscribeStemBatch, getStemBatchState, getStemBatchState);
    const separationReady = useSyncExternalStore(subscribeModelAvailability, canSeparateStemsForBatch, () => false);
    const saveAvailable = useMemo(stemBatchAvailable, []);
    const [playlists, setPlaylists] = useState<LocalPlaylist[]>([]);
    const [selectedId, setSelectedId] = useState('');
    const [loading, setLoading] = useState(true);
    const [loadFailed, setLoadFailed] = useState(false);

    const loadPlaylists = useCallback(async () => {
        setLoading(true);
        setLoadFailed(false);
        try {
            const list = await getLocalPlaylists();
            setPlaylists(list);
            setSelectedId(previous => (list.some(playlist => playlist.id === previous) ? previous : (list[0]?.id ?? '')));
        } catch (error) {
            console.warn('[StemBatch] could not read playlists', error);
            setLoadFailed(true);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadPlaylists();
    }, [loadPlaylists]);

    const selected = playlists.find(playlist => playlist.id === selectedId) ?? null;
    const songCount = selected?.songIds.length ?? 0;
    const canStart = !batch.running && Boolean(selected) && songCount > 0 && separationReady && saveAvailable;
    const doneCount = batch.rows.filter(row => row.outcome === 'done').length;
    const skippedCount = batch.rows.filter(row => row.outcome === 'skipped' || row.outcome === 'failed').length;
    const cancelledCount = batch.rows.filter(row => row.outcome === 'cancelled').length;

    return (
        <div className="flex flex-col gap-3">
            <div className="rounded-xl bg-[var(--st-fill)] px-3 py-3">
                <div className="flex flex-col gap-1">
                    <span className="text-[13px] leading-[18px] text-[color:var(--st-t1)]">{t('audioWorkspace.batchTitle')}</span>
                    <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">{t('audioWorkspace.batchDescription')}</span>
                </div>
                <div className="mt-3 flex items-center gap-3">
                    <span className="shrink-0 text-[12px] text-[color:var(--st-t2)]">{t('audioWorkspace.batchPlaylist')}</span>
                    <div className="min-w-0 flex-1">
                        {playlists.length > 0 ? (
                            <Select
                                value={selectedId}
                                options={playlists.map(playlist => ({
                                    value: playlist.id,
                                    label: `${playlist.name} (${t('audioWorkspace.batchPlaylistCount', { count: playlist.songIds.length })})`,
                                }))}
                                onChange={setSelectedId}
                                name={t('audioWorkspace.batchPlaylist')}
                                disabled={batch.running || loading}
                            />
                        ) : (
                            <span className="text-[11px] text-[color:var(--st-t3)]">
                                {loading ? t('audioWorkspace.batchLoading') : t('audioWorkspace.batchNoPlaylists')}
                            </span>
                        )}
                    </div>
                    {batch.running ? (
                        <Button
                            variant="primary"
                            icon={Square}
                            onClick={cancelStemBatch}
                            disabled={batch.cancelling}
                        >
                            {batch.cancelling ? t('audioWorkspace.batchCancelling') : t('audioWorkspace.batchCancel')}
                        </Button>
                    ) : (
                        <Button
                            variant="primary"
                            icon={Play}
                            onClick={() => { if (canStart) void startStemBatch(selectedId); }}
                            disabled={!canStart}
                        >
                            {t('audioWorkspace.batchStart')}
                        </Button>
                    )}
                </div>
                {selected && songCount === 0 && !batch.running && (
                    <span className="mt-2 block text-[11px] leading-4 text-[color:var(--st-t3)]">{t('audioWorkspace.batchEmptyPlaylist')}</span>
                )}
                {loadFailed && (
                    <span className="mt-2 block text-[11px] leading-4 text-[color:var(--st-err)]">{t('audioWorkspace.batchLoadFailed')}</span>
                )}
                {!separationReady && (
                    <span className="mt-2 block text-[11px] leading-4 text-[color:var(--st-warn)]">{t('audioWorkspace.batchModelsMissing')}</span>
                )}
                {!saveAvailable && (
                    <span className="mt-2 block text-[11px] leading-4 text-[color:var(--st-warn)]">{t('audioWorkspace.batchSaveMissing')}</span>
                )}
                <span className="mt-2 block text-[11px] leading-4 text-[color:var(--st-t3)]">{t('audioWorkspace.batchHint')}</span>
            </div>

            {batch.error && (
                <div role="alert" className="rounded-xl bg-[var(--st-fill)] px-3 py-2.5 text-[12px] leading-[18px] text-[color:var(--st-err)]">
                    {t(ERROR_KEYS[batch.error] ?? 'audioWorkspace.batchErrorUnavailable')}
                </div>
            )}

            {(batch.running || batch.rows.length > 0) && (
                <div className="rounded-xl bg-[var(--st-fill)] px-3 py-3">
                    <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 flex-col">
                            <span className="truncate text-[13px] leading-[18px] text-[color:var(--st-t1)]">
                                {batch.playlistName || t('audioWorkspace.batchTitle')}
                            </span>
                            <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">
                                {t('audioWorkspace.batchProgress', { done: batch.completed, total: batch.total })}
                            </span>
                        </div>
                        {!batch.running && (
                            <Button variant="quiet" icon={Trash2} onClick={resetStemBatch}>
                                {t('audioWorkspace.batchClear')}
                            </Button>
                        )}
                    </div>
                    {batch.total > 0 && (
                        <div className="mt-2">
                            <Progress value={batch.total > 0 ? batch.completed / batch.total : 0} />
                        </div>
                    )}
                    <div className="mt-3 flex flex-col gap-1.5">
                        {batch.rows.map(row => (
                            <div key={row.songId} className="flex flex-col gap-1 rounded-lg bg-[var(--st-fill2)] px-2.5 py-2">
                                <div className="flex items-start gap-2">
                                    <span className="mt-0.5"><RowIcon row={row} /></span>
                                    <div className="flex min-w-0 flex-1 flex-col">
                                        <span
                                            className="truncate text-[12px] leading-[18px] text-[color:var(--st-t1)]"
                                            title={row.title || t('audioWorkspace.batchUnknownSong')}
                                        >
                                            {row.title || t('audioWorkspace.batchUnknownSong')}
                                        </span>
                                        <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">
                                            {row.outcome === 'running'
                                                ? t('audioWorkspace.batchRunning', { percent: row.progress })
                                                : t(statusKey(row))}
                                            {row.outcome === 'skipped' && row.reason ? ` · ${t(REASON_KEYS[row.reason])}` : ''}
                                            {row.outcome === 'failed' && row.reason ? ` · ${t(REASON_KEYS[row.reason])}` : ''}
                                        </span>
                                        {row.outcome === 'done' && row.outputPath && (
                                            <span className="truncate text-[10px] leading-4 text-[color:var(--st-t3)]" title={row.outputPath}>{row.outputPath}</span>
                                        )}
                                    </div>
                                </div>
                                {row.outcome === 'running' && (
                                    <Progress value={row.progress / 100} />
                                )}
                            </div>
                        ))}
                    </div>
                    {!batch.running && (doneCount > 0 || skippedCount > 0 || cancelledCount > 0) && (
                        <span className="mt-2 block text-[11px] leading-4 text-[color:var(--st-t3)]">
                            {t('audioWorkspace.batchSummary', { done: doneCount, skipped: skippedCount })}
                            {cancelledCount > 0 ? ` ${t('audioWorkspace.batchSummaryCancelled', { count: cancelledCount })}` : ''}
                        </span>
                    )}
                </div>
            )}
        </div>
    );
};

export default BatchInstrumentalSection;
