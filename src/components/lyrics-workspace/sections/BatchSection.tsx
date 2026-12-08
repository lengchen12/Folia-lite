import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ListMusic, Play, Square } from 'lucide-react';
import type { LocalPlaylist } from '../../../types';
import { getLocalPlaylists } from '../../../services/localPlaylistService';
import {
    cancelBatchLyricsRun,
    getBatchLyricsState,
    keepBatchLyricsState,
    resetBatchLyricsState,
    runBatchLyrics,
    subscribeBatchLyrics,
    type BatchLyricsEntry,
    type BatchLyricsState,
} from '../../../services/lyrics/batchLyricsRun';
import { Bar, Btn, Group, Hint, ThinBar, TranscriptWindowToggle } from '../ui';
import {
    readBatchTranscriptWindow,
    saveBatchTranscriptWindow,
    type TranscriptWindow,
} from '../../../services/lyrics/transcriptWindowPreference';

// src/components/lyrics-workspace/sections/BatchSection.tsx
// 工作台的「批量处理」分区：整张歌单从第一首跑到最后一首。
//
// 它不是第五步，而是一条平行的轨：入口和 1–4 步并排，因为批量不针对当前这首歌。
// 运行状态活在 batchLyricsRun 里（模块级），所以切到别的分区再回来，进度还在。
//
// 三件事在界面上必须说得清楚：不联网、可以中途停、已写过的不重跑（幂等）。

/** 这里的歌单选择器是自己画的：原生 `<select>` 的下拉是系统配色，在这扇深色窗里会跳出来一片白。 */
const PlaylistPicker: React.FC<{
    playlists: readonly LocalPlaylist[];
    value: string;
    disabled: boolean;
    onChange: (id: string) => void;
}> = ({ playlists, value, disabled, onChange }) => {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const boxRef = useRef<HTMLDivElement | null>(null);
    const selected = playlists.find(item => item.id === value) ?? null;

    useEffect(() => {
        if (!open) return;
        const close = (event: MouseEvent) => {
            if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        document.addEventListener('mousedown', close);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('mousedown', close);
            document.removeEventListener('keydown', escape);
        };
    }, [open]);

    return (
        <div ref={boxRef} className="relative min-w-0 flex-1">
            <button
                type="button"
                disabled={disabled || playlists.length === 0}
                data-lyrics-batch-picker=""
                aria-haspopup="listbox"
                aria-expanded={open}
                onClick={() => setOpen(current => !current)}
                className="flex w-full items-center gap-2 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-2.5 py-1.5 text-left text-[12px] text-[color:var(--st-t1)] transition-colors hover:bg-[var(--st-fill2)] disabled:opacity-50"
            >
                <ListMusic size={13} strokeWidth={1.9} className="shrink-0 text-[color:var(--st-t3)]" />
                <span className="min-w-0 flex-1 truncate">
                    {selected
                        ? `${selected.name} · ${selected.songIds.length}`
                        : t('lyricsWorkspace.batchPick')}
                </span>
                <ChevronDown size={13} strokeWidth={2} className="shrink-0 text-[color:var(--st-t3)]" />
            </button>
            {open && playlists.length > 0 ? (
                <div
                    role="listbox"
                    data-lyrics-batch-menu=""
                    className="absolute left-0 right-0 top-full z-40 mt-1 max-h-64 overflow-y-auto rounded-lg border border-[color:var(--st-line2)] bg-[var(--st-menu)] p-1 shadow-xl"
                >
                    {playlists.map(item => {
                        const active = item.id === value;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                role="option"
                                aria-selected={active}
                                data-lyrics-batch-option={item.id}
                                data-active={active ? '' : undefined}
                                onClick={() => {
                                    onChange(item.id);
                                    setOpen(false);
                                }}
                                className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[12px] ${
                                    active
                                        ? 'bg-[var(--st-fill2)] text-[color:var(--st-t1)]'
                                        : 'text-[color:var(--st-t2)] hover:bg-[var(--st-fill)]'
                                }`}
                            >
                                <span className="min-w-0 truncate">{item.name}</span>
                                <span className="shrink-0 text-[10.5px] tabular-nums text-[color:var(--st-t3)]">
                                    {item.songIds.length}
                                </span>
                            </button>
                        );
                    })}
                </div>
            ) : null}
        </div>
    );
};

const BatchSection: React.FC = () => {
    const { t } = useTranslation();
    const state: BatchLyricsState = React.useSyncExternalStore(
        subscribeBatchLyrics,
        getBatchLyricsState,
        getBatchLyricsState,
    );

    const [playlists, setPlaylists] = useState<LocalPlaylist[]>([]);
    const [playlistId, setPlaylistId] = useState('');
    const [translate, setTranslate] = useState(false);
    // 批量默认 standard：fine 是每首听写 ×5，整轮等待时间会从约一小时变五小时，
    // 所以它必须是这一轮开始前用户明确的选择，不继承单曲。
    const [transcriptWindow, setTranscriptWindow] = useState<TranscriptWindow>(() => readBatchTranscriptWindow());
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        void getLocalPlaylists().then(list => {
            if (!mountedRef.current) return;
            // 智能歌单不落库（没有 kind/rules 字段），这里拿到的都是能逐首处理的实歌单；
            // 空歌单只会在进去之后显示 0 首，直接滤掉。
            const usable = list.filter(item => item.songIds.length > 0);
            setPlaylists(usable);
            setPlaylistId(current => current || usable[0]?.id || '');
        });
        return () => {
            mountedRef.current = false;
        };
    }, []);

    // 日志只在离开这块面板时清：切到别的分区或关掉工作台都会卸载本组件。
    // 跑着的任务不硬清（见 resetBatchLyricsState），等它收尾再清。
    useEffect(() => () => { resetBatchLyricsState(); }, []);
    // 又切回来了：刚才挂的「收尾后清」作废——用户正在看这一轮，别在跑完那一刻把清单抹掉。
    useEffect(() => { keepBatchLyricsState(); }, []);

    const selected = useMemo(
        () => playlists.find(item => item.id === playlistId) ?? null,
        [playlists, playlistId],
    );
    const runTotal = state.total || selected?.songIds.length || 0;
    const done = state.progress
        ? state.progress.written + state.progress.skipped + state.progress.failed
        : state.summary
            ? state.summary.written + state.summary.skipped + state.summary.failed
            : 0;
    // 单曲进度：跑的时候听当前这首的；停下以后，整轮跑完就是 1，中途停就停在实际位置。
    const songProgress = state.progress ? state.progress.songProgress : state.summary ? 1 : 0;
    const totalProgress = runTotal > 0 ? done / runTotal : 0;
    const skippedEntries = useMemo(() => state.entries.filter(entry => entry.outcome === 'skipped'), [state.entries]);
    const failedEntries = useMemo(() => state.entries.filter(entry => entry.outcome === 'failed'), [state.entries]);
    const reasonText = (reason: BatchLyricsEntry['reason']): string =>
        t(`lyricsWorkspace.batchReason-${reason ?? 'unknown'}`);

    return (
        <div className="flex min-h-0 flex-col gap-2" data-lyrics-workspace-batch="">
            <Bar testId="batch-bar">
                <div className="flex items-center gap-2">
                    <span className="w-14 shrink-0 text-[11px] text-[color:var(--st-t3)]">
                        {t('lyricsWorkspace.batchPlaylist')}
                    </span>
                    <PlaylistPicker
                        playlists={playlists}
                        value={playlistId}
                        disabled={state.running}
                        onChange={setPlaylistId}
                    />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Btn
                        testId="batch-start"
                        tone="primary"
                        disabled={state.running || !playlistId || runTotal === 0}
                        onClick={() => {
                            if (!playlistId || state.running) return;
                            void runBatchLyrics({
                                playlistId,
                                translateNonChinese: translate,
                                transcript: transcriptWindow,
                            });
                        }}
                    >
                        <Play size={13} strokeWidth={2} />
                        {t('lyricsWorkspace.batchStart')}
                    </Btn>
                    <Btn testId="batch-stop" disabled={!state.running} onClick={() => cancelBatchLyricsRun()}>
                        <Square size={12} strokeWidth={2} />
                        {t('lyricsWorkspace.batchStop')}
                    </Btn>
                    <TranscriptWindowToggle
                        value={transcriptWindow}
                        label={t('lyricsWorkspace.batchTranscriptWindow')}
                        attribute="data-lyrics-batch-transcript-window"
                        disabled={state.running}
                        onChange={value => {
                            setTranscriptWindow(value);
                            saveBatchTranscriptWindow(value);
                        }}
                    />
                    <label className="ml-auto flex items-center gap-2 text-[12px] text-[color:var(--st-t2)]">
                        <input
                            type="checkbox"
                            checked={translate}
                            disabled={state.running}
                            data-lyrics-batch-translate=""
                            onChange={event => setTranslate(event.target.checked)}
                        />
                        {t('lyricsWorkspace.batchTranslateNonChinese')}
                    </label>
                </div>
            </Bar>

            <Group>
                <div className="flex flex-col gap-2">
                    {/* 跑完就整行退场：「当前进度」停在最后一首上会让人以为还在跑。 */}
                    {state.running && state.progress ? (
                        <div className="flex items-baseline gap-2 text-[12.5px] text-[color:var(--st-t1)]" data-lyrics-batch-current="">
                            <span className="min-w-0 truncate">
                                {t('lyricsWorkspace.batchCurrent', {
                                    name: state.progress.songName,
                                    phase: t(`lyricsWorkspace.batchPhase-${state.progress.phase}`),
                                })}
                            </span>
                            {/* 右边这格是这一首的进度；整轮的进度在下面一行，两个数字不重复。 */}
                            <span className="ml-auto shrink-0 tabular-nums text-[11.5px] text-[color:var(--st-t3)]">
                                {Math.round(songProgress * 100)}%
                            </span>
                        </div>
                    ) : state.summary ? null : (
                        <div className="flex items-baseline gap-2 text-[12.5px] text-[color:var(--st-t1)]" data-lyrics-batch-current="">
                            <span className="text-[color:var(--st-t3)]">{t('lyricsWorkspace.batchIdle')}</span>
                        </div>
                    )}
                    {/* 单曲一条、整轮一条：一条要看「这首还有多久」，一条要看「这轮还剩多少」。 */}
                    {state.running ? (
                        <ThinBar value={songProgress} testId="batch-song-bar" label={t('lyricsWorkspace.batchSongProgress')} />
                    ) : null}
                    {/* 总进度常显：它是这一屏唯一不会因为换歌而跳动的数字。 */}
                    <div className="text-[11.5px] tabular-nums text-[color:var(--st-t3)]" data-lyrics-batch-total="">
                        {t('lyricsWorkspace.batchTotalProgress', { done, total: runTotal })}
                    </div>
                    <ThinBar value={totalProgress} testId="batch-total-bar" label={t('lyricsWorkspace.batchTotalBar')} />
                    {state.failure ? (
                        <Hint>{t(`lyricsWorkspace.batchFailure-${state.failure}`)}</Hint>
                    ) : null}
                    {state.summary ? (
                        <Hint>
                            {t('lyricsWorkspace.batchDone', {
                                written: state.summary.written,
                                skipped: state.summary.skipped,
                                failed: state.summary.failed,
                            })}
                        </Hint>
                    ) : null}
                    {/* 光有「跳过 1 首、失败 5 首」没有用：要能说清是哪几首、为什么。 */}
                    {failedEntries.length > 0 ? (
                        <div className="flex flex-col gap-0.5" data-lyrics-batch-fail-list="">
                            <span className="text-[11.5px] text-[color:var(--st-t3)]">
                                {t('lyricsWorkspace.batchFailList', { n: failedEntries.length })}
                            </span>
                            {failedEntries.map(entry => (
                                <span
                                    key={entry.songId}
                                    data-lyrics-batch-fail={entry.songId}
                                    className="truncate text-[11.5px] text-[color:var(--st-t2)]"
                                >
                                    {`《${entry.title}》· ${reasonText(entry.reason)}`}
                                </span>
                            ))}
                        </div>
                    ) : null}
                    {skippedEntries.length > 0 ? (
                        <div className="flex flex-col gap-0.5" data-lyrics-batch-skip-list="">
                            <span className="text-[11.5px] text-[color:var(--st-t3)]">
                                {t('lyricsWorkspace.batchSkipList', { n: skippedEntries.length })}
                            </span>
                            {skippedEntries.map(entry => (
                                <span
                                    key={entry.songId}
                                    data-lyrics-batch-skip={entry.songId}
                                    className="truncate text-[11.5px] text-[color:var(--st-t3)]"
                                >
                                    {`《${entry.title}》· ${reasonText(entry.reason)}`}
                                </span>
                            ))}
                        </div>
                    ) : null}
                    {playlists.length === 0 ? <Hint>{t('lyricsWorkspace.batchNoPlaylist')}</Hint> : null}
                </div>
            </Group>

            <Hint>{t('lyricsWorkspace.batchHint')}</Hint>
            <Hint>{t('lyricsWorkspace.batchRules')}</Hint>
        </div>
    );
};

export default BatchSection;
