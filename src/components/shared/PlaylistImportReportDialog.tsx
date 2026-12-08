import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ThemedDialog from './ThemedDialog';
import { SheetButton } from './Sheet';
import {
    buildPlaylistImportReportStats,
    filterPendingRows,
    resolveAutoAcceptChoices,
    rowHasPickableCandidate,
    type PlaylistImportAutoAcceptChoice,
} from './playlistImportReportModel';
import type { LibraryHomePlaylistImportReport } from '../../library/core/home/homeModel.contract';

// src/components/shared/PlaylistImportReportDialog.tsx
// What a playlist import did, and what is still open: four counts, then the rows that could not be
// written — a candidate row (click a name to confirm), or a not-found row (pick a file once the IPC
// exists / delete it / keep it as a grey row). The dialog owns only the "resolved so far" set; the
// host that renders it owns the writes and the library refresh.

interface PlaylistImportReportDialogProps {
    isOpen: boolean;
    isDaylight?: boolean;
    report: LibraryHomePlaylistImportReport | null;
    /** Close and keep the playlist as it is now. */
    onClose: () => void;
    onAcceptCandidate: (path: string, songId: string) => Promise<void>;
    onRemoveRow: (path: string) => Promise<void>;
    onAcceptAll: (choices: readonly PlaylistImportAutoAcceptChoice[]) => Promise<void>;
    /** Delete the playlist this import created. */
    onCancelImport: () => Promise<void>;
}

const ROW_BUTTON_CLASS = 'st-t-fast shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-[color:var(--st-t2)] transition-colors enabled:hover:bg-[var(--st-fill2)] disabled:cursor-not-allowed disabled:opacity-40';
const CANDIDATE_CLASS = 'st-t-fast max-w-[220px] truncate rounded-full border border-[color:var(--st-line)] px-2 py-0.5 text-[11px] text-[color:var(--st-t1)] transition-colors enabled:hover:bg-[var(--st-fill2)] disabled:cursor-not-allowed disabled:opacity-40';

type BusyKind = 'idle' | 'row' | 'all' | 'cancel';

const PlaylistImportReportDialog: React.FC<PlaylistImportReportDialogProps> = ({
    isOpen,
    isDaylight = false,
    report,
    onClose,
    onAcceptCandidate,
    onRemoveRow,
    onAcceptAll,
    onCancelImport,
}) => {
    const { t } = useTranslation();
    const [resolvedPaths, setResolvedPaths] = useState<ReadonlySet<string>>(() => new Set());
    const [busy, setBusy] = useState<BusyKind>('idle');
    const [error, setError] = useState<string | null>(null);

    // Each opening starts clean: what was resolved in the last import must not hide a row of this one.
    useEffect(() => {
        if (!isOpen) return;
        setResolvedPaths(new Set());
        setError(null);
        setBusy('idle');
    }, [isOpen, report]);

    const stats = useMemo(
        () => (report ? buildPlaylistImportReportStats(report) : []),
        [report],
    );
    const pendingRows = useMemo(
        () => filterPendingRows(report, resolvedPaths),
        [report, resolvedPaths],
    );
    const isBusy = busy !== 'idle';

    const resolveRow = useCallback((path: string) => {
        setResolvedPaths(current => {
            const next = new Set(current);
            next.add(path);
            return next;
        });
    }, []);

    const runRowAction = useCallback(async (action: () => Promise<void>, path: string) => {
        setBusy('row');
        setError(null);
        try {
            await action();
            resolveRow(path);
        } catch (cause) {
            console.error('[PlaylistImportReport] Row action failed:', cause);
            setError(t('localMusic.playlistImportFailed'));
        } finally {
            setBusy('idle');
        }
    }, [resolveRow, t]);

    const handleAcceptCandidate = useCallback((path: string, songId: string) => {
        void runRowAction(() => onAcceptCandidate(path, songId), path);
    }, [onAcceptCandidate, runRowAction]);

    const handleRemove = useCallback((path: string) => {
        void runRowAction(() => onRemoveRow(path), path);
    }, [onRemoveRow, runRowAction]);

    const handleAcceptAll = useCallback(async () => {
        setBusy('all');
        setError(null);
        try {
            await onAcceptAll(resolveAutoAcceptChoices(pendingRows));
            onClose();
        } catch (cause) {
            console.error('[PlaylistImportReport] Accept all failed:', cause);
            setError(t('localMusic.playlistImportFailed'));
        } finally {
            setBusy('idle');
        }
    }, [onAcceptAll, onClose, pendingRows, t]);

    const handleCancelImport = useCallback(async () => {
        setBusy('cancel');
        setError(null);
        try {
            await onCancelImport();
            onClose();
        } catch (cause) {
            console.error('[PlaylistImportReport] Cancel import failed:', cause);
            setError(t('localMusic.playlistImportFailed'));
        } finally {
            setBusy('idle');
        }
    }, [onCancelImport, onClose, t]);

    const footer = (
        <div className="flex w-full items-center justify-end gap-2">
            <SheetButton
                variant="danger"
                disabled={isBusy}
                onClick={() => void handleCancelImport()}
                data-testid="playlist-import-report-cancel-import"
            >
                {t('localMusic.playlistImportReportCancelImport')}
            </SheetButton>
            <SheetButton
                variant="primary"
                disabled={isBusy}
                onClick={() => void handleAcceptAll()}
                data-testid="playlist-import-report-accept-all"
            >
                {t('localMusic.playlistImportReportAcceptAll')}
            </SheetButton>
        </div>
    );

    return (
        <ThemedDialog
            isOpen={isOpen}
            onClose={onClose}
            isDaylight={isDaylight}
            size="m"
            title={t('localMusic.playlistImportReportTitle')}
            description={report ? report.playlistName : undefined}
            footer={footer}
            closeDisabled={isBusy}
        >
            <div className="flex min-h-0 flex-col gap-3" data-testid="playlist-import-report">
                <ul className="grid shrink-0 grid-cols-2 gap-1.5" aria-label={t('localMusic.playlistImportReportTitle')}>
                    {stats.map(stat => (
                        <li
                            key={stat.id}
                            data-testid="playlist-import-report-stat"
                            data-stat-id={stat.id}
                            className="rounded-lg bg-[var(--st-fill2)] px-2.5 py-1.5 text-[12px] text-[color:var(--st-t2)]"
                        >
                            {t(stat.labelKey, { count: stat.count })}
                        </li>
                    ))}
                </ul>
                {pendingRows.length === 0 ? (
                    <p className="px-1 py-3 text-center text-[12px] text-[color:var(--st-t3)]" data-testid="playlist-import-report-empty">
                        {t('localMusic.playlistImportReportEmpty')}
                    </p>
                ) : (
                    <ul className="flex max-h-[46vh] flex-col gap-1.5 overflow-y-auto" data-testid="playlist-import-report-rows">
                        {pendingRows.map(row => (
                            <li
                                key={row.path}
                                data-testid="playlist-import-report-row"
                                data-row-path={row.path}
                                className="rounded-lg border border-[color:var(--st-line)] px-2.5 py-2 text-[12px] text-[color:var(--st-t2)]"
                            >
                                <div className="truncate opacity-80" title={row.path}>
                                    — · {t('localMusic.playlistUnresolvedRow')} · {row.label}
                                </div>
                                {rowHasPickableCandidate(row) && (
                                    <>
                                        <div className="mt-1.5 text-[11px] text-[color:var(--st-t3)]">
                                            {t('localMusic.playlistImportReportPickCandidate')}
                                        </div>
                                        <div className="mt-1 flex flex-wrap gap-1.5">
                                            {row.candidates.map(candidate => (
                                                <button
                                                    key={candidate.songId}
                                                    type="button"
                                                    data-testid="playlist-import-report-candidate"
                                                    data-candidate-song-id={candidate.songId}
                                                    data-candidate-kind={candidate.kind}
                                                    disabled={isBusy}
                                                    onClick={() => handleAcceptCandidate(row.path, candidate.songId)}
                                                    className={CANDIDATE_CLASS}
                                                    title={candidate.label}
                                                >
                                                    {candidate.label}
                                                </button>
                                            ))}
                                        </div>
                                    </>
                                )}
                                <div className="mt-1.5 flex items-center justify-end gap-1">
                                    <button
                                        type="button"
                                        data-testid="playlist-import-report-select-file"
                                        disabled
                                        title={t('localMusic.playlistUnresolvedSelectFileUnavailable')}
                                        className={ROW_BUTTON_CLASS}
                                    >
                                        {t('localMusic.playlistUnresolvedSelectFile')}
                                    </button>
                                    <button
                                        type="button"
                                        data-testid="playlist-import-report-remove"
                                        disabled={isBusy}
                                        onClick={() => handleRemove(row.path)}
                                        className={ROW_BUTTON_CLASS}
                                    >
                                        {t('localMusic.playlistUnresolvedRemove')}
                                    </button>
                                    <button
                                        type="button"
                                        data-testid="playlist-import-report-ignore"
                                        disabled={isBusy}
                                        onClick={() => resolveRow(row.path)}
                                        className={ROW_BUTTON_CLASS}
                                    >
                                        {t('localMusic.playlistImportReportIgnore')}
                                    </button>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
                {error !== null && (
                    <p className="shrink-0 px-1 text-[12px] leading-[18px] text-[color:var(--st-err)]" role="alert" data-testid="playlist-import-report-error">
                        {error}
                    </p>
                )}
            </div>
        </ThemedDialog>
    );
};

export default PlaylistImportReportDialog;
