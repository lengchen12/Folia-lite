// src/components/file-reconcile/FileReconcileDialog.tsx
// 「文件对账」：只读展示磁盘音频文件与 local_music 行的差异。不自动清理、不移动、不删除。
// 唯一动作是重新扫描某个根文件夹，让用户自己再决定（重扫沿用普通曲库扫描路径）。
import React from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import {
    reconcileLocalFiles,
    type LocalFileReconcileResult,
    type IgnoredFileReconcileEntry,
    type MissingRowInIgnoredFile,
    type MissingRowOnDisk,
    type MergedRowReconcileInfo,
    type OrphanAudioFile,
    type StaleMissingRow,
} from '../../services/library/localFileReconcile';
import { resyncFolder } from '../../services/localMusicService';
import { settingsTokens } from '../modal/settings/kit/kitTheme';
import { FloatingPanelFrame, FloatingPanelHeader } from '../floating-base/FloatingPanelFrame';
import { useGlassDaylight } from '../glass/useGlassDaylight';
import { useFileReconcilePanelStore } from '../../stores/useFileReconcilePanelStore';

const SURFACE_STYLE: CSSProperties = {
    ...settingsTokens(false),
    '--text-primary': '#f4f1fa',
} as CSSProperties;

const formatBytes = (n: number): string => {
    if (!Number.isFinite(n) || n <= 0) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
};

const rootOf = (filePath: string): string => filePath.split('/')[0] ?? '';

type Status = { kind: 'done' | 'failed'; text: string } | null;

const FileReconcileDialog: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
    const { t } = useTranslation();
    const isDaylight = useGlassDaylight();
    const [result, setResult] = React.useState<LocalFileReconcileResult | null>(null);
    const [loading, setLoading] = React.useState(false);
    const [failed, setFailed] = React.useState(false);
    const [rescanning, setRescanning] = React.useState<string | null>(null);
    const [status, setStatus] = React.useState<Status>(null);
    const loadRef = React.useRef(0);

    const load = React.useCallback(async () => {
        const requestId = ++loadRef.current;
        setLoading(true);
        setFailed(false);
        try {
            const next = await reconcileLocalFiles();
            if (requestId === loadRef.current) setResult(next);
        } catch {
            if (requestId === loadRef.current) setFailed(true);
        } finally {
            if (requestId === loadRef.current) setLoading(false);
        }
    }, []);

    React.useEffect(() => {
        if (!isOpen) return;
        setResult(null);
        setStatus(null);
        void load();
    }, [isOpen, load]);

    const rescan = async (root: string) => {
        if (rescanning !== null) return;
        setRescanning(root);
        setStatus(null);
        try {
            await resyncFolder(root, { force: true });
            setStatus({ kind: 'done', text: t('settings.fileReconcile.rescanned', { folder: root }) });
        } catch {
            setStatus({ kind: 'failed', text: t('settings.fileReconcile.rescanFailed') });
        } finally {
            setRescanning(null);
            await load();
        }
    };

    const Section: React.FC<{ title: string; count: number; children: React.ReactNode }> = ({ title, count, children }) => (
        <section className="flex flex-col gap-1" data-file-reconcile-section="">
            <h3 className="text-[12px] font-medium text-[color:var(--st-t1)]">{title} · {count}</h3>
            {count === 0 ? (
                <p className="px-1 text-[11px] text-[color:var(--st-t3)]">{t('settings.fileReconcile.sectionEmpty')}</p>
            ) : children}
        </section>
    );

    const Row: React.FC<{ path: string; title?: string; meta?: string; note?: string; showRescan?: boolean }> = ({
        path, title, meta, note, showRescan,
    }) => {
        const root = rootOf(path);
        return (
            <div className="flex items-center gap-2 rounded-md border border-[color:var(--st-line)] px-2 py-1.5">
                <div className="min-w-0 flex-1">
                    <p className="truncate text-[11.5px] text-[color:var(--st-t1)]">{title || path}</p>
                    <p className="truncate text-[10.5px] text-[color:var(--st-t3)]">{path}{meta ? ` · ${meta}` : ''}{note ? ` · ${note}` : ''}</p>
                </div>
                {showRescan && root ? (
                    <button
                        type="button"
                        onClick={() => void rescan(root)}
                        disabled={rescanning !== null}
                        className="shrink-0 rounded-md border border-[color:var(--st-line)] px-2 py-0.5 text-[10.5px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill)] disabled:opacity-40"
                        data-file-reconcile-rescan={root}
                    >
                        {rescanning === root ? t('settings.fileReconcile.rescanning') : t('settings.fileReconcile.rescan')}
                    </button>
                ) : null}
            </div>
        );
    };

    const reasonText = (entry: IgnoredFileReconcileEntry): string => (
        entry.reason.kind === 'foliaignore'
            ? t('settings.fileReconcile.reasonIgnore', { rule: entry.reason.ruleText, line: entry.reason.ruleLine })
            : t('settings.fileReconcile.reasonExcluded', { folder: entry.reason.folderPath })
    );

    const orphans: OrphanAudioFile[] = result?.orphanFiles ?? [];
    const ignored: IgnoredFileReconcileEntry[] = result?.ignoredFiles ?? [];
    const missing: MissingRowOnDisk[] = result?.missingRowsOnDisk ?? [];
    const stale: StaleMissingRow[] = result?.staleMissingRows ?? [];
    const ignoredMissing: MissingRowInIgnoredFile[] = result?.missingRowsInIgnoredFiles ?? [];
    const merged: MergedRowReconcileInfo[] = result?.mergedRows ?? [];

    return (
        <FloatingPanelFrame
            id="file-reconcile"
            open={isOpen}
            onClose={onClose}
            isDaylight={isDaylight}
            label={t('settings.fileReconcile.title')}
            testId="file-reconcile-dialog"
            className="w-[1080px] h-[min(86vh,760px)] gap-2 p-0"
        >
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 rounded-[13px] bg-[rgba(22,20,28,0.95)]" />
            <div className="relative flex min-h-0 flex-1 flex-col gap-2 px-3 pb-3" style={SURFACE_STYLE} data-file-reconcile-surface="">
                <FloatingPanelHeader title={t('settings.fileReconcile.title')} onClose={onClose} closeLabel={t('ui.close')} />
                <p className="shrink-0 px-1 text-[10.5px] leading-[15px] text-[color:var(--st-t3)]">
                    {t('settings.fileReconcile.note')}
                </p>
                <div className="flex shrink-0 items-center justify-between gap-2">
                    <p className={`text-[11px] ${status?.kind === 'failed' ? 'text-[#ffb4b4]' : 'text-[color:var(--st-accent)]'}`} data-file-reconcile-status="">
                        {status?.text ?? ''}
                    </p>
                    <button
                        type="button"
                        onClick={() => void load()}
                        disabled={loading || rescanning !== null}
                        className="rounded-md border border-[color:var(--st-line)] px-2.5 py-1 text-[11px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill)] disabled:opacity-40"
                        data-file-reconcile-refresh=""
                    >
                        {loading ? t('settings.fileReconcile.scanning') : t('settings.fileReconcile.refresh')}
                    </button>
                </div>
                {failed ? (
                    <p className="text-[11px] text-[#ffb4b4]" data-file-reconcile-error="">{t('settings.fileReconcile.loadFailed')}</p>
                ) : !result ? (
                    <p className="text-[11px] text-[color:var(--st-t3)]">{t('settings.fileReconcile.scanning')}</p>
                ) : (
                    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
                        <Section title={t('settings.fileReconcile.sectionOrphans')} count={orphans.length}>
                            {orphans.map(file => (
                                <Row
                                    key={file.filePath}
                                    path={file.filePath}
                                    meta={`${formatBytes(file.fileSize)} · ${t('settings.fileReconcile.reasonNotInDb')}`}
                                    showRescan
                                />
                            ))}
                        </Section>
                        <Section title={t('settings.fileReconcile.sectionIgnored')} count={ignored.length}>
                            {ignored.map(file => (
                                <Row
                                    key={file.filePath}
                                    path={file.filePath}
                                    meta={formatBytes(file.fileSize)}
                                    note={reasonText(file)}
                                    showRescan
                                />
                            ))}
                        </Section>
                        <Section title={t('settings.fileReconcile.sectionMissing')} count={missing.length}>
                            {missing.map(row => (
                                <Row key={row.rowId} path={row.filePath} title={row.title} note={`${t('settings.fileReconcile.whyMissing')}${row.hiddenByUser ? ` · ${t('settings.fileReconcile.hiddenTag')}` : ''}`} showRescan />
                            ))}
                        </Section>
                        <Section title={t('settings.fileReconcile.sectionStale')} count={stale.length}>
                            {stale.map(row => (
                                <Row
                                    key={row.rowId}
                                    path={row.filePath}
                                    title={row.title}
                                    meta={formatBytes(row.file.fileSize)}
                                    note={`${t('settings.fileReconcile.whyStale')}${row.hiddenByUser ? ` · ${t('settings.fileReconcile.hiddenTag')}` : ''}`}
                                    showRescan
                                />
                            ))}
                        </Section>
                        <Section title={t('settings.fileReconcile.sectionIgnoredMissing')} count={ignoredMissing.length}>
                            {ignoredMissing.map(row => (
                                <Row
                                    key={row.rowId}
                                    path={row.filePath}
                                    title={row.title}
                                    note={`${t('settings.fileReconcile.whyIgnoredMissing', { rule: reasonText({ ...row.ignoredFile }) })}${row.hiddenByUser ? ` · ${t('settings.fileReconcile.hiddenTag')}` : ''}`}
                                    showRescan
                                />
                            ))}
                        </Section>
                        <Section title={t('settings.fileReconcile.sectionMerged')} count={merged.length}>
                            {merged.map(row => (
                                <Row
                                    key={row.rowId}
                                    path={row.filePath}
                                    title={row.title}
                                    meta={row.onDisk || row.ignoredOnDisk ? undefined : t('settings.fileReconcile.whyMissing')}
                                    note={`${t('settings.fileReconcile.whyMerged', { id: row.mergedIntoId })}${row.hiddenByUser ? ` · ${t('settings.fileReconcile.hiddenTag')}` : ''}`}
                                    showRescan
                                />
                            ))}
                        </Section>
                        {result.unscannedRoots.length > 0 ? (
                            <Section title={t('settings.fileReconcile.sectionUnscanned')} count={result.unscannedRoots.length}>
                                {result.unscannedRoots.map(root => (
                                    <p key={root} className="px-2 text-[11px] text-[color:var(--st-t3)]">{root}</p>
                                ))}
                            </Section>
                        ) : null}
                    </div>
                )}
            </div>
        </FloatingPanelFrame>
    );
};

const FileReconcilePanel: React.FC = () => {
    const open = useFileReconcilePanelStore(state => state.open);
    const close = useFileReconcilePanelStore(state => state.closePanel);
    return <FileReconcileDialog isOpen={open} onClose={close} />;
};

export default FileReconcilePanel;
