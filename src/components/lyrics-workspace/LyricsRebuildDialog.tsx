import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getLocalSongs } from '../../services/db';
import type { LocalSong } from '../../types';
import { FloatingPanelFrame, FloatingPanelHeader } from '../floating-base/FloatingPanelFrame';
import { useGlassDaylight } from '../glass/useGlassDaylight';
import { useLyricsRebuildJobStore } from '../../stores/useLyricsRebuildJobStore';
import {
    loadLyricsRebuildPreview,
    scanLyricsRebuild,
    type LyricsRebuildFacts,
    type LyricsRebuildPreview,
    type LyricsRebuildRow,
    type LyricsRebuildScanSummary,
    type LyricsRebuildVerdict,
} from '../../services/lyrics/lyricsRebuild';
import { QUALITY_ISSUE_KEYS } from '../../services/lyrics/lyricsQuality';

// src/components/lyrics-workspace/LyricsRebuildDialog.tsx
//
// 「用内嵌 / 外挂重写曲库里的歌词」。入口：设置 → 应用数据 → 重构歌词，以及歌词工作台第一步的单曲入口。
//
// 外壳是 FloatingPanelFrame（居中、幕布、液态玻璃、Esc、点幕布关闭），所以打开它会顶掉其它临时浮层；
// 它自己挂在 AppOverlays 上，关掉设置也不会被一起卸载。
//
// 四组由 lyricsRebuild 判定，这里只负责呈现与选择：
//   decide     可能变差（降级 / 少行 / 少时间 / 空行 / 回退）—— 排最前，默认不勾，逐条确认，不分页；
//   direct     新的更好或至少不差 —— 默认勾选，按 10 首一页；
//   same       两份一样 —— 只列出来；
//   unreadable 没有可读的内嵌或外挂 —— 只列出来。
//
// 写入任务在 useLyricsRebuildJobStore 里跑：面板关掉不会打断它，回来时进度和结果都还在。

export interface LyricsRebuildDialogProps {
    isOpen: boolean;
    onClose: () => void;
    /** 只扫这几首（单曲入口传当前歌）；不传就扫全库。 */
    songs?: LocalSong[];
}

/** 用户要确认的排前面，剩下的按「可直接用 → 不用动 → 读不到」排。 */
const GROUP_ORDER: LyricsRebuildVerdict[] = ['decide', 'direct', 'same', 'unreadable'];

/** 除「需要确认」外，每组一次铺这么多行；4000 首的库不该在首屏铺出四千个 DOM 节点。 */
const PAGE_SIZE = 10;

const ROW_GRID = 'grid grid-cols-[24px_minmax(0,2.2fr)_minmax(0,1.5fr)_minmax(0,1.5fr)_60px] items-start gap-2 px-2 py-1.5';

const describeFacts = (
    facts: LyricsRebuildFacts,
    t: (key: string, options?: Record<string, unknown>) => string,
): string => {
    if (facts.tier === 'none') return t('options.rebuildLyricsNoLyrics');
    const tier = facts.tier === 'word'
        ? t('lyricsWorkspace.lyricsStatusWord')
        : facts.tier === 'line'
            ? t('lyricsWorkspace.lyricsStatusLine')
            : t('options.rebuildLyricsPlain');
    return `${tier} · ${t('options.rebuildLyricsLines', { n: facts.lines })}`;
};

const splitLines = (text: string): string[] => text.split('\n');

/** 两栏预览：左库里、右候选，按行号对齐；内容不同的行给底色。 */
const PreviewPane: React.FC<{
    leftLabel: string;
    rightLabel: string;
    left: string;
    right: string;
    t: (key: string, options?: Record<string, unknown>) => string;
}> = ({ leftLabel, rightLabel, left, right, t }) => {
    const leftLines = splitLines(left);
    const rightLines = splitLines(right);
    const rows = Math.max(leftLines.length, rightLines.length);
    return (
        <div className="mt-1.5 grid min-h-0 grid-cols-2 gap-2" data-lyrics-rebuild-preview="">
            {[leftLabel, rightLabel].map((label, side) => (
                <section key={label} className="flex min-h-0 flex-col rounded-md border border-[color:var(--st-line)]">
                    <div className="shrink-0 border-b border-[color:var(--st-line)] px-2 py-1 text-[11px] text-[color:var(--st-t3)]">
                        {label}
                    </div>
                    <div className="min-h-0 flex-1 overflow-auto">
                        <table className="w-full border-collapse text-[11px] leading-4">
                            <tbody>
                                {Array.from({ length: rows }, (_, index) => {
                                    const line = (side === 0 ? leftLines : rightLines)[index] ?? '';
                                    const differs = leftLines[index] !== rightLines[index];
                                    return (
                                        <tr
                                            key={index}
                                            className={differs
                                                ? side === 0 ? 'bg-rose-500/10' : 'bg-emerald-500/10'
                                                : undefined}
                                        >
                                            <td className="w-8 select-none px-1 text-right align-top opacity-40">{index + 1}</td>
                                            <td className="whitespace-pre-wrap break-all px-1 text-[color:var(--st-t2)]">
                                                {line || ' '}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </section>
            ))}
            <div className="col-span-2 text-[10.5px] text-[color:var(--st-t3)]">
                {t('options.rebuildLyricsPreviewNote')}
            </div>
        </div>
    );
};

const LyricsRebuildDialog: React.FC<LyricsRebuildDialogProps> = ({ isOpen, onClose, songs: scopeSongs }) => {
    const { t } = useTranslation();
    const isDaylight = useGlassDaylight();
    const [scanning, setScanning] = useState(true);
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const [summary, setSummary] = useState<LyricsRebuildScanSummary | null>(null);
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
    const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
    // 预览按需加载：扫描阶段只留事实，不把整库正文塞进内存。
    const [previews, setPreviews] = useState<Record<string, LyricsRebuildPreview | null>>({});
    const [previewLoading, setPreviewLoading] = useState<ReadonlySet<string>>(new Set());
    /** 每组已经铺出来的行数；「需要确认」不翻页，这里不记它。 */
    const [visible, setVisible] = useState<Record<string, number>>({});
    /** 写入完成后重新扫一遍，让写过的歌从「可以直接写入」里消失。 */
    const [scanToken, setScanToken] = useState(0);
    const finishedRef = useRef(false);

    const jobRunning = useLyricsRebuildJobStore(state => state.running);
    const jobFinished = useLyricsRebuildJobStore(state => state.finished);
    const jobDone = useLyricsRebuildJobStore(state => state.done);
    const jobTotal = useLyricsRebuildJobStore(state => state.total);
    const jobWritten = useLyricsRebuildJobStore(state => state.written);
    const jobFailed = useLyricsRebuildJobStore(state => state.failed);
    const startJob = useLyricsRebuildJobStore(state => state.start);
    const resetJob = useLyricsRebuildJobStore(state => state.reset);

    useEffect(() => {
        if (!isOpen) return undefined;
        const signal: { aborted: boolean } = { aborted: false };
        // TS 的控制流分析看不到 cleanup 里的赋值，经函数读一次它就不再把值窄化成 false。
        const isAborted = () => signal.aborted;
        setScanning(true);
        setSummary(null);
        setSelected(new Set());
        setExpanded(new Set());
        setPreviews({});
        setPreviewLoading(new Set());
        setVisible({});
        setProgress({ done: 0, total: 0 });
        void (async () => {
            const targets = scopeSongs ?? await getLocalSongs();
            if (isAborted()) return;
            const scan = await scanLyricsRebuild(targets, {
                onProgress: (done, total) => {
                    if (!isAborted()) setProgress({ done, total });
                },
                signal,
            });
            if (isAborted()) return;
            setSummary(scan);
            setSelected(new Set(scan.rows.filter(row => row.verdict === 'direct').map(row => row.songId)));
            setScanning(false);
        })();
        return () => {
            signal.aborted = true;
        };
    }, [isOpen, scopeSongs, scanToken]);

    // 写入完成后重扫一次：写过的歌应该在「已经一样」里，而不是还挂在「可以直接写入」。
    useEffect(() => {
        if (jobFinished && !finishedRef.current) {
            finishedRef.current = true;
            setScanToken(token => token + 1);
        } else if (!jobFinished) {
            finishedRef.current = false;
        }
    }, [jobFinished]);

    const groups = useMemo(() => {
        const rows = summary?.rows ?? [];
        return {
            direct: rows.filter(row => row.verdict === 'direct'),
            decide: rows.filter(row => row.verdict === 'decide'),
            same: rows.filter(row => row.verdict === 'same'),
            unreadable: rows.filter(row => row.verdict === 'unreadable'),
        };
    }, [summary]);

    const toggle = useCallback((songId: string) => {
        setSelected((current) => {
            const next = new Set(current);
            if (next.has(songId)) next.delete(songId);
            else next.add(songId);
            return next;
        });
    }, []);

    const toggleExpanded = useCallback((songId: string) => {
        const willExpand = !expanded.has(songId);
        setExpanded((current) => {
            const next = new Set(current);
            if (next.has(songId)) next.delete(songId);
            else next.add(songId);
            return next;
        });
        if (!willExpand || songId in previews) return;
        setPreviewLoading((current) => new Set(current).add(songId));
        void loadLyricsRebuildPreview(songId)
            .then((preview) => {
                setPreviews((current) => ({ ...current, [songId]: preview }));
            })
            .catch(() => {
                setPreviews((current) => ({ ...current, [songId]: null }));
            })
            .finally(() => {
                setPreviewLoading((current) => {
                    const next = new Set(current);
                    next.delete(songId);
                    return next;
                });
            });
    }, [expanded, previews]);

    const apply = useCallback(() => {
        if (!summary || jobRunning) return;
        const rows = summary.rows.filter(row => selected.has(row.songId));
        if (rows.length === 0) return;
        void startJob(rows);
    }, [jobRunning, selected, startJob, summary]);

    // 关掉面板不打断写入；只有任务已经结束（或从没开始）时才把结果清掉，
    // 这样执行中关掉再打开，进度还在。
    const handleClose = useCallback(() => {
        if (!useLyricsRebuildJobStore.getState().running) resetJob();
        onClose();
    }, [onClose, resetJob]);

    const groupTitle = (verdict: LyricsRebuildVerdict): string => {
        const count = groups[verdict].length;
        switch (verdict) {
            case 'direct':
                return t('options.rebuildLyricsGroupDirect', { n: count });
            case 'decide':
                return t('options.rebuildLyricsGroupDecide', { n: count });
            case 'same':
                return t('options.rebuildLyricsGroupSame', { n: count });
            case 'unreadable':
                return t('options.rebuildLyricsGroupUnreadable', { n: count });
        }
    };

    const renderRow = (row: LyricsRebuildRow): React.ReactNode => {
        const isExpanded = expanded.has(row.songId);
        const preview = previews[row.songId];
        const selectable = row.verdict === 'direct' || row.verdict === 'decide';
        return (
            <div key={row.songId} data-lyrics-rebuild-row={row.songId}>
                <div className={`${ROW_GRID} hover:bg-[var(--st-fill1)]`}>
                    <input
                        type="checkbox"
                        className="mt-0.5 accent-[var(--st-accent)]"
                        checked={selected.has(row.songId)}
                        disabled={!selectable}
                        onChange={() => toggle(row.songId)}
                        data-lyrics-rebuild-check={row.songId}
                    />
                    <span className="min-w-0">
                        <span className="block truncate text-[12px] leading-5 text-[color:var(--st-t1)]">
                            {row.title}
                            {row.artist ? <span className="opacity-60">{` · ${row.artist}`}</span> : null}
                        </span>
                        {row.issues.length > 0 ? (
                            <span className="mt-0.5 flex flex-wrap gap-1" data-lyrics-rebuild-issues={row.songId}>
                                {row.issues.map(issue => (
                                    <span
                                        key={issue}
                                        className="rounded border border-rose-400/40 bg-rose-500/10 px-1 text-[10px] text-rose-300"
                                    >
                                        {t(QUALITY_ISSUE_KEYS[issue])}
                                    </span>
                                ))}
                            </span>
                        ) : null}
                    </span>
                    <span className="min-w-0 text-[11.5px] leading-5 text-[color:var(--st-t2)]">
                        {describeFacts(row.next, t)}
                        <span className="block text-[10.5px] text-[color:var(--st-t3)]">
                            {t(row.candidate === 'embedded' ? 'options.rebuildLyricsFromEmbedded' : 'options.rebuildLyricsFromSidecar')}
                        </span>
                    </span>
                    <span className="min-w-0 text-[11.5px] leading-5 text-[color:var(--st-t2)]">
                        {describeFacts(row.current, t)}
                    </span>
                    <button
                        type="button"
                        onClick={() => toggleExpanded(row.songId)}
                        className="rounded px-1 py-0.5 text-[11px] text-[color:var(--st-t3)] hover:bg-[var(--st-fill2)]"
                        data-lyrics-rebuild-preview-toggle={row.songId}
                    >
                        {t(isExpanded ? 'options.rebuildLyricsHidePreview' : 'options.rebuildLyricsPreview')}
                    </button>
                </div>
                {isExpanded ? (
                    previewLoading.has(row.songId) ? (
                        <div className="px-2 pb-2 text-[11px] text-[color:var(--st-t3)]" data-lyrics-rebuild-preview-loading={row.songId}>
                            {t('options.rebuildLyricsPreviewLoading')}
                        </div>
                    ) : preview ? (
                        <div className="px-2 pb-2">
                            <PreviewPane
                                leftLabel={t('options.rebuildLyricsCurrent')}
                                rightLabel={t(row.candidate === 'embedded' ? 'options.rebuildLyricsFromEmbedded' : 'options.rebuildLyricsFromSidecar')}
                                left={preview.current}
                                right={preview.next}
                                t={t}
                            />
                        </div>
                    ) : (
                        <div className="px-2 pb-2 text-[11px] text-[color:var(--st-t3)]" data-lyrics-rebuild-preview-empty={row.songId}>
                            {t('options.rebuildLyricsPreviewUnavailable')}
                        </div>
                    )
                ) : null}
            </div>
        );
    };

    const renderGroup = (verdict: LyricsRebuildVerdict): React.ReactNode => {
        const all = groups[verdict];
        const paginated = verdict !== 'decide';
        const shown = paginated ? (visible[verdict] ?? PAGE_SIZE) : all.length;
        const rows = all.slice(0, shown);
        return (
            <section key={verdict} className="mb-3" data-lyrics-rebuild-group={verdict}>
                <div className="mb-1 px-2 text-[11px] uppercase tracking-wide text-[color:var(--st-t3)]">
                    {groupTitle(verdict)}
                </div>
                <div className="overflow-hidden rounded-lg border border-[color:var(--st-line)]">
                    <div className={`${ROW_GRID} border-b border-[color:var(--st-line)] bg-[var(--st-fill1)] text-[10px] uppercase tracking-wide text-[color:var(--st-t3)]`}>
                        <span />
                        <span>{t('options.rebuildLyricsTableSong')}</span>
                        <span>{t('options.rebuildLyricsTableNext')}</span>
                        <span>{t('options.rebuildLyricsTableLibrary')}</span>
                        <span />
                    </div>
                    {rows.map(renderRow)}
                    {all.length > rows.length ? (
                        <button
                            type="button"
                            onClick={() => setVisible((current) => ({ ...current, [verdict]: rows.length + PAGE_SIZE }))}
                            className="w-full px-2 py-1.5 text-left text-[11px] text-[color:var(--st-t3)] hover:bg-[var(--st-fill1)]"
                            data-lyrics-rebuild-show-more={verdict}
                        >
                            {t('options.rebuildLyricsShowMore', { n: all.length - rows.length })}
                        </button>
                    ) : null}
                </div>
            </section>
        );
    };

    const total = summary?.total ?? 0;
    const scanned = summary?.rows.length ?? 0;
    const applying = jobRunning;
    const progressPercent = jobTotal > 0 ? Math.round((jobDone / jobTotal) * 100) : 0;

    return (
        <FloatingPanelFrame
            id="lyrics-rebuild"
            open={isOpen}
            onClose={handleClose}
            isDaylight={isDaylight}
            label={t('options.rebuildLyrics')}
            className="w-[1000px] max-h-[86vh] gap-2 p-0"
            testId="lyrics-rebuild-dialog"
        >
            <FloatingPanelHeader
                title={t('options.rebuildLyrics')}
                subtitle={t('options.rebuildLyricsNote')}
                onClose={handleClose}
                closeLabel={t('ui.close')}
            />
            <div className="flex min-h-0 flex-1 flex-col gap-2 px-3 pb-3">
                <div className="flex shrink-0 items-center gap-2 text-[11px] text-[color:var(--st-t3)]">
                    <span data-lyrics-rebuild-progress="">
                        {scanning
                            ? t('options.rebuildLyricsScanning', { done: progress?.done ?? 0, total: progress?.total ?? total })
                            : `${t('options.rebuildLyricsCounts', {
                                direct: groups.direct.length,
                                decide: groups.decide.length,
                                same: groups.same.length,
                                unreadable: groups.unreadable.length,
                            })}${summary && summary.counts.noCandidate > 0
                                ? ` · ${t('options.rebuildLyricsNoCandidate', { n: summary.counts.noCandidate })}`
                                : ''}`}
                    </span>
                    {applying || jobFinished ? (
                        <span className="ml-auto flex min-w-[220px] items-center gap-2" data-lyrics-rebuild-job="">
                            <span className="h-1 flex-1 overflow-hidden rounded bg-[var(--st-fill1)]">
                                <span
                                    className="block h-full rounded bg-[var(--st-accent)] transition-[width] duration-200"
                                    style={{ width: `${jobFinished ? 100 : progressPercent}%` }}
                                />
                            </span>
                            <span className="shrink-0 tabular-nums">
                                {jobFinished
                                    ? t('options.rebuildLyricsResult', { written: jobWritten, failed: jobFailed })
                                    : t('options.rebuildLyricsApplyProgress', { done: jobDone, total: jobTotal })}
                            </span>
                        </span>
                    ) : null}
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                    {scanning && scanned === 0 ? (
                        <div className="p-4 text-center text-[12px] text-[color:var(--st-t3)]">
                            {t('options.rebuildLyricsScanning', { done: progress?.done ?? 0, total: progress?.total ?? 0 })}
                        </div>
                    ) : null}
                    {GROUP_ORDER.map(verdict => (groups[verdict].length > 0 ? renderGroup(verdict) : null))}
                    {!scanning && summary && summary.rows.length === 0 ? (
                        <div className="p-4 text-center text-[12px] text-[color:var(--st-t3)]">
                            {t('options.rebuildLyricsNone')}
                        </div>
                    ) : null}
                </div>

                <div className="flex shrink-0 items-center justify-end gap-1.5">
                    <button
                        type="button"
                        onClick={handleClose}
                        className="rounded-lg px-3 py-1.5 text-[12.5px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill1)]"
                    >
                        {t('ui.close')}
                    </button>
                    <button
                        type="button"
                        data-lyrics-rebuild-apply=""
                        disabled={scanning || applying || selected.size === 0}
                        onClick={apply}
                        className="rounded-lg bg-[var(--st-accent)] px-3 py-1.5 text-[12.5px] font-medium text-[color:var(--st-on-accent)] disabled:opacity-40"
                    >
                        {applying
                            ? t('options.rebuildLyricsApplying')
                            : t('options.rebuildLyricsApply', { n: selected.size })}
                    </button>
                </div>
            </div>
        </FloatingPanelFrame>
    );
};

export default LyricsRebuildDialog;
