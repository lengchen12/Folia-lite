import React from 'react';
import { useTranslation } from 'react-i18next';
import { Disc3, Layers, ListMusic } from 'lucide-react';
import type { SongResult } from '../../types';
import { usePlaybackStore } from '../../stores/usePlaybackStore';
import { useLyricsWorkspaceStore, type LyricsWorkspaceSection } from '../../stores/useLyricsWorkspaceStore';

// src/components/lyrics-workspace/PipelineHeader.tsx
// 工作台的第一行：这首歌是谁，以及现在走到第几步。
//
// 目标歌只有两个来源，按这个顺序取：正在播放的那首，队列第一首。两边都没有就画空态——
// 工作台不选单曲（选歌是 B 墙的事）。步骤条是导航：点哪一步就切到那一步的分区。
// 步骤条同一行右端是「批量处理」：它不针对当前这首歌，而是整张歌单，所以是导航里的
// 第六条路（不是第五步），点它切到 batch 分区，而不是再弹一层浮层。
export type PipelineStepId = 'existing' | 'text' | 'timing' | 'words';

type StepDef = { id: PipelineStepId; section: LyricsWorkspaceSection; labelKey: string };

const STEPS: readonly StepDef[] = [
    { id: 'existing', section: 'source', labelKey: 'lyricsWorkspace.pipelineStepExisting' },
    { id: 'text', section: 'content', labelKey: 'lyricsWorkspace.pipelineStepText' },
    { id: 'timing', section: 'timing', labelKey: 'lyricsWorkspace.pipelineStepTiming' },
    { id: 'words', section: 'test', labelKey: 'lyricsWorkspace.pipelineStepTest' },
];

/** 当前分区落在流水线的哪一步。样式区不属于流水线，返回 null。 */
const stepOfSection = (section: LyricsWorkspaceSection): PipelineStepId | null => {
    if (section === 'source') return 'existing';
    if (section === 'content') return 'text';
    if (section === 'timing') return 'timing';
    if (section === 'test') return 'words';
    return null;
};

const formatDuration = (ms: number | undefined): string => {
    if (!ms || ms <= 0) return '';
    const total = Math.round(ms / 1000);
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
};

const songArtists = (song: SongResult): string => song.artists.map(artist => artist.name).join(' / ');

const PipelineHeader: React.FC = () => {
    const { t } = useTranslation();
    const currentSong = usePlaybackStore(state => state.currentSong);
    const playQueue = usePlaybackStore(state => state.playQueue);
    const section = useLyricsWorkspaceStore(state => state.section);
    const setSection = useLyricsWorkspaceStore(state => state.setSection);

    const target = currentSong ?? playQueue.at(0) ?? null;
    const from: 'playing' | 'queue' | null = currentSong ? 'playing' : playQueue.at(0) ? 'queue' : null;
    const activeStep = stepOfSection(section);
    const batchActive = section === 'batch';

    return (
        <div className="flex flex-col gap-2 pb-3" data-lyrics-workspace-pipeline="">
            <div className="flex items-center gap-2.5 rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] px-3 py-2">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--st-fill2)] text-[color:var(--st-t2)]">
                    {from === 'playing'
                        ? <Disc3 size={16} strokeWidth={1.9} />
                        : <ListMusic size={16} strokeWidth={1.9} />}
                </div>
                <div className="flex min-w-0 flex-1 flex-col">
                    <div className="truncate text-[13px] font-medium text-[color:var(--st-t1)]">
                        {target ? target.name : t('lyricsWorkspace.pipelineTargetNone')}
                    </div>
                    <div className="truncate text-[11.5px] text-[color:var(--st-t3)]">
                        {target
                            ? `${songArtists(target)}${formatDuration(target.durationMs) ? ` · ${formatDuration(target.durationMs)}` : ''}`
                            : t('lyricsWorkspace.pipelineTargetNoneHint')}
                    </div>
                </div>
                {from ? (
                    <span className="shrink-0 rounded-md bg-[var(--st-fill2)] px-1.5 py-0.5 text-[10.5px] text-[color:var(--st-t3)]">
                        {t(from === 'playing' ? 'lyricsWorkspace.pipelineTargetPlaying' : 'lyricsWorkspace.pipelineTargetQueue')}
                    </span>
                ) : null}
            </div>

            <div className="flex items-center gap-2">
                <ol className="flex flex-wrap items-center gap-1" aria-label={t('lyricsWorkspace.pipelineLabel')}>
                    {STEPS.map((step, index) => {
                        const active = step.id === activeStep;
                        return (
                            <li key={step.id} className="flex items-center gap-1">
                                {index > 0 ? <span className="px-0.5 text-[11px] text-[color:var(--st-t3)]">›</span> : null}
                                <button
                                    type="button"
                                    data-lyrics-workspace-step={step.id}
                                    data-active={active ? '' : undefined}
                                    onClick={() => setSection(step.section)}
                                    className={`rounded-lg px-2 py-1 text-[11.5px] leading-4 transition-colors ${
                                        active
                                            ? 'bg-[var(--st-fill2)] text-[color:var(--st-t1)]'
                                            : 'text-[color:var(--st-t3)] hover:bg-[var(--st-fill)]'
                                    }`}
                                >
                                    <span className="mr-1 text-[10px] opacity-60">{index + 1}</span>
                                    {t(step.labelKey)}
                                </button>
                            </li>
                        );
                    })}
                </ol>
                <span className="h-4 w-px shrink-0 bg-[var(--st-line)]" aria-hidden />
                <button
                    type="button"
                    data-lyrics-batch-tab=""
                    data-active={batchActive ? '' : undefined}
                    aria-current={batchActive ? 'page' : undefined}
                    onClick={() => setSection('batch')}
                    title={t('lyricsWorkspace.batchHint')}
                    className={`flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] leading-4 transition-colors ${
                        batchActive
                            ? 'bg-[var(--st-fill2)] text-[color:var(--st-t1)]'
                            : 'text-[color:var(--st-t3)] hover:bg-[var(--st-fill)]'
                    }`}
                >
                    <Layers size={12} strokeWidth={1.9} />
                    {t('lyricsWorkspace.batchOpen')}
                </button>
            </div>
        </div>
    );
};

export default PipelineHeader;
