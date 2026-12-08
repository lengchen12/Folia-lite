import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getLocalSongs } from '../../services/db';
import {
    applySidecarSyncRows,
    scanSidecarSync,
    type LyricsFacts,
    type SidecarSyncRow,
} from '../../services/lyrics/sidecarIngest';

// src/components/metadata-workspace/SidecarSyncDialog.tsx
//
// 批量的「用外挂替换曲库里的歌词」。
//
// 为什么是一个覆盖层、而不是新的浮层：它只在元数据工作台里有意义，独立开一个
// FloatingLayerId 要额外管互斥、焦点与 Esc，收益为零。这里用面板内的绝对定位层，
// 关闭即回到原来的列表状态。
//
// 三类行为的划分交给 sidecarIngest：
//   safe      外挂是逐字、或库里那份更少 —— 默认全选；
//   downgrade 外挂只有行级、库里已有逐字 —— 默认不选，必须逐条勾；
//   same      两份一样多 —— 只列出来，不参与写入。

export interface SidecarSyncDialogProps {
    isOpen: boolean;
    onClose: () => void;
}

type Phase = 'scanning' | 'ready' | 'applying' | 'done';

const describeFacts = (
    facts: LyricsFacts,
    t: (key: string, options?: Record<string, unknown>) => string,
): string => {
    if (facts.granularity === null) return t('lyricsWorkspace.sidecarIngestNoLyrics');
    const granularity = facts.granularity === 'word'
        ? t('lyricsWorkspace.lyricsStatusWord')
        : t('lyricsWorkspace.lyricsStatusLine');
    const provenance = facts.provenance === 'app'
        ? t('lyricsWorkspace.lyricsStatusApp')
        : t('lyricsWorkspace.lyricsStatusExternal');
    return `${granularity} · ${provenance} · ${t('lyricsWorkspace.sidecarIngestLines', { n: facts.lines })}`;
};

const SidecarSyncDialog: React.FC<SidecarSyncDialogProps> = ({ isOpen, onClose }) => {
    const { t } = useTranslation();
    const [phase, setPhase] = useState<Phase>('scanning');
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const [rows, setRows] = useState<SidecarSyncRow[]>([]);
    const [noSidecar, setNoSidecar] = useState(0);
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
    const [result, setResult] = useState<{ written: number; failed: number } | null>(null);

    useEffect(() => {
        if (!isOpen) return;
        const guard: { alive: boolean } = { alive: true };
        // 用一个函数读标志位：TS 会把对象属性的窄化带过 await，直接写 if (!guard.alive) 会被 D491 当成恒假。
        const cancelled = (): boolean => !guard.alive;
        setPhase('scanning');
        setRows([]);
        setSelected(new Set());
        setResult(null);
        setProgress({ done: 0, total: 0 });
        void (async () => {
            const songs = await getLocalSongs();
            if (cancelled()) return;
            const scan = await scanSidecarSync(songs, (done, total) => {
                if (guard.alive) setProgress({ done, total });
            });
            if (cancelled()) return;
            setRows(scan.rows);
            setNoSidecar(scan.noSidecar);
            setSelected(new Set(scan.rows.filter(row => row.verdict === 'safe').map(row => row.songId)));
            setPhase('ready');
        })();
        return () => {
            guard.alive = false;
        };
    }, [isOpen]);

    const groups = useMemo(() => ({
        safe: rows.filter(row => row.verdict === 'safe'),
        downgrade: rows.filter(row => row.verdict === 'downgrade'),
        same: rows.filter(row => row.verdict === 'same'),
    }), [rows]);

    const toggle = useCallback((songId: string) => {
        setSelected((current) => {
            const next = new Set(current);
            if (next.has(songId)) next.delete(songId);
            else next.add(songId);
            return next;
        });
    }, []);

    const apply = useCallback(async () => {
        if (phase === 'applying') return;
        setPhase('applying');
        const outcome = await applySidecarSyncRows([...selected]);
        setResult(outcome);
        setPhase('done');
    }, [phase, selected]);

    if (!isOpen) return null;

    const rowLine = (row: SidecarSyncRow): React.ReactNode => (
        <label
            key={row.songId}
            className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-[12px] leading-5 hover:bg-[var(--st-fill1)]"
            data-sidecar-sync-row={row.songId}
            data-sidecar-sync-verdict={row.verdict}
        >
            <input
                type="checkbox"
                className="mt-0.5 accent-[var(--st-accent)]"
                checked={selected.has(row.songId)}
                onChange={() => toggle(row.songId)}
                data-sidecar-sync-check={row.songId}
            />
            <span className="min-w-0 flex-1">
                <span className="block truncate text-[color:var(--st-t1)]">
                    {row.title}
                    {row.artist ? <span className="opacity-60">{` · ${row.artist}`}</span> : null}
                </span>
                <span className="block text-[11px] text-[color:var(--st-t3)]">
                    {`${describeFacts(row.library, t)} → ${describeFacts(row.sidecar, t)}`}
                </span>
            </span>
        </label>
    );

    return (
        <div
            className="absolute inset-0 z-30 flex items-center justify-center bg-black/35 p-6 backdrop-blur-[2px]"
            data-sidecar-sync-layer=""
        >
            <div
                className="flex max-h-full w-[760px] max-w-full flex-col gap-2 overflow-hidden rounded-xl border border-[color:var(--st-line)] bg-[var(--st-win)] p-4 text-[color:var(--st-t1)] shadow-2xl"
                data-sidecar-sync-dialog=""
            >
                <div className="flex shrink-0 items-center gap-2">
                    <div className="text-[13px] font-medium">{t('metadataWorkspace.sidecarSyncTitle')}</div>
                    <div className="ml-auto text-[11px] text-[color:var(--st-t3)]" data-sidecar-sync-progress="">
                        {phase === 'scanning' && progress
                            ? t('metadataWorkspace.sidecarSyncScanning', { done: progress.done, total: progress.total })
                            : t('metadataWorkspace.sidecarSyncCounts', {
                                safe: groups.safe.length,
                                downgrade: groups.downgrade.length,
                                same: groups.same.length,
                                none: noSidecar,
                            })}
                    </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto">
                    {groups.safe.length > 0 ? (
                        <section data-sidecar-sync-group="safe" className="mb-2">
                            <div className="px-2 text-[11px] uppercase tracking-wide text-[color:var(--st-t3)]">
                                {t('metadataWorkspace.sidecarSyncSafe', { n: groups.safe.length })}
                            </div>
                            {groups.safe.map(rowLine)}
                        </section>
                    ) : null}
                    {groups.downgrade.length > 0 ? (
                        <section data-sidecar-sync-group="downgrade" className="mb-2">
                            <div className="px-2 text-[11px] uppercase tracking-wide text-[color:var(--st-t3)]">
                                {t('metadataWorkspace.sidecarSyncDowngrade', { n: groups.downgrade.length })}
                            </div>
                            {groups.downgrade.map(rowLine)}
                        </section>
                    ) : null}
                    {groups.same.length > 0 ? (
                        <section data-sidecar-sync-group="same" className="mb-2">
                            <div className="px-2 text-[11px] uppercase tracking-wide text-[color:var(--st-t3)]">
                                {t('metadataWorkspace.sidecarSyncSame', { n: groups.same.length })}
                            </div>
                            {groups.same.map(rowLine)}
                        </section>
                    ) : null}
                    {phase === 'ready' && rows.length === 0 ? (
                        <div className="p-4 text-center text-[12px] text-[color:var(--st-t3)]">
                            {t('metadataWorkspace.sidecarSyncNoneToDo')}
                        </div>
                    ) : null}
                    {result ? (
                        <div className="p-2 text-[12px] text-[color:var(--st-t2)]" data-sidecar-sync-result="">
                            {t('metadataWorkspace.sidecarSyncResult', { written: result.written, failed: result.failed })}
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
                        data-sidecar-sync-apply=""
                        disabled={phase === 'scanning' || phase === 'applying' || selected.size === 0}
                        onClick={() => { void apply(); }}
                        className="rounded-lg bg-[var(--st-accent)] px-3 py-1.5 text-[12.5px] font-medium text-[color:var(--st-on-accent)] disabled:opacity-40"
                    >
                        {phase === 'applying'
                            ? t('metadataWorkspace.sidecarSyncApplying')
                            : t('metadataWorkspace.sidecarSyncApply', { n: selected.size })}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default SidecarSyncDialog;
