import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getLocalSongs } from '../../services/db';
import type { LocalSong } from '../../types';
import {
    applyLyricsRebuild,
    loadLyricsRebuildPreview,
    scanLyricsRebuild,
    type LyricsRebuildFacts,
    type LyricsRebuildPreview,
    type LyricsRebuildScanSummary,
    type LyricsRebuildVerdict,
} from '../../services/lyrics/lyricsRebuild';
import { QUALITY_ISSUE_KEYS } from '../../services/lyrics/lyricsQuality';

// src/components/lyrics-workspace/LyricsRebuildDialog.tsx
//
// 「用内嵌 / 外挂重写曲库里的歌词」。从设置 → 应用数据 → 重构歌词打开。
//
// 为什么是整屏覆盖层：它是一个批处理任务，做完就关，不需要和播放页或歌词工作台共存。
//
// 四组由 lyricsRebuild 判定，这里只负责呈现与选择：
//   direct     新的更好或至少不差 —— 默认勾选；
//   decide     可能变差（降级 / 少行 / 少时间 / 空行 / 回退）—— 默认不勾，逐条确认；
//   same       两份一样 —— 只列出来；
//   unreadable 没有可读的内嵌或外挂 —— 只列出来。
//
// 预览是两栏：左「库里现在」，右「将要写入」，按行号对齐，不同的行给底色。

export interface LyricsRebuildDialogProps {
    isOpen: boolean;
    onClose: () => void;
    /** 只扫这几首（单曲入口传当前歌）；不传就扫全库。 */
    songs?: LocalSong[];
}

type Phase = 'scanning' | 'ready' | 'applying' | 'done';

const VERDICT_GROUPS: LyricsRebuildVerdict[] = ['direct', 'decide', 'same', 'unreadable'];

/** 一个组一次渲染这么多行；4000 首的库不该在首屏铺出四千个 DOM 节点。 */
const PAGE_SIZE = 200;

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
    const [phase, setPhase] = useState<Phase>('scanning');
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const [summary, setSummary] = useState<LyricsRebuildScanSummary | null>(null);
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
    const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
    // 预览按需加载：扫描阶段只留事实，不把整库正文塞进内存。
    const [previews, setPreviews] = useState<Record<string, LyricsRebuildPreview | null>>({});
    const [previewLoading, setPreviewLoading] = useState<ReadonlySet<string>>(new Set());
    /** 每组已经铺出来的行数；点「显示更多」加一页。 */
    const [visible, setVisible] = useState<Record<string, number>>({});
    const [result, setResult] = useState<{ written: number; failed: number } | null>(null);
    const scanRef = useRef<{ aborted: boolean } | null>(null);
    const closeRef = useRef(onClose);
    closeRef.current = onClose;

    useEffect(() => {
        if (!isOpen) return;
        const signal: { aborted: boolean } = { aborted: false };
        scanRef.current = signal;
        setPhase('scanning');
        setSummary(null);
        setSelected(new Set());
        setExpanded(new Set());
        setPreviews({});
        setPreviewLoading(new Set());
        setVisible({});
        setResult(null);
        setProgress({ done: 0, total: 0 });
        void (async () => {
            const targets = scopeSongs ?? await getLocalSongs();
            if (scanRef.current?.aborted) return;
            const scan = await scanLyricsRebuild(targets, {
                onProgress: (done, total) => {
                    if (!scanRef.current?.aborted) setProgress({ done, total });
                },
                signal,
            });
            if (scanRef.current?.aborted) return;
            setSummary(scan);
            setSelected(new Set(scan.rows.filter(row => row.verdict === 'direct').map(row => row.songId)));
            setPhase(scan.cancelled ? 'done' : 'ready');
        })();
        return () => {
            signal.aborted = true;
        };
    }, [isOpen, scopeSongs]);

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

    const apply = useCallback(async () => {
        if (!summary || phase === 'applying') return;
        const rows = summary.rows.filter(row => selected.has(row.songId));
        if (rows.length === 0) return;
        setPhase('applying');
        const outcome = await applyLyricsRebuild(rows);
        setResult({ written: outcome.written, failed: outcome.failed });
        // 批次日志：失败就不打扰用户（功能本身已经完成），落盘位置由主进程决定。
        try {
            await window.electron?.appendLyricsRebuildLog?.(rows.map(row => ({
                at: new Date().toISOString(),
                songId: row.songId,
                title: row.title,
                verdict: row.verdict,
                tier: row.next.tier,
                lines: row.next.lines,
            })));
        } catch {
            // 日志是旁路，不影响结果。
        }
        setPhase('done');
    }, [phase, selected, summary]);

    if (!isOpen) return null;

    const groupRows = (verdict: LyricsRebuildVerdict): React.ReactNode => {
        const all = groups[verdict];
        const shown = visible[verdict] ?? PAGE_SIZE;
        const rows = all.slice(0, shown);
        return (
            <>
                {rows.map((row) => {
                    const isExpanded = expanded.has(row.songId);
                    const preview = previews[row.songId];
                    return (
                        <div key={row.songId} className="rounded-md px-2 py-1.5 hover:bg-[var(--st-fill1)]" data-lyrics-rebuild-row={row.songId}>
                            <label className="flex cursor-pointer items-start gap-2 text-[12px] leading-5">
                                <input
                                    type="checkbox"
                                    className="mt-0.5 accent-[var(--st-accent)]"
                                    checked={selected.has(row.songId)}
                                    onChange={() => toggle(row.songId)}
                                    data-lyrics-rebuild-check={row.songId}
                                />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-[color:var(--st-t1)]">
                                        {row.title}
                                        {row.artist ? <span className="opacity-60">{` · ${row.artist}`}</span> : null}
                                    </span>
                                    <span className="block text-[11px] text-[color:var(--st-t3)]">
                                        {`${describeFacts(row.current, t)} → ${describeFacts(row.next, t)}`}
                                        {row.candidate
                                            ? ` · ${t(row.candidate === 'sidecar' ? 'options.rebuildLyricsFromSidecar' : 'options.rebuildLyricsFromEmbedded')}`
                                            : ''}
                                    </span>
                                    {row.issues.length > 0 ? (
                                        <span className="mt-0.5 flex flex-wrap gap-1" data-lyrics-rebuild-issues={row.songId}>
                                            {row.issues.map(issue => (
                                                <span
                                                    key={issue}
                                                    className="rounded border border-rose-400/40 bg-rose-500/10 px-1 text-[10.5px] text-rose-300"
                                                >
                                                    {t(QUALITY_ISSUE_KEYS[issue])}
                                                </span>
                                            ))}
                                        </span>
                                    ) : null}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => toggleExpanded(row.songId)}
                                    className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-[color:var(--st-t3)] hover:bg-[var(--st-fill2)]"
                                    data-lyrics-rebuild-preview-toggle={row.songId}
                                >
                                    {t(isExpanded ? 'options.rebuildLyricsHidePreview' : 'options.rebuildLyricsPreview')}
                                </button>
                            </label>
                            {isExpanded ? (
                                previewLoading.has(row.songId) ? (
                                    <div className="px-2 py-1 text-[11px] text-[color:var(--st-t3)]" data-lyrics-rebuild-preview-loading={row.songId}>
                                        {t('options.rebuildLyricsPreviewLoading')}
                                    </div>
                                ) : preview ? (
                                    <PreviewPane
                                        leftLabel={t('options.rebuildLyricsCurrent')}
                                        rightLabel={t(row.candidate === 'embedded' ? 'options.rebuildLyricsFromEmbedded' : 'options.rebuildLyricsFromSidecar')}
                                        left={preview.current}
                                        right={preview.next}
                                        t={t}
                                    />
                                ) : (
                                    <div className="px-2 py-1 text-[11px] text-[color:var(--st-t3)]" data-lyrics-rebuild-preview-empty={row.songId}>
                                        {t('options.rebuildLyricsPreviewUnavailable')}
                                    </div>
                                )
                            ) : null}
                        </div>
                    );
                })}
                {all.length > rows.length ? (
                    <button
                        type="button"
                        onClick={() => setVisible((current) => ({ ...current, [verdict]: rows.length + PAGE_SIZE }))}
                        className="w-full rounded-md px-2 py-1 text-left text-[11px] text-[color:var(--st-t3)] hover:bg-[var(--st-fill1)]"
                        data-lyrics-rebuild-show-more={verdict}
                    >
                        {t('options.rebuildLyricsShowMore', { n: all.length - rows.length })}
                    </button>
                ) : null}
            </>
        );
    };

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

    const total = summary?.total ?? 0;
    const scanned = summary?.rows.length ?? 0;

    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]" data-lyrics-rebuild-layer="">
            <div
                className="flex max-h-full w-[900px] max-w-full flex-col gap-2 overflow-hidden rounded-xl border border-[color:var(--st-line)] bg-[var(--st-win)] p-4 text-[color:var(--st-t1)] shadow-2xl"
                data-lyrics-rebuild-dialog=""
            >
                <div className="flex shrink-0 items-baseline gap-2">
                    <div className="text-[13px] font-medium">{t('options.rebuildLyrics')}</div>
                    <div className="text-[11px] text-[color:var(--st-t3)]">{t('options.rebuildLyricsNote')}</div>
                    <div className="ml-auto shrink-0 text-[11px] text-[color:var(--st-t3)]" data-lyrics-rebuild-progress="">
                        {phase === 'scanning'
                            ? t('options.rebuildLyricsScanning', { done: progress?.done ?? 0, total: progress?.total ?? total })
                            : `${t('options.rebuildLyricsCounts', {
                                direct: groups.direct.length,
                                decide: groups.decide.length,
                                same: groups.same.length,
                                unreadable: groups.unreadable.length,
                            })}${summary && summary.counts.noCandidate > 0
                                ? ` · ${t('options.rebuildLyricsNoCandidate', { n: summary.counts.noCandidate })}`
                                : ''}`}
                    </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                    {phase === 'scanning' && scanned === 0 ? (
                        <div className="p-4 text-center text-[12px] text-[color:var(--st-t3)]">
                            {t('options.rebuildLyricsScanning', { done: progress?.done ?? 0, total: progress?.total ?? 0 })}
                        </div>
                    ) : null}
                    {VERDICT_GROUPS.map(verdict => (groups[verdict].length > 0 ? (
                        <section key={verdict} className="mb-2" data-lyrics-rebuild-group={verdict}>
                            <div className="px-2 text-[11px] uppercase tracking-wide text-[color:var(--st-t3)]">
                                {groupTitle(verdict)}
                            </div>
                            {groupRows(verdict)}
                        </section>
                    ) : null))}
                    {phase === 'ready' && summary && summary.rows.length === 0 ? (
                        <div className="p-4 text-center text-[12px] text-[color:var(--st-t3)]">
                            {t('options.rebuildLyricsNone')}
                        </div>
                    ) : null}
                    {result ? (
                        <div className="p-2 text-[12px] text-[color:var(--st-t2)]" data-lyrics-rebuild-result="">
                            {t('options.rebuildLyricsResult', { written: result.written, failed: result.failed })}
                        </div>
                    ) : null}
                </div>

                <div className="flex shrink-0 items-center justify-end gap-1.5">
                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded-lg px-3 py-1.5 text-[12.5px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill1)]"
                    >
                        {t('ui.close')}
                    </button>
                    <button
                        type="button"
                        data-lyrics-rebuild-apply=""
                        disabled={phase === 'scanning' || phase === 'applying' || selected.size === 0}
                        onClick={() => { void apply(); }}
                        className="rounded-lg bg-[var(--st-accent)] px-3 py-1.5 text-[12.5px] font-medium text-[color:var(--st-on-accent)] disabled:opacity-40"
                    >
                        {phase === 'applying'
                            ? t('options.rebuildLyricsApplying')
                            : t('options.rebuildLyricsApply', { n: selected.size })}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default LyricsRebuildDialog;
