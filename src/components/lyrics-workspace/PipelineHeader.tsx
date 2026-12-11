import React from 'react';
import { useTranslation } from 'react-i18next';
import { Disc3, ListMusic } from 'lucide-react';
import type { SongResult } from '../../types';
import { usePlaybackStore } from '../../stores/usePlaybackStore';
import {
    useLyricsWorkspaceStore,
    type LyricsWorkspaceMode,
    type LyricsWorkspaceSection,
} from '../../stores/useLyricsWorkspaceStore';

// src/components/lyrics-workspace/PipelineHeader.tsx
// 工作台的第一行：这首歌是谁，以及现在走到第几步。
//
// 目标歌只有两个来源，按这个顺序取：正在播放的那首，队列第一首。两边都没有就画空态——
// 工作台不选单曲（选歌是 B 墙的事）。步骤条是导航：点哪一步就切到那一步的分区。
// 步骤条按模式换：逐字稿是「获取文本 → 时间轴 → 校对 → 测试和保存」四步（校对就是把正文/注音
// 过一遍，译文只读）；翻译是「选歌 → 获取歌词文本 → 译文 → 校对与保存」四步，最后一步就是
// 同一份草稿的校对与写库。批量处理不是流水线上的一步：逐字稿这边它挂在步骤条右边单独一个入口
// （翻译侧的批量翻译已移除，2026-12-11）。
export type PipelineStepId = 'select' | 'existing' | 'text' | 'timing' | 'words' | 'translate' | 'save';

type StepDef = { id: PipelineStepId; section: LyricsWorkspaceSection; labelKey: string };

const TIMING_STEPS: readonly StepDef[] = [
    { id: 'existing', section: 'source', labelKey: 'lyricsWorkspace.pipelineStepExisting' },
    { id: 'timing', section: 'timing', labelKey: 'lyricsWorkspace.pipelineStepTiming' },
    { id: 'text', section: 'content', labelKey: 'lyricsWorkspace.pipelineStepText' },
    { id: 'words', section: 'test', labelKey: 'lyricsWorkspace.pipelineStepTest' },
];

const TRANSLATION_STEPS: readonly StepDef[] = [
    { id: 'select', section: 'select', labelKey: 'lyricsTranslation.pipelineStepSelect' },
    { id: 'existing', section: 'source', labelKey: 'lyricsTranslation.pipelineStepSource' },
    { id: 'translate', section: 'content', labelKey: 'lyricsTranslation.pipelineStepTranslate' },
    { id: 'save', section: 'test', labelKey: 'lyricsTranslation.pipelineStepSave' },
];

const stepsOfMode = (mode: LyricsWorkspaceMode): readonly StepDef[] =>
    mode === 'translation' ? TRANSLATION_STEPS : TIMING_STEPS;

/**
 * 当前分区之后的下一步。每一页底部都用它画「下一步」按钮：流水线是给人按顺序走的，
 * 光靠上面那排小字步骤条，用户会以为这一页就是终点（第 2 步之后不知道要再点一次）。
 * 样式区、批量处理不是流水线上的环节，返回 null。
 */
export const nextStepOf = (
    mode: LyricsWorkspaceMode,
    section: LyricsWorkspaceSection,
): StepDef | null => {
    const steps = stepsOfMode(mode);
    const current = steps.findIndex(step => step.section === section);
    return current >= 0 && current < steps.length - 1 ? steps[current + 1] : null;
};

/** 当前分区落在流水线的哪一步。样式区不属于流水线，返回 null。 */
const stepOfSection = (mode: LyricsWorkspaceMode, section: LyricsWorkspaceSection): PipelineStepId | null => {
    if (mode === 'translation') {
        if (section === 'select') return 'select';
        if (section === 'source') return 'existing';
        if (section === 'content') return 'translate';
        if (section === 'test') return 'save';
        return null;
    }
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
    const mode = useLyricsWorkspaceStore(state => state.mode);
    const section = useLyricsWorkspaceStore(state => state.section);
    const setSection = useLyricsWorkspaceStore(state => state.setSection);

    const target = mode === 'translation' ? null : currentSong ?? playQueue.at(0) ?? null;
    const from: 'playing' | 'queue' | null = mode === 'translation'
        ? null
        : currentSong ? 'playing' : playQueue.at(0) ? 'queue' : null;
    const steps = stepsOfMode(mode);
    const activeStep = stepOfSection(mode, section);

    return (
        <div className="flex flex-col gap-2 pb-3" data-lyrics-workspace-pipeline="" data-mode={mode}>
            {mode !== 'translation' ? (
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
            ) : null}

            <div className="flex items-center gap-2">
                <ol className="flex flex-wrap items-center gap-1" aria-label={t('lyricsWorkspace.pipelineLabel')}>
                    {steps.map((step, index) => {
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
                {/* 批量处理是平行轨，不占流水线的序号：它跑的是整张歌单，不针对当前这首歌
                    （2026-12-11 第 8 条：逐字稿这边的批量必须保留）。 */}
                {mode === 'timing' ? (
                    <>
                        <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-[color:var(--st-line)]" />
                        <button
                            type="button"
                            data-lyrics-workspace-step="batch"
                            data-active={section === 'batch' ? '' : undefined}
                            onClick={() => setSection('batch')}
                            className={`rounded-lg px-2 py-1 text-[11.5px] leading-4 transition-colors ${
                                section === 'batch'
                                    ? 'bg-[var(--st-fill2)] text-[color:var(--st-t1)]'
                                    : 'text-[color:var(--st-t3)] hover:bg-[var(--st-fill)]'
                            }`}
                        >
                            {t('lyricsWorkspace.pipelineStepBatch')}
                        </button>
                    </>
                ) : null}
            </div>
        </div>
    );
};

export default PipelineHeader;
