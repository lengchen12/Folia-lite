import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle2, Download, FileArchive, FolderSync, XCircle } from 'lucide-react';
import {
    LYRIC_EXPORT_FORMATS,
    type LyricExportFormat,
} from '../../../services/lyricExport/types';
import { summarizeBatchExportSongs } from '../../../services/lyricExport/batchExportFilters';
import {
    useBatchExportStore,
    type BatchExportConflictPolicy,
    type BatchExportOutputMode,
    type BatchExportPhase,
} from '../../../stores/useBatchExportStore';
import { Btn, ThinBar } from '../ui';

// src/components/lyrics-workspace/batch-export/BatchExportTab.tsx
// 批量导出配置与进度页：摘要、格式 / 选项、输出位置、冲突处理、进度与结果。

type BatchExportTabProps = {
    onClose: () => void;
};

const FORMAT_LABEL_KEY: Record<LyricExportFormat, string> = {
    fia: 'lyricsWorkspace.batchExport.formatFia',
    lrc: 'lyricsWorkspace.batchExport.formatLrc',
    vtt: 'lyricsWorkspace.batchExport.formatVtt',
    ttml: 'lyricsWorkspace.batchExport.formatTtml',
};

const PHASE_LABEL_KEY: Partial<Record<BatchExportPhase, string>> = {
    collecting: 'lyricsWorkspace.batchExport.phaseCollecting',
    checking: 'lyricsWorkspace.batchExport.phaseChecking',
    'awaiting-confirm': 'lyricsWorkspace.batchExport.phaseAwaitingConfirm',
    writing: 'lyricsWorkspace.batchExport.phaseWriting',
    refreshing: 'lyricsWorkspace.batchExport.phaseRefreshing',
};

const SOURCE_LABEL_KEY: Record<string, string> = {
    embedded: 'lyricsWorkspace.batchExport.sourceEmbedded',
    local: 'lyricsWorkspace.batchExport.sourceLocal',
    database: 'lyricsWorkspace.batchExport.sourceDatabase',
    sidecar: 'lyricsWorkspace.batchExport.sourceSidecar',
    online: 'lyricsWorkspace.batchExport.sourceOnline',
    imported: 'lyricsWorkspace.batchExport.sourceImported',
};

const BatchExportTab: React.FC<BatchExportTabProps> = ({ onClose }) => {
    const { t } = useTranslation();
    const librarySongs = useBatchExportStore(state => state.librarySongs);
    const selectedIds = useBatchExportStore(state => state.selectedIds);
    const formats = useBatchExportStore(state => state.formats);
    const includeTranslation = useBatchExportStore(state => state.includeTranslation);
    const includeRomanization = useBatchExportStore(state => state.includeRomanization);
    const outputMode = useBatchExportStore(state => state.outputMode);
    const conflictPolicy = useBatchExportStore(state => state.conflictPolicy);
    const running = useBatchExportStore(state => state.running);
    const phase = useBatchExportStore(state => state.phase);
    const progress = useBatchExportStore(state => state.progress);
    const result = useBatchExportStore(state => state.result);
    const error = useBatchExportStore(state => state.error);
    const toggleFormat = useBatchExportStore(state => state.toggleFormat);
    const setIncludeTranslation = useBatchExportStore(state => state.setIncludeTranslation);
    const setIncludeRomanization = useBatchExportStore(state => state.setIncludeRomanization);
    const setOutputMode = useBatchExportStore(state => state.setOutputMode);
    const setConflictPolicy = useBatchExportStore(state => state.setConflictPolicy);
    const startExport = useBatchExportStore(state => state.startExport);
    const cancelExport = useBatchExportStore(state => state.cancelExport);

    const locked = running || phase === 'awaiting-confirm';
    const preview = useMemo(() => {
        const selected = new Set(selectedIds);
        return summarizeBatchExportSongs(librarySongs.filter(song => selected.has(song.id)));
    }, [librarySongs, selectedIds]);

    const phaseLabelKey = PHASE_LABEL_KEY[phase];
    const phaseLabel = phaseLabelKey ? t(phaseLabelKey) : '';
    const showProgress = running || phase === 'awaiting-confirm';
    const progressFraction = progress.total > 0 ? progress.done / progress.total : 0;
    const showCount = progress.total > 0
        && (phase === 'collecting' || phase === 'checking' || phase === 'refreshing'
            || (phase === 'writing' && outputMode === 'sidecar'));

    const errorMessage = error === 'no-selection'
        ? t('lyricsWorkspace.batchExport.errorNoSelection')
        : error === 'no-format'
            ? t('lyricsWorkspace.batchExport.errorNoFormat')
            : error;

    const sourceSummary = result
        ? Object.entries(result.sourceCounts)
            .map(([bucket, count]) => {
                const labelKey = SOURCE_LABEL_KEY[bucket];
                return `${labelKey ? t(labelKey) : bucket} ${count}`;
            })
            .join(' · ')
        : '';

    const renderResult = () => {
        if (!result) return null;
        const written = result.created + result.overwritten;
        const cancelledText = result.cancelled
            ? (result.totalTargets > 0
                ? t('lyricsWorkspace.batchExport.resultCancelled', { written, total: result.totalTargets })
                : t('lyricsWorkspace.batchExport.resultCancelledSimple'))
            : '';
        return (
            <section
                data-batch-result={result.kind}
                data-batch-result-cancelled={result.cancelled ? 'true' : 'false'}
                className="shrink-0 rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] p-3"
            >
                <div className="flex items-center gap-2 text-[12.5px] font-medium text-[color:var(--st-t1)]">
                    {result.cancelled
                        ? <AlertCircle size={15} strokeWidth={1.8} className="text-[color:var(--st-t2)]" />
                        : result.failed > 0
                            ? <AlertCircle size={15} strokeWidth={1.8} className="text-[color:var(--st-t2)]" />
                            : <CheckCircle2 size={15} strokeWidth={1.8} className="text-[color:var(--st-t2)]" />}
                    {result.cancelled
                        ? cancelledText
                        : result.kind === 'sidecar'
                            ? t('lyricsWorkspace.batchExport.resultTitleSidecar')
                            : t('lyricsWorkspace.batchExport.resultTitleZip')}
                </div>

                {result.kind === 'sidecar' ? (
                    <div className="mt-1.5 space-y-1 text-[11.5px] leading-[17px] text-[color:var(--st-t2)]">
                        <p data-batch-result-counts={written}>
                            {t('lyricsWorkspace.batchExport.resultSidecarSummary', {
                                created: result.created,
                                overwritten: result.overwritten,
                                skippedExisting: result.skippedExisting,
                                skippedDuplicates: result.skippedDuplicates,
                                failed: result.failed,
                            })}
                        </p>
                        <p>
                            {t('lyricsWorkspace.batchExport.resultSkippedSummary', {
                                noLyrics: result.skippedNoLyrics,
                                pureMusic: result.skippedPureMusic,
                            })}
                        </p>
                        <p className="flex items-center gap-1.5">
                            <FolderSync size={12} strokeWidth={1.8} />
                            {t('lyricsWorkspace.batchExport.resultResynced', { count: result.resyncedFolders })}
                        </p>
                        {result.resyncFailures.map((failure, index) => (
                            <p key={`${failure.folderName}-${index}`} className="text-[color:var(--st-t3)]">
                                {t('lyricsWorkspace.batchExport.resultResyncFailure', {
                                    name: failure.folderName,
                                    message: failure.message ?? '',
                                })}
                            </p>
                        ))}
                    </div>
                ) : (
                    <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] leading-[17px] text-[color:var(--st-t2)]">
                        <FileArchive size={12} strokeWidth={1.8} />
                        <span>
                            {t('lyricsWorkspace.batchExport.resultZipSummary', {
                                file: result.archiveName ?? '',
                                songs: result.created,
                                files: result.fileCount,
                            })}
                        </span>
                    </div>
                )}

                {sourceSummary ? (
                    <p className="mt-1.5 text-[11.5px] leading-[17px] text-[color:var(--st-t3)]" data-batch-result-sources="">
                        {t('lyricsWorkspace.batchExport.resultSources', { summary: sourceSummary })}
                    </p>
                ) : null}

                {result.failures.length > 0 ? (
                    <details className="mt-2 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] p-2" open={result.failures.length <= 3}>
                        <summary className="cursor-pointer text-[11.5px] font-medium text-[color:var(--st-t1)]">
                            {t('lyricsWorkspace.batchExport.failuresTitle', { count: result.failures.length })}
                        </summary>
                        <ul className="mt-1.5 max-h-32 space-y-1 overflow-y-auto text-[11px] leading-[16px] text-[color:var(--st-t2)]">
                            {result.failures.map((failure, index) => (
                                <li key={`${failure.songId}-${index}`} className="break-all">
                                    <span className="text-[color:var(--st-t1)]">
                                        {failure.message || t('lyricsWorkspace.batchExport.failureGeneral')}
                                    </span>
                                    {failure.targetPath ? (
                                        <span className="block text-[color:var(--st-t3)]">{failure.targetPath}</span>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    </details>
                ) : null}

                <div className="mt-2.5 flex items-center justify-end gap-1.5">
                    <Btn
                        tone="primary"
                        testId="batch-export-again"
                        disabled={running}
                        onClick={() => { void startExport(); }}
                    >
                        {t('lyricsWorkspace.batchExport.exportAgain')}
                    </Btn>
                    <Btn testId="batch-export-close" disabled={running} onClick={onClose}>
                        {t('lyricsWorkspace.batchExport.close')}
                    </Btn>
                </div>
            </section>
        );
    };

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5" data-batch-export-tab="">
            <section className="shrink-0 rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] px-3 py-2.5" data-batch-summary="">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[color:var(--st-t2)]">
                    <span>{t('lyricsWorkspace.batchExport.summarySelected', { count: selectedIds.length })}</span>
                    <span>{t('lyricsWorkspace.batchExport.summaryExportable', { count: preview.exportable })}</span>
                    <span>{t('lyricsWorkspace.batchExport.summaryNoLyrics', { count: preview.noLyrics })}</span>
                    <span>{t('lyricsWorkspace.batchExport.summaryPureMusic', { count: preview.pureMusic })}</span>
                </div>
            </section>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
                <fieldset className="rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] p-3" disabled={locked}>
                    <legend className="px-1 text-[12px] font-medium text-[color:var(--st-t1)]">
                        {t('lyricsWorkspace.batchExport.formatTitle')}
                    </legend>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {LYRIC_EXPORT_FORMATS.map(format => {
                            const checked = formats.includes(format);
                            const onlyOne = checked && formats.length === 1;
                            return (
                                <label
                                    key={format}
                                    className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-[12px] transition-colors ${checked
                                        ? 'border-[color:var(--st-accent)] bg-[var(--st-fill2)] text-[color:var(--st-t1)]'
                                        : 'border-[color:var(--st-line)] bg-transparent text-[color:var(--st-t2)] hover:bg-[var(--st-fill1)]'} ${onlyOne ? 'cursor-not-allowed opacity-70' : ''}`}
                                >
                                    <input
                                        type="checkbox"
                                        data-batch-format={format}
                                        className="h-3.5 w-3.5 accent-[var(--st-accent)]"
                                        checked={checked}
                                        disabled={locked || onlyOne}
                                        onChange={() => toggleFormat(format)}
                                    />
                                    <span>{t(FORMAT_LABEL_KEY[format])}</span>
                                </label>
                            );
                        })}
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5">
                        <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-[color:var(--st-t2)]">
                            <input
                                type="checkbox"
                                data-batch-option="translation"
                                className="h-3.5 w-3.5 accent-[var(--st-accent)]"
                                checked={includeTranslation}
                                disabled={locked}
                                onChange={event => setIncludeTranslation(event.target.checked)}
                            />
                            {t('lyricsWorkspace.batchExport.includeTranslation')}
                        </label>
                        <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-[color:var(--st-t2)]">
                            <input
                                type="checkbox"
                                data-batch-option="romanization"
                                className="h-3.5 w-3.5 accent-[var(--st-accent)]"
                                checked={includeRomanization}
                                disabled={locked}
                                onChange={event => setIncludeRomanization(event.target.checked)}
                            />
                            {t('lyricsWorkspace.batchExport.includeRomanization')}
                        </label>
                    </div>
                </fieldset>

                <fieldset className="rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] p-3" disabled={locked}>
                    <legend className="px-1 text-[12px] font-medium text-[color:var(--st-t1)]">
                        {t('lyricsWorkspace.batchExport.outputTitle')}
                    </legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                        {(['sidecar', 'zip'] as BatchExportOutputMode[]).map(mode => {
                            const checked = outputMode === mode;
                            return (
                                <label
                                    key={mode}
                                    className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 transition-colors ${checked
                                        ? 'border-[color:var(--st-accent)] bg-[var(--st-fill2)]'
                                        : 'border-[color:var(--st-line)] hover:bg-[var(--st-fill1)]'}`}
                                >
                                    <input
                                        type="radio"
                                        name="batch-export-output-mode"
                                        data-batch-output-mode={mode}
                                        className="mt-0.5 h-3.5 w-3.5 accent-[var(--st-accent)]"
                                        checked={checked}
                                        disabled={locked}
                                        onChange={() => setOutputMode(mode)}
                                    />
                                    <span>
                                        <span className="block text-[12px] text-[color:var(--st-t1)]">
                                            {t(mode === 'sidecar'
                                                ? 'lyricsWorkspace.batchExport.outputSidecar'
                                                : 'lyricsWorkspace.batchExport.outputZip')}
                                        </span>
                                        <span className="mt-0.5 block text-[11px] leading-[16px] text-[color:var(--st-t3)]">
                                            {t(mode === 'sidecar'
                                                ? 'lyricsWorkspace.batchExport.outputSidecarHint'
                                                : 'lyricsWorkspace.batchExport.outputZipHint')}
                                        </span>
                                    </span>
                                </label>
                            );
                        })}
                    </div>

                    {outputMode === 'sidecar' ? (
                        <div className="mt-3 border-t border-[color:var(--st-line)] pt-2.5">
                            <p className="text-[12px] font-medium text-[color:var(--st-t1)]">
                                {t('lyricsWorkspace.batchExport.conflictTitle')}
                            </p>
                            <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                                {(['skip', 'overwrite'] as BatchExportConflictPolicy[]).map(policy => {
                                    const checked = conflictPolicy === policy;
                                    return (
                                        <label
                                            key={policy}
                                            className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 transition-colors ${checked
                                                ? 'border-[color:var(--st-accent)] bg-[var(--st-fill2)]'
                                                : 'border-[color:var(--st-line)] hover:bg-[var(--st-fill1)]'}`}
                                        >
                                            <input
                                                type="radio"
                                                name="batch-export-conflict-policy"
                                                data-batch-conflict={policy}
                                                className="mt-0.5 h-3.5 w-3.5 accent-[var(--st-accent)]"
                                                checked={checked}
                                                disabled={locked}
                                                onChange={() => setConflictPolicy(policy)}
                                            />
                                            <span>
                                                <span className="block text-[12px] text-[color:var(--st-t1)]">
                                                    {t(policy === 'skip'
                                                        ? 'lyricsWorkspace.batchExport.conflictSkip'
                                                        : 'lyricsWorkspace.batchExport.conflictOverwrite')}
                                                </span>
                                                <span className="mt-0.5 block text-[11px] leading-[16px] text-[color:var(--st-t3)]">
                                                    {t(policy === 'skip'
                                                        ? 'lyricsWorkspace.batchExport.conflictSkipHint'
                                                        : 'lyricsWorkspace.batchExport.conflictOverwriteHint')}
                                                </span>
                                            </span>
                                        </label>
                                    );
                                })}
                            </div>
                        </div>
                    ) : null}
                </fieldset>

                {showProgress ? (
                    <section className="rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] p-3" data-batch-progress="">
                        <div className="flex items-center justify-between gap-3 text-[12px] text-[color:var(--st-t1)]">
                            <span className="flex items-center gap-1.5">
                                <Download size={13} strokeWidth={1.8} />
                                {phaseLabel}
                            </span>
                            {showCount ? (
                                <span className="text-[11.5px] tabular-nums text-[color:var(--st-t2)]">
                                    {t('lyricsWorkspace.batchExport.phaseProgress', { done: progress.done, total: progress.total })}
                                </span>
                            ) : null}
                        </div>
                        <div className="mt-2">
                            <ThinBar value={progressFraction} label={phaseLabel} testId="batch-export-progress" />
                        </div>
                    </section>
                ) : null}

                {errorMessage ? (
                    <p className="flex items-center gap-1.5 rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] px-3 py-2 text-[12px] text-[color:var(--st-t1)]" role="alert">
                        <XCircle size={14} strokeWidth={1.8} />
                        {errorMessage}
                    </p>
                ) : null}

                {renderResult()}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-1.5">
                {running ? (
                    <Btn testId="batch-cancel-export" onClick={cancelExport}>
                        {t('lyricsWorkspace.batchExport.cancelExport')}
                    </Btn>
                ) : null}
                <Btn
                    tone="primary"
                    testId="batch-start-export"
                    disabled={running || phase === 'awaiting-confirm' || selectedIds.length === 0 || formats.length === 0}
                    onClick={() => { void startExport(); }}
                >
                    {t('lyricsWorkspace.batchExport.startExport')}
                </Btn>
            </div>
        </div>
    );
};

export default BatchExportTab;
