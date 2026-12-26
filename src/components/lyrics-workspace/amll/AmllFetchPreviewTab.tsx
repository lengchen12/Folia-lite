import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    parseFoliaLyricDocument,
} from '../../../utils/lyrics/foliaLyricDocument';
import { parseAmllRawLyrics } from '../../../services/amll/amllLyricsImport';
import { toSimplifiedChineseTtml } from '../../../services/amll/chineseScript';
import {
    useAmllSourceStore,
    type AmllSnapshotRow,
} from '../../../stores/useAmllSourceStore';
import { deriveAmllSidecarTarget } from '../../../services/lyrics/lyricsLibraryWrite';
import type { AmllErrorKind, AmllPlatform } from '../../../services/amll/amllApi';
import { Bar, Btn } from '../ui';

// src/components/lyrics-workspace/amll/AmllFetchPreviewTab.tsx
// 获取与预览页：左侧队列与逐字稿链接，右侧只读预览 + 写入曲库 / 保存侧车。
// 所有重活（批量获取、解析、写入）都在 store / 服务层，这里只做展示与确认。

type DialogState =
    | { kind: 'write-overwrite'; songId: string; candidateKey: string; simplify: boolean }
    | { kind: 'sidecar'; songId: string; candidateKey: string; overwrite: boolean; simplify: boolean }
    | null;

const formatClock = (ms: number): string => {
    const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
    const totalSeconds = Math.floor(safe / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const centis = Math.floor((safe % 1000) / 10);
    return `${minutes}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
};

const platformKey = (platform: AmllPlatform): string => `lyricsWorkspace.amll.platform-${platform}`;

const AmllFetchPreviewTab: React.FC = () => {
    const { t } = useTranslation();
    const snapshotRows = useAmllSourceStore(state => state.snapshotRows);
    const rows = useAmllSourceStore(state => state.rows);
    const run = useAmllSourceStore(state => state.run);
    const active = useAmllSourceStore(state => state.active);
    const librarySongs = useAmllSourceStore(state => state.librarySongs);
    const startBatch = useAmllSourceStore(state => state.startBatch);
    const abortBatch = useAmllSourceStore(state => state.abortBatch);
    const retrySong = useAmllSourceStore(state => state.retrySong);
    const selectCandidate = useAmllSourceStore(state => state.selectCandidate);
    const writeCandidate = useAmllSourceStore(state => state.writeCandidate);
    const saveSidecar = useAmllSourceStore(state => state.saveSidecar);

    const [busy, setBusy] = useState<'write' | 'sidecar' | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    const [dialog, setDialog] = useState<DialogState>(null);
    const [toSimplified, setToSimplified] = useState(false);

    const activeSong = active ? snapshotRows.find(row => row.songId === active.songId) : undefined;
    const activeRow = active ? rows[active.songId] : undefined;
    const activeCandidate = active
        ? activeRow?.candidates.find(candidate => candidate.key === active.candidateKey)
        : undefined;

    useEffect(() => {
        setBusy(null);
        setDialog(null);
        setActionError(null);
    }, [active?.songId, active?.candidateKey]);

    const previewParsed = useMemo(() => {
        if (!activeCandidate?.parsed) return null;
        if (!toSimplified) return activeCandidate.parsed;
        if (!activeSong) return null;
        const result = parseAmllRawLyrics(toSimplifiedChineseTtml(activeCandidate.raw), {
            key: activeSong.songId,
            title: activeSong.title,
            artist: activeSong.artist,
            album: activeSong.album,
        });
        return result.ok
            ? { fia: result.data.fia, lines: result.data.lines, chars: result.data.chars }
            : null;
    }, [activeCandidate?.parsed, activeCandidate?.raw, activeSong, toSimplified]);

    const parsedPreview = useMemo(() => {
        if (!previewParsed?.fia) return null;
        return parseFoliaLyricDocument(previewParsed.fia);
    }, [previewParsed?.fia]);

    const errorReason = (row: { error?: string; errorKind?: AmllErrorKind }): string => {
        if (row.errorKind) {
            return t(`lyricsWorkspace.amll.reason-${row.errorKind}`, { defaultValue: row.error ?? row.errorKind });
        }
        return row.error ?? t('lyricsWorkspace.amll.reason-unknown');
    };

    const handleStart = () => {
        setActionError(null);
        startBatch();
    };

    const handleWriteClick = async () => {
        if (!active || !activeCandidate || busy) return;
        if (!previewParsed) return;
        setActionError(null);
        setBusy('write');
        try {
            const result = await writeCandidate(active.songId, active.candidateKey, { simplify: toSimplified });
            if (result.ok) return;
            if (result.code === 'overwrite-needed') {
                setDialog({
                    kind: 'write-overwrite',
                    songId: active.songId,
                    candidateKey: active.candidateKey,
                    simplify: toSimplified,
                });
                return;
            }
            setActionError(t(`lyricsWorkspace.amll.writeError-${result.code}`));
        } finally {
            setBusy(null);
        }
    };

    const confirmWriteOverwrite = async () => {
        if (!dialog || dialog.kind !== 'write-overwrite' || busy) return;
        setBusy('write');
        try {
            const result = await writeCandidate(dialog.songId, dialog.candidateKey, {
                overwriteExisting: true,
                simplify: dialog.simplify,
            });
            if (result.ok) {
                setDialog(null);
                return;
            }
            setDialog(null);
            setActionError(t(`lyricsWorkspace.amll.writeError-${result.code}`));
        } finally {
            setBusy(null);
        }
    };

    const handleSidecarClick = () => {
        if (!active || !activeCandidate || busy) return;
        setActionError(null);
        setDialog({
            kind: 'sidecar',
            songId: active.songId,
            candidateKey: active.candidateKey,
            overwrite: false,
            simplify: toSimplified,
        });
    };

    const confirmSidecar = async () => {
        if (!dialog || dialog.kind !== 'sidecar' || busy) return;
        const current = dialog;
        setBusy('sidecar');
        try {
            const result = await saveSidecar(current.songId, current.candidateKey, {
                overwrite: current.overwrite,
                simplify: current.simplify,
            });
            if (result.ok) {
                setDialog(null);
                return;
            }
            if (result.code === 'overwrite-needed') {
                setDialog({ ...current, overwrite: true });
                return;
            }
            setDialog(null);
            setActionError(t(`lyricsWorkspace.amll.sidecarError-${result.code}`));
        } finally {
            setBusy(null);
        }
    };

    const dialogSong = dialog ? librarySongs.find(song => song.id === dialog.songId) : undefined;
    const dialogSnapshot = dialog ? snapshotRows.find(row => row.songId === dialog.songId) : undefined;
    const dialogTarget = dialogSong ? deriveAmllSidecarTarget(dialogSong) : null;

    const renderRowStatus = (row: AmllSnapshotRow) => {
        const rowState = rows[row.songId] ?? { status: 'idle' as const, candidates: [] };
        const retryable = rowState.status === 'failed'
            || rowState.status === 'rate-limited'
            || rowState.status === 'aborted';
        switch (rowState.status) {
            case 'idle':
                return <span className="text-[color:var(--st-t3)]">{t('lyricsWorkspace.amll.hintStart')}</span>;
            case 'queued':
                return <span className="text-[color:var(--st-t3)]">{t('lyricsWorkspace.amll.statusQueued')}</span>;
            case 'searching':
                return <span className="text-[color:var(--st-t2)]">{t('lyricsWorkspace.amll.statusSearching')}</span>;
            case 'fetching': {
                const progress = rowState.fetchProgress ?? { index: 1, total: 1 };
                return (
                    <span className="text-[color:var(--st-t2)]">
                        {t('lyricsWorkspace.amll.statusFetching', { index: progress.index, total: progress.total })}
                    </span>
                );
            }
            case 'ready':
                return (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {rowState.candidates.map((candidate, index) => {
                            const tooltip = [
                                candidate.meta.title || row.title,
                                candidate.meta.artists.join(' / '),
                                candidate.meta.albums.join(' / '),
                                `${t(platformKey(candidate.platform))} ${candidate.platformId}`,
                            ].filter(Boolean).join(' · ');
                            const selected = active?.songId === row.songId && active.candidateKey === candidate.key;
                            return (
                                <button
                                    key={candidate.key}
                                    type="button"
                                    data-amll-candidate={candidate.key}
                                    data-amll-song-id={row.songId}
                                    data-selected={selected ? 'true' : 'false'}
                                    title={tooltip}
                                    className={`rounded-sm text-[12px] underline decoration-dotted underline-offset-2 transition-colors ${selected
                                        ? 'font-semibold text-[color:var(--st-t1)]'
                                        : 'text-[color:var(--st-t2)] hover:text-[color:var(--st-t1)]'}`}
                                    onClick={() => selectCandidate(row.songId, candidate.key)}
                                >
                                    {t('lyricsWorkspace.amll.candidateLabel', { index: index + 1 })}
                                </button>
                            );
                        })}
                    </div>
                );
            case 'empty':
                return <span className="text-[color:var(--st-t3)]">{t('lyricsWorkspace.amll.statusEmpty')}</span>;
            case 'failed':
                return (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-[color:var(--st-t2)]">
                            {t('lyricsWorkspace.amll.statusFailed', { reason: errorReason(rowState) })}
                        </span>
                        <button
                            type="button"
                            data-amll-retry={row.songId}
                            disabled={run.active}
                            className="rounded border border-[color:var(--st-line)] px-1.5 py-0.5 text-[11px] text-[color:var(--st-t2)] disabled:cursor-not-allowed disabled:opacity-40 hover:bg-[var(--st-fill1)]"
                            onClick={() => retrySong(row.songId)}
                        >
                            {t('lyricsWorkspace.amll.retry')}
                        </button>
                    </div>
                );
            case 'rate-limited':
                return (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-[color:var(--st-t2)]">{t('lyricsWorkspace.amll.statusRateLimited')}</span>
                        {retryable ? (
                            <button
                                type="button"
                                data-amll-retry={row.songId}
                                disabled={run.active}
                                className="rounded border border-[color:var(--st-line)] px-1.5 py-0.5 text-[11px] text-[color:var(--st-t2)] disabled:cursor-not-allowed disabled:opacity-40 hover:bg-[var(--st-fill1)]"
                                onClick={() => retrySong(row.songId)}
                            >
                                {t('lyricsWorkspace.amll.retry')}
                            </button>
                        ) : null}
                    </div>
                );
            case 'aborted':
                return (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-[color:var(--st-t2)]">{t('lyricsWorkspace.amll.statusAborted')}</span>
                        {retryable ? (
                            <button
                                type="button"
                                data-amll-retry={row.songId}
                                disabled={run.active}
                                className="rounded border border-[color:var(--st-line)] px-1.5 py-0.5 text-[11px] text-[color:var(--st-t2)] disabled:cursor-not-allowed disabled:opacity-40 hover:bg-[var(--st-fill1)]"
                                onClick={() => retrySong(row.songId)}
                            >
                                {t('lyricsWorkspace.amll.retry')}
                            </button>
                        ) : null}
                    </div>
                );
            default:
                return null;
        }
    };

    const headerStatus = snapshotRows.length === 0
        ? t('lyricsWorkspace.amll.noSongsQueued')
        : (run.total > 0 || run.done > 0
            ? t('lyricsWorkspace.amll.fetchProgress', {
                done: run.done,
                total: run.total,
                requests: run.requests,
            })
            : t('lyricsWorkspace.amll.fetchIdle'));

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5" data-amll-fetch-tab="">
            <Bar testId="amll-fetch-bar">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] text-[color:var(--st-t2)]" data-amll-progress="">
                        {headerStatus}
                    </span>
                    <div className="flex items-center gap-2">
                        <Btn
                            testId="amll-abort"
                            disabled={!run.active}
                            onClick={abortBatch}
                        >
                            {t('lyricsWorkspace.cancel')}
                        </Btn>
                        <Btn
                            tone="primary"
                            testId="amll-start-fetch"
                            disabled={run.active || snapshotRows.length === 0}
                            onClick={handleStart}
                        >
                            {t('lyricsWorkspace.amll.startFetch')}
                        </Btn>
                    </div>
                </div>
            </Bar>

            {run.aborted === 'rate-limited' ? (
                <div
                    role="alert"
                    data-amll-rate-limit-banner=""
                    className="shrink-0 rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] px-3 py-2 text-[12px] text-[color:var(--st-t1)]"
                >
                    {t('lyricsWorkspace.amll.rateLimited')}
                </div>
            ) : null}

            <div className="flex min-h-0 flex-1 gap-2.5">
                <div className="flex min-h-0 w-[300px] shrink-0 flex-col overflow-hidden rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)]" data-amll-song-queue="">
                    {snapshotRows.length === 0 ? (
                        <div className="flex h-full items-center justify-center p-5 text-center text-[12px] text-[color:var(--st-t3)]">
                            {t('lyricsWorkspace.amll.emptySnapshot')}
                        </div>
                    ) : (
                        <div className="min-h-0 flex-1 overflow-y-auto">
                            <table className="w-full table-fixed border-separate border-spacing-0 text-left">
                                <thead className="sticky top-0 z-20">
                                    <tr className="text-[11px] text-[color:var(--st-t2)]">
                                        <th className="w-[55%] border-b border-[color:var(--st-line)] bg-[var(--st-menu)] px-2.5 py-2 font-medium">{t('lyricsWorkspace.amll.colTitle')}</th>
                                        <th className="border-b border-[color:var(--st-line)] bg-[var(--st-menu)] px-2.5 py-2 font-medium">{t('lyricsWorkspace.amll.colLyrics')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {snapshotRows.map(row => (
                                        <tr
                                            key={row.songId}
                                            data-amll-queue-row={row.songId}
                                            className="align-top text-[12px] [&>td]:border-b [&>td]:border-[color:var(--st-line2)] [&:last-child>td]:border-b-0"
                                        >
                                            <td className="px-2.5 py-2">
                                                <div className="truncate text-[color:var(--st-t1)]" title={row.title}>
                                                    {row.title}
                                                </div>
                                                <div className="mt-0.5 truncate text-[11px] text-[color:var(--st-t2)]" title={row.artist}>
                                                    {row.artist}
                                                </div>
                                                {row.album ? (
                                                    <div className="truncate text-[11px] text-[color:var(--st-t3)]" title={row.album}>
                                                        {row.album}
                                                    </div>
                                                ) : null}
                                            </td>
                                            <td className="px-2.5 py-2">
                                                {renderRowStatus(row)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>

                <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)]" data-amll-preview="">
                    {!active || !activeSong || !activeCandidate ? (
                        <div className="flex h-full items-center justify-center p-6 text-center text-[12px] text-[color:var(--st-t3)]">
                            {t('lyricsWorkspace.amll.previewEmpty')}
                        </div>
                    ) : (
                        <>
                            <div className="shrink-0 border-b border-[color:var(--st-line)] px-3.5 py-2.5">
                                <div className="flex items-center gap-2">
                                    <h3 className="text-[13px] font-semibold text-[color:var(--st-t1)]">
                                        {t('lyricsWorkspace.amll.previewTitle')}
                                    </h3>
                                    {toSimplified && activeCandidate.parsed ? (
                                        <span
                                            data-amll-simplified-marker=""
                                            className="rounded-full border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-1.5 py-0.5 text-[10px] text-[color:var(--st-t2)]"
                                        >
                                            {t('lyricsWorkspace.amll.convertedToSimplified')}
                                        </span>
                                    ) : null}
                                </div>
                                <div className="mt-1 truncate text-[12px] text-[color:var(--st-t1)]" title={activeSong.title}>
                                    {activeSong.title}
                                    {activeSong.artist ? <span className="text-[color:var(--st-t2)]"> · {activeSong.artist}</span> : null}
                                </div>
                                <div className="mt-0.5 truncate text-[11px] text-[color:var(--st-t2)]" title={[
                                    activeCandidate.meta.title,
                                    activeCandidate.meta.artists.join(' / '),
                                    activeCandidate.meta.albums.join(' / '),
                                ].filter(Boolean).join(' · ')}>
                                    <span>{t(platformKey(activeCandidate.platform))}</span>
                                    <span> · {activeCandidate.platformId}</span>
                                    {activeCandidate.meta.title ? <span> · {activeCandidate.meta.title}</span> : null}
                                    {activeCandidate.meta.artists.length > 0 ? (
                                        <span> · {activeCandidate.meta.artists.join(' / ')}</span>
                                    ) : null}
                                    {activeCandidate.meta.albums.length > 0 ? (
                                        <span> · {activeCandidate.meta.albums.join(' / ')}</span>
                                    ) : null}
                                </div>
                            </div>

                            <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
                                {!activeCandidate.parsed ? (
                                    <div className="rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill1)] p-3 text-[12px] text-[color:var(--st-t2)]" role="alert">
                                        {t('lyricsWorkspace.amll.parseFailed', {
                                            reason: activeCandidate.parseError
                                                ? t(`lyricsWorkspace.amll.parseError-${activeCandidate.parseError}`, {
                                                    defaultValue: activeCandidate.parseError,
                                                })
                                                : t('lyricsWorkspace.amll.parseError-unknown'),
                                        })}
                                    </div>
                                ) : parsedPreview ? (
                                    parsedPreview.lines.length > 0 ? (
                                        <div className="flex flex-col gap-1.5">
                                            {parsedPreview.lines.map((line, lineIndex) => (
                                                <div
                                                    key={`${line.startTime}-${lineIndex}`}
                                                    className="flex items-start gap-2.5 rounded-lg px-1.5 py-1 text-[12.5px] leading-[20px]"
                                                >
                                                    <span className="mt-0.5 w-[52px] shrink-0 font-mono text-[10.5px] text-[color:var(--st-t3)]">
                                                        {formatClock(line.startTime * 1000)}
                                                    </span>
                                                    <div className="min-w-0 flex-1 text-[color:var(--st-t1)]">
                                                        {Array.isArray(line.words) && line.words.length > 0 ? (
                                                            <div className="flex flex-wrap items-baseline gap-x-0.5 gap-y-0.5">
                                                                {line.words.map((word, wordIndex) => (
                                                                    <span
                                                                        key={wordIndex}
                                                                        title={`${formatClock(word.startTime * 1000)} – ${formatClock(word.endTime * 1000)}`}
                                                                        className="rounded px-0.5 hover:bg-[var(--st-fill1)]"
                                                                    >
                                                                        {word.text}
                                                                    </span>
                                                                ))}
                                                            </div>
                                                        ) : (
                                                            <span>{line.fullText}</span>
                                                        )}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <div className="text-[12px] text-[color:var(--st-t3)]">
                                            {t('lyricsWorkspace.amll.parseError-no-lines')}
                                        </div>
                                    )
                                ) : (
                                    <div className="text-[12px] text-[color:var(--st-t2)]" role="alert">
                                        {t('lyricsWorkspace.amll.parseFailed', {
                                            reason: t('lyricsWorkspace.amll.parseError-parse-failed'),
                                        })}
                                    </div>
                                )}
                            </div>

                            <div className="shrink-0 border-t border-[color:var(--st-line)] px-3.5 py-2.5">
                                <div className="flex flex-wrap items-center gap-2">
                                    <Btn
                                        tone="primary"
                                        testId="amll-write-lyrics"
                                        disabled={!previewParsed || busy !== null}
                                        onClick={() => { void handleWriteClick(); }}
                                    >
                                        {busy === 'write'
                                            ? t('lyricsWorkspace.amll.writing')
                                            : (activeCandidate.written
                                                ? t('lyricsWorkspace.amll.written')
                                                : t('lyricsWorkspace.amll.writeLyrics'))}
                                    </Btn>
                                    <Btn
                                        testId="amll-save-sidecar"
                                        disabled={busy !== null}
                                        onClick={handleSidecarClick}
                                    >
                                        {busy === 'sidecar'
                                            ? t('lyricsWorkspace.amll.savingSidecar')
                                            : (activeCandidate.sidecarSaved
                                                ? t('lyricsWorkspace.amll.sidecarSaved')
                                                : t('lyricsWorkspace.amll.saveSidecar'))}
                                    </Btn>
                                    <label className="inline-flex cursor-pointer select-none items-center gap-1.5 text-[12px] text-[color:var(--st-t2)]">
                                        <input
                                            type="checkbox"
                                            data-amll-convert-simplified=""
                                            className="h-3.5 w-3.5 cursor-pointer accent-[var(--st-accent)]"
                                            checked={toSimplified}
                                            disabled={busy !== null}
                                            onChange={event => setToSimplified(event.target.checked)}
                                        />
                                        <span>{t('lyricsWorkspace.amll.convertToSimplified')}</span>
                                    </label>
                                    {activeCandidate.parsed?.lines ? (
                                        <span className="ml-auto text-[11px] text-[color:var(--st-t3)]">
                                            {t('lyricsWorkspace.amll.parsedInfo', { lines: activeCandidate.parsed.lines })}
                                        </span>
                                    ) : null}
                                </div>
                                {actionError ? (
                                    <p className="mt-2 text-[12px] text-[color:var(--st-t2)]" role="alert" data-amll-action-error="">
                                        {actionError}
                                    </p>
                                ) : null}
                            </div>

                            {dialog ? (
                                <div
                                    className="absolute inset-0 z-30 flex items-center justify-center bg-black/25 p-4"
                                    data-amll-dialog={dialog.kind}
                                >
                                    <div className="w-[420px] max-w-full rounded-xl border border-[color:var(--st-line)] bg-[var(--st-menu)] p-4 shadow-2xl">
                                        {dialog.kind === 'write-overwrite' ? (
                                            <>
                                                <h4 className="text-[13px] font-semibold text-[color:var(--st-t1)]">
                                                    {t('lyricsWorkspace.amll.confirmOverwriteTitle')}
                                                </h4>
                                                <p className="mt-2 text-[12px] leading-[18px] text-[color:var(--st-t2)]">
                                                    {t('lyricsWorkspace.amll.confirmOverwriteDesc')}
                                                </p>
                                                <div className="mt-4 flex justify-end gap-2">
                                                    <Btn
                                                        testId="amll-dialog-cancel"
                                                        disabled={busy !== null}
                                                        onClick={() => setDialog(null)}
                                                    >
                                                        {t('lyricsWorkspace.cancel')}
                                                    </Btn>
                                                    <Btn
                                                        tone="primary"
                                                        testId="amll-dialog-confirm"
                                                        disabled={busy !== null}
                                                        onClick={() => { void confirmWriteOverwrite(); }}
                                                    >
                                                        {t('lyricsWorkspace.amll.confirmOverwrite')}
                                                    </Btn>
                                                </div>
                                            </>
                                        ) : (
                                            <>
                                                <h4 className="text-[13px] font-semibold text-[color:var(--st-t1)]">
                                                    {t('lyricsWorkspace.amll.sidecarConfirmTitle')}
                                                </h4>
                                                <p className="mt-2 text-[12px] leading-[18px] text-[color:var(--st-t2)]">
                                                    {t('lyricsWorkspace.amll.sidecarConfirmDesc', {
                                                        song: dialogSnapshot
                                                            ? (dialogSnapshot.artist
                                                                ? `${dialogSnapshot.title} · ${dialogSnapshot.artist}`
                                                                : dialogSnapshot.title)
                                                            : dialog.songId,
                                                    })}
                                                </p>
                                                <div className="mt-2 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-2.5 py-1.5 font-mono text-[11px] break-all text-[color:var(--st-t1)]" data-amll-sidecar-target="">
                                                    {dialogTarget?.targetPath ?? t('lyricsWorkspace.amll.sidecarUnknownPath')}
                                                </div>
                                                {dialog.overwrite ? (
                                                    <p className="mt-2 text-[12px] font-medium text-[color:var(--st-t1)]" role="alert">
                                                        {t('lyricsWorkspace.amll.sidecarOverwriteNeeded')}
                                                    </p>
                                                ) : null}
                                                <p className="mt-2 text-[11.5px] leading-[17px] text-[color:var(--st-t3)]">
                                                    {t('lyricsWorkspace.amll.sidecarHigherPriorityNote')}
                                                </p>
                                                <div className="mt-4 flex justify-end gap-2">
                                                    <Btn
                                                        testId="amll-dialog-cancel"
                                                        disabled={busy !== null}
                                                        onClick={() => setDialog(null)}
                                                    >
                                                        {t('lyricsWorkspace.cancel')}
                                                    </Btn>
                                                    <Btn
                                                        tone="primary"
                                                        testId="amll-dialog-confirm"
                                                        disabled={busy !== null}
                                                        onClick={() => { void confirmSidecar(); }}
                                                    >
                                                        {dialog.overwrite
                                                            ? t('lyricsWorkspace.amll.sidecarOverwrite')
                                                            : t('lyricsWorkspace.amll.sidecarConfirmAction')}
                                                    </Btn>
                                                </div>
                                            </>
                                        )}
                                    </div>
                                </div>
                            ) : null}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};

export default AmllFetchPreviewTab;
