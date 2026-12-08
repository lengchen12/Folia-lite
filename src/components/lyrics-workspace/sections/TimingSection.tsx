import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMotionValueEvent } from 'framer-motion';
import { Clock3, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PlayerState, type SongResult } from '../../../types';
import { isLocalPlaybackSong } from '../../../utils/appPlaybackGuards';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { currentTime } from '../../../stores/motionSignals';
import { seekPlaybackNow } from '../../../player/playerSeekCommands';
import { togglePlayback } from '../../../player/playerCommands';
import {
    cancelWordTimingGeneration,
    generateWordTimingLyrics,
    type WordTimingFailure,
    type WordTimingProgress,
} from '../../../services/lyrics/wordTimingRun';
import { deleteLyricsDraft, saveLyricsDraft } from '../../../services/lyrics/lyricsDraft';
import { loadWorkspaceLyrics } from '../../../services/lyrics/lyricsDraftActions';
import type { LyricsDraft } from '../../../services/lyrics/lyricsDraftModel';
import {
    alignTextToAudio,
    type TextTimingFailure,
    type TextTimingProgress,
} from '../../../services/lyrics/textTimingRun';
import { readDraftLines, writeLineTimings, type EditableDraftLine } from '../../../utils/lyrics/lyricsDraftEdit';
import { assessLineTimings } from '../../../utils/lyrics/lyricTimingQuality';
import {
    clearLyricAnchor,
    readLyricAnchor,
    resolveAnchorLine,
    writeLyricAnchor,
    type LyricAnchor,
} from '../../../services/lyrics/lyricAnchor';
import LineTimeline, { type LineTimelineHandle } from '../LineTimeline';
import ManualTimingSection from './ManualTimingSection';
import { useLyricsWorkspaceStore } from '../../../stores/useLyricsWorkspaceStore';
import { activeLineIndexAt } from '../testTiming';
import { Bar, Btn, Hint, ThinBar, TranscriptWindowToggle } from '../ui';
import {
    readSingleTranscriptWindow,
    saveSingleTranscriptWindow,
    type TranscriptWindow,
} from '../../../services/lyrics/transcriptWindowPreference';
import { readTimingEvidence, type LineTimingEvidence } from '../../../services/lyrics/timingEvidence';

// src/components/lyrics-workspace/sections/TimingSection.tsx
// 「时间」：两件事——①把行级歌词对齐到字（M3-04 的分词对齐流程，复用分析进程）；
// ②在时间尺上拖行起点（D4）。两件事的结果都是草稿，不直接改曲库。
const songIdOf = (song: SongResult): string | null => (
    isLocalPlaybackSong(song) ? song.localRef.songId : null
);

const durationMsOf = (song: SongResult): number => {
    const ms = typeof song.durationMs === 'number' && Number.isFinite(song.durationMs) ? song.durationMs : 0;
    return Math.max(0, Math.round(ms));
};

// The page always shows the pending draft when there is one, so a freshly generated word timing is
// visible here instead of only after accepting it. `draft` is what the banner offers to accept.
type SourceDocument = {
    fia: string;
    lines: EditableDraftLine[];
    draft: LyricsDraft | null;
};

const PHASE_KEYS: Record<WordTimingProgress['phase'], string> = {
    separating: 'lyricsWorkspace.timingPhaseSeparating',
    aligning: 'lyricsWorkspace.timingPhaseAligning',
    writing: 'lyricsWorkspace.timingPhaseWriting',
};

const FAILURE_KEYS: Record<WordTimingFailure | 'unexpected', string> = {
    'not-local': 'lyricsWorkspace.timingFailure-not-local',
    'no-lyrics': 'lyricsWorkspace.timingFailure-no-lyrics',
    'no-lines': 'lyricsWorkspace.timingFailure-no-lines',
    'model-missing': 'lyricsWorkspace.timingFailure-model-missing',
    'vocals-unavailable': 'lyricsWorkspace.timingFailure-vocals-unavailable',
    'vocals-failed': 'lyricsWorkspace.timingFailure-vocals-failed',
    cancelled: 'lyricsWorkspace.timingFailure-cancelled',
    'align-declined': 'lyricsWorkspace.timingFailure-align-declined',
    'coverage-low': 'lyricsWorkspace.timingFailure-coverage-low',
    'unsupported-language': 'lyricsWorkspace.timingFailure-unsupported-language',
    'instrumental-lyrics': 'lyricsWorkspace.timingFailure-instrumental-lyrics',
    'write-failed': 'lyricsWorkspace.timingFailure-write-failed',
    unexpected: 'lyricsWorkspace.timingFailure-unexpected',
};

const TimingSection: React.FC = () => {
    const { t } = useTranslation();
    const song = usePlaybackStore(state => state.currentSong);
    const timingMode = useLyricsWorkspaceStore(state => state.timingMode);
    const setTimingMode = useLyricsWorkspaceStore(state => state.setTimingMode);
    const [running, setRunning] = useState<WordTimingProgress | null>(null);
    const [failure, setFailure] = useState<WordTimingFailure | 'unexpected' | null>(null);
    const [done, setDone] = useState<{
        lines: number;
        total: number;
        driftLines: number;
        worstDrift: number;
        lineStartDrift: { lines: number; worstSeconds: number };
        trimmed: { lines: number; worstSeconds: number };
        // 整行落在人声区间外、没参与对齐的行数（wordTimingRun 的 unsung.lines）。
        unsung: number;
        // 'line-window' = 这首歌的语言没有对齐模型，行内是按字数均分的（行时间仍然是真的）。
        fallback: 'line-window' | null;
        // 整首歌时间轴整体平移校正：非空表示「歌词表整体早/晚 X 秒，已按这个量对齐」。
        sheetOffset: { seconds: number; lines: number } | null;
    } | null>(null);
    // 人声证据（只在内存）：给时间轴上的「这一行行首/行尾值得听一遍」淡标记用。
    const [evidence, setEvidence] = useState<LineTimingEvidence | null>(null);
    const [source, setSource] = useState<SourceDocument | null>(null);
    const [timelineSaved, setTimelineSaved] = useState(false);
    // 整行拖动还没保存的那部分由时间轴自己拿，这里只留一个「有没有」和它的保存入口。
    const [timelineDirty, setTimelineDirty] = useState(false);
    const timelineRef = useRef<LineTimelineHandle | null>(null);
    const [aligning, setAligning] = useState<TextTimingProgress | null>(null);
    const [alignFailure, setAlignFailure] = useState<TextTimingFailure | 'unexpected' | null>(null);
    const [alignDone, setAlignDone] = useState<{ lines: number; coverage: number } | null>(null);
    const [anchor, setAnchor] = useState<LyricAnchor | null>(null);
    const [pickedLine, setPickedLine] = useState<number | null>(null);
    // 听写窗口偏好：默认 standard，fine 是用户对这一首的明确选择（P0：不是每首歌都更准，约慢 5 倍）。
    const [transcriptWindow, setTranscriptWindow] = useState<TranscriptWindow>(() => readSingleTranscriptWindow());
    // 生成逐字稿要从「人声真正开始的那一行」起算：没有这个起点，模型会把前奏当成第一句去对，
    // 于是整首歌的词都错位。所以没有标记就不跑，也不给默认起点——默认值看起来像「我们已经知道」，
    // 实际上是把「猜」伪装成「测」。
    const [needsAnchor, setNeedsAnchor] = useState(false);
    const alignAbortRef = useRef<AbortController | null>(null);
    const aliveRef = useRef(true);

    React.useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    const songId = song ? songIdOf(song) : null;
    const durationMs = song ? durationMsOf(song) : 0;
    const canRun = Boolean(song) && songId !== null && running === null;

    // 播放跟随与「循环这个词」：与第四步同一个口径（activeLineIndexAt + seekPlaybackNow），
    // 第三步以前没有播放位置，现在补上，校对时不用来回切页签。
    const playerState = usePlaybackStore(state => state.playerState);
    const playing = playerState === PlayerState.PLAYING;
    const [activeLine, setActiveLine] = useState(-1);
    const seek = useCallback((ms: number) => seekPlaybackNow(ms / 1000), []);
    useMotionValueEvent(currentTime, 'change', value => {
        const lines = source?.lines;
        if (!lines || lines.length === 0) {
            setActiveLine(previous => (previous === -1 ? previous : -1));
            return;
        }
        const next = activeLineIndexAt(lines, Math.max(0, value));
        setActiveLine(previous => (previous === next ? previous : next));
    });

    // The mark belongs to the song, not the draft: lyrics can be replaced, the intro cannot. Its line
    // number is only a hint - `resolveAnchorLine` finds the line again by its text after an edit.
    useEffect(() => {
        let alive = true;
        setAnchor(null);
        if (!songId) return undefined;
        void readLyricAnchor(songId).then(value => {
            if (alive && value) setAnchor(value);
        });
        return () => {
            alive = false;
        };
    }, [songId]);

    const loadTimeline = useCallback(async () => {
        if (!songId) {
            setSource(null);
            return;
        }
        const loaded = await loadWorkspaceLyrics(songId);
        setSource(loaded ? { fia: loaded.fia, lines: readDraftLines(loaded.fia), draft: loaded.draft } : null);
    }, [songId]);

    useEffect(() => {
        void loadTimeline();
        setEvidence(songId ? readTimingEvidence(songId) : null);
        setTimelineSaved(false);
    }, [loadTimeline, songId]);

    // 起点行：草稿里的行号，随草稿内容重算；文本被改掉后 resolve 不出来就等于没标。
    const anchorLine = useMemo(
        () => resolveAnchorLine(anchor, source ? source.lines : []),
        [anchor, source],
    );
    const anchorText = useMemo(() => {
        if (anchorLine === null || !source) return undefined;
        const line = source.lines.find(item => item.index === anchorLine);
        return line && line.text.trim() ? line.text.trim() : undefined;
    }, [anchorLine, source]);

    const run = async () => {
        if (!song || !songId || running) return;
        if (anchorLine === null || !anchorText) {
            setNeedsAnchor(true);
            return;
        }
        setNeedsAnchor(false);
        setFailure(null);
        setDone(null);
        setRunning({ phase: 'separating' });
        try {
            const result = await generateWordTimingLyrics(song, {
                transcript: transcriptWindow,
                onProgress: progress => {
                    if (aliveRef.current) setRunning(progress);
                },
                anchorText,
            });
            if (!result.ok) {
                if (aliveRef.current) setFailure(result.failure);
                return;
            }
            await saveLyricsDraft({
                songId,
                kind: 'wordTiming',
                fia: result.fia,
                lines: result.alignedLines,
                chars: 0,
                refined: true,
            });
            if (aliveRef.current) {
                setDone({
                    lines: result.alignedLines,
                    total: result.totalLines,
                    driftLines: result.lineDrift.lines,
                    worstDrift: result.lineDrift.worstSeconds,
                    lineStartDrift: result.lineStartDrift,
                    trimmed: result.trimmed,
                    unsung: result.unsung.lines,
                    fallback: result.fallback,
                    sheetOffset: result.sheetOffset
                        ? { seconds: result.sheetOffset.seconds, lines: result.sheetOffset.lines }
                        : null,
                });
                setEvidence(readTimingEvidence(songId));
                // 刚写好的草稿立刻显示在竖轴上，而不是只留一个数字。走一次读取是为了拿到
                // 草稿对象本身，页面顶部才能给出「采用」。
                setAlignDone(null);
                void loadTimeline();
            }
        } catch (error) {
            console.error('[LyricsWorkspace] word timing failed', error);
            if (aliveRef.current) setFailure('unexpected');
        } finally {
            if (aliveRef.current) setRunning(null);
        }
    };

    /**
     * Line-level alignment of whatever text the draft holds — the text may have come from the model,
     * from an import, or from the user's own typing, so the only trustworthy side is the audio.
     * Only offered while some line has no timing: an existing timeline is never replaced by a guess.
     */
    const runAlignText = async () => {
        if (!song || !songId || aligning || !source) return;
        // 与 `alignTextToAudio` 同一条口径：空行是分隔符，不参与对齐，所以起点也要换算成
        // 「第几个非空行」，结果再用第一个对齐行号映射回草稿行号。
        const nonBlank = source.lines.filter(line => line.text.trim().length > 0);
        if (nonBlank.length < 2) {
            setAlignFailure('no-lines');
            return;
        }
        const anchorPosition = anchorLine === null
            ? 0
            : Math.max(0, nonBlank.findIndex(line => line.index === anchorLine));
        setAlignFailure(null);
        setAlignDone(null);
        setAligning({ phase: 'vocals', value: 0 });
        const controller = new AbortController();
        alignAbortRef.current = controller;
        try {
            const result = await alignTextToAudio(song, nonBlank.map(line => line.text), {
                onProgress: progress => {
                    if (aliveRef.current) setAligning(progress);
                },
                signal: controller.signal,
                anchorLineIndex: anchorPosition,
            });
            if (!result.ok) {
                if (aliveRef.current) setAlignFailure(result.failure);
                return;
            }
            const timings = new Map<number, { startMs: number; endMs: number }>();
            result.lines.forEach((line, position) => {
                const target = nonBlank.at(result.firstLine + position);
                if (target) timings.set(target.index, { startMs: line.startMs, endMs: line.endMs });
            });
            const fia = writeLineTimings(source.fia, timings);
            if (!fia) {
                if (aliveRef.current) setAlignFailure('unexpected');
                return;
            }
            const lines = readDraftLines(fia);
            await saveLyricsDraft({
                songId,
                kind: 'wordTiming',
                fia,
                lines: lines.length,
                chars: 0,
                refined: false,
            });
            if (!aliveRef.current) return;
            setAlignDone({ lines: lines.length, coverage: result.coverage });
            void loadTimeline();
        } catch (error) {
            console.error('[LyricsWorkspace] line alignment failed', error);
            if (aliveRef.current) setAlignFailure('unexpected');
        } finally {
            alignAbortRef.current = null;
            if (aliveRef.current) setAligning(null);
        }
    };

    const quality = useMemo(
        () => (source && source.lines.length > 0 ? assessLineTimings(source.lines, durationMs) : null),
        [source, durationMs],
    );

    const markAnchor = async () => {
        if (!songId || !source || pickedLine === null) return;
        const line = source.lines.find(item => item.index === pickedLine);
        if (!line || !line.text.trim()) return;
        const next = { lineIndex: line.index, text: line.text.trim() };
        await writeLyricAnchor(songId, next);
        if (aliveRef.current) {
            setAnchor(next);
            setNeedsAnchor(false);
        }
    };

    const clearAnchor = async () => {
        if (!songId) return;
        await clearLyricAnchor(songId);
        if (aliveRef.current) setAnchor(null);
    };

    const untimedLines = source ? source.lines.filter(line => line.startMs <= 0).length : 0;

    const saveTimeline = async (nextFia: string) => {
        if (!songId) return;
        const lines = readDraftLines(nextFia);
        await saveLyricsDraft({
            songId,
            kind: 'wordTiming',
            fia: nextFia,
            lines: lines.length,
            chars: 0,
            refined: false,
        });
        // Re-read instead of patching local state: the banner has to know a draft now exists.
        await loadTimeline();
        setTimelineSaved(true);
    };

    const discardDraft = async () => {
        if (!songId) return;
        timelineRef.current?.discard();
        await deleteLyricsDraft(songId);
        if (!aliveRef.current) return;
        setTimelineSaved(false);
        await loadTimeline();
    };

    const cancelWork = () => {
        if (running) cancelWordTimingGeneration();
        if (aligning) alignAbortRef.current?.abort();
    };

    const draftExists = Boolean(source?.draft);
    const canAlign = canRun && aligning === null && untimedLines > 0;

    const statusText = (): string => {
        if (needsAnchor) return t('lyricsWorkspace.timingNeedAnchor');
        if (running) {
            if (running.phase === 'separating') {
                return t(PHASE_KEYS.separating, { done: running.done ?? 0, count: running.count ?? 0 });
            }
            return t(PHASE_KEYS[running.phase]);
        }
        if (failure) return t(FAILURE_KEYS[failure]);
        if (done) {
            // 没有对齐模型的语言：行时间是真的、行内是按字数均分的。不说清楚会被当成测量值。
            if (done.fallback === 'line-window') {
                return t('lyricsWorkspace.timingFallbackLineWindow', { n: done.lines });
            }
            // 整首偏移是这一轮最重要的结论：歌词表整体早/晚，校正后才谈得上逐字准不准。
            if (done.sheetOffset) {
                const seconds = Math.abs(done.sheetOffset.seconds);
                return t('lyricsWorkspace.timingSheetOffset', {
                    seconds: `${done.sheetOffset.seconds > 0 ? '+' : '−'}${seconds.toFixed(2)}`,
                    n: done.sheetOffset.lines,
                });
            }
            // 逐字时间与原有行级时间差得远：不擅自替换（那是破坏性的），只把事实说出来。
            if (done.driftLines > 0) {
                return t('lyricsWorkspace.timingLineDrift', {
                    count: done.driftLines,
                    worst: done.worstDrift.toFixed(1),
                });
            }
            // 人声证据：行首离人声起音太远（可能是整行偏了），或行尾被收掉很多（原窗口虚长）。
            if (done.lineStartDrift.lines > 0) {
                return t('lyricsWorkspace.timingLineStartDrift', {
                    count: done.lineStartDrift.lines,
                    worst: done.lineStartDrift.worstSeconds.toFixed(2),
                });
            }
            // 有人声证据证明「这一行整行没唱」：词时间分不到这一段，用户得知道这几行是跳过的，
            // 否则会把「没对齐」当成「对齐错了」去反复重跑。
            if (done.unsung > 0) {
                return t('lyricsWorkspace.timingUnsung', { n: done.unsung });
            }
            if (done.trimmed.lines > 0) {
                return t('lyricsWorkspace.timingTrimmed', {
                    count: done.trimmed.lines,
                    worst: done.trimmed.worstSeconds.toFixed(1),
                });
            }
            return t('lyricsWorkspace.timingDraftSaved', { lines: done.lines, total: done.total });
        }
        if (aligning) return t('lyricsWorkspace.timingAlignRunning', { done: Math.round(aligning.value * 100) });
        if (alignFailure) return t(FAILURE_KEYS[alignFailure]);
        if (alignDone) {
            return t('lyricsWorkspace.timingAlignDone', {
                lines: alignDone.lines,
                coverage: Math.round(alignDone.coverage * 100),
            });
        }
        if (quality && quality.issues.length > 0) {
            return t('lyricsWorkspace.timingQualityReview', {
                count: quality.issues.length,
                line: quality.issues[0].line + 1,
            });
        }
        return draftExists ? t('lyricsWorkspace.draftPreview') : t('lyricsWorkspace.timingHint');
    };

    return (
        <div className="flex h-full min-h-0 flex-col gap-2" data-lyrics-workspace-timing="">
            {/* 第 3 步里两条路：机器给的（3a）和人耳朵给的（3b）。同一份草稿，谁都不是谁的前置。 */}
            <div className="flex flex-wrap items-center gap-1.5" data-timing-modes="">
                <Btn
                    tone={timingMode === 'auto' ? 'primary' : 'plain'}
                    testId="timing-mode-auto"
                    onClick={() => setTimingMode('auto')}
                >
                    {t('lyricsWorkspace.timingModeAuto')}
                </Btn>
                <Btn
                    tone={timingMode === 'manual' ? 'primary' : 'plain'}
                    testId="timing-mode-manual"
                    onClick={() => setTimingMode('manual')}
                >
                    {t('lyricsWorkspace.timingModeManual')}
                </Btn>
                <Hint>
                    {timingMode === 'manual'
                        ? t('lyricsWorkspace.timingModeManualHint')
                        : t('lyricsWorkspace.timingModeAutoHint')}
                </Hint>
            </div>
            {timingMode === 'manual' ? (
                songId ? <ManualTimingSection songId={songId} /> : <Hint>{t('lyricsWorkspace.manualNoSong')}</Hint>
            ) : (
                <>
                    <Bar testId="timing-bar">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <Btn
                                tone="primary"
                                testId="timeline-save"
                                disabled={!timelineDirty}
                                onClick={() => timelineRef.current?.save()}
                            >
                                {t('lyricsWorkspace.timelineSave')}
                            </Btn>
                            <Btn testId="timeline-discard" disabled={!draftExists} onClick={() => void discardDraft()}>
                                {t('lyricsWorkspace.timelineDiscard')}
                            </Btn>
                            <Btn tone="primary" testId="word-timing" disabled={!canRun} onClick={() => void run()}>
                                <Clock3 size={14} strokeWidth={1.9} />
                                {t('lyricsWorkspace.timingGenerate')}
                            </Btn>
                            <TranscriptWindowToggle
                                value={transcriptWindow}
                                label={t('lyricsWorkspace.timingTranscriptWindow')}
                                attribute="data-lyrics-transcript-window"
                                disabled={running !== null}
                                onChange={value => {
                                    setTranscriptWindow(value);
                                    saveSingleTranscriptWindow(value);
                                }}
                            />
                            {/* 「校对时间轴」只在逐字失败后作为兜底出现：生成逐字成功后每行的时间戳本来就齐了，
                        平时露在外面只会让人以为它是另一种生成方式。 */}
                            {failure === 'coverage-low' || failure === 'align-declined' ? (
                                <Btn testId="align-text" disabled={!canAlign} onClick={() => void runAlignText()}>
                                    <Clock3 size={14} strokeWidth={1.9} />
                                    {t('lyricsWorkspace.timingAlignButton')}
                                </Btn>
                            ) : null}
                            {running || aligning ? (
                                <Btn testId="cancel" onClick={cancelWork}>
                                    <X size={14} strokeWidth={1.9} />
                                    {t('lyricsWorkspace.cancel')}
                                </Btn>
                            ) : null}
                        </div>
                        {/* 单曲进度：分离人声是按块走的，对时间轴是一次跳完，所以两段的权重不一样。 */}
                        {running || aligning ? (
                            <div className="mt-1.5">
                                <ThinBar
                                    testId="timing-progress"
                                    label={t('lyricsWorkspace.timingProgress')}
                                    value={
                                        running
                                            ? running.phase === 'separating'
                                                ? 0.02 +
                                          0.7 *
                                              (running.count && running.count > 0
                                                  ? Math.min(1, (running.done ?? 0) / running.count)
                                                  : 0)
                                                : running.phase === 'aligning'
                                                    ? 0.75
                                                    : 0.97
                                            : aligning
                                                ? 0.74 + 0.25 * aligning.value
                                                : 0
                                    }
                                />
                            </div>
                        ) : null}
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                            <Hint>{statusText()}</Hint>
                            {pickedLine !== null ? (
                                <Btn testId="mark-anchor" disabled={!canRun} onClick={() => void markAnchor()}>
                                    {t('lyricsWorkspace.timingAnchorMark')}
                                </Btn>
                            ) : null}
                            {anchor && anchorLine !== null ? (
                                <>
                                    <Hint>
                                        {t('lyricsWorkspace.timingAnchorAt', {
                                            line: anchorLine + 1,
                                            text: anchor.text.length > 14 ? `${anchor.text.slice(0, 14)}…` : anchor.text,
                                        })}
                                    </Hint>
                                    <Btn testId="clear-anchor" onClick={() => void clearAnchor()}>
                                        {t('lyricsWorkspace.timingAnchorClear')}
                                    </Btn>
                                </>
                            ) : null}
                        </div>
                    </Bar>
                    {source && source.lines.length > 0 ? (
                        <LineTimeline
                            ref={timelineRef}
                            fill
                            fia={source.fia}
                            lines={source.lines}
                            durationMs={durationMs > 0 ? durationMs : Math.max(...source.lines.map(line => line.endMs))}
                            anchorIndex={anchorLine}
                            activeIndex={activeLine}
                            onSeek={seek}
                            playing={playing}
                            onPlay={() => togglePlayback()}
                            onSelect={setPickedLine}
                            onDirtyChange={setTimelineDirty}
                            onSave={nextFia => void saveTimeline(nextFia)}
                            timingEvidence={evidence}
                        />
                    ) : (
                        <Hint>{t('lyricsWorkspace.timelineNoLines')}</Hint>
                    )}
                    {timelineSaved ? <Hint>{t('lyricsWorkspace.timelineSaved')}</Hint> : null}
                </>
            )}
        </div>
    );
};

export default TimingSection;
