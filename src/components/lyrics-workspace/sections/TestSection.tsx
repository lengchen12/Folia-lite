import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMotionValueEvent } from 'framer-motion';
import { Download, Pause, Play, RotateCcw, Save } from 'lucide-react';
import { PlayerState } from '../../../types';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { useLyricSettingsStore } from '../../../stores/useLyricSettingsStore';
import { currentTime } from '../../../stores/motionSignals';
import { togglePlayback } from '../../../player/playerCommands';
import { seekPlaybackNow } from '../../../player/playerSeekCommands';
import { acceptLyricsDraft, loadWorkspaceLyrics } from '../../../services/lyrics/lyricsDraftActions';
import { deleteLyricsDraft, saveLyricsDraft } from '../../../services/lyrics/lyricsDraft';
import { exportCurrentSongLyrics } from '../../../services/lyricExport/currentSongExport';
import { LYRIC_EXPORT_FORMATS, type LyricExportFormat } from '../../../services/lyricExport/types';
import type { LyricsDraft } from '../../../services/lyrics/lyricsDraftModel';
import { isLocalPlaybackSong } from '../../../utils/appPlaybackGuards';
import { readDraftLines, type EditableDraftLine } from '../../../utils/lyrics/lyricsDraftEdit';
import { activeLineIndexAt, formatTestClock } from '../testTiming';
import LineTimeline from '../LineTimeline';
import { Bar, Btn, Hint } from '../ui';

// src/components/lyrics-workspace/sections/TestSection.tsx
// 流水线的最后一步：拿这首歌自己验一遍时间轴，验完把草稿写进曲库。
//
// 时间轴是「算」出来的，准不准只有跟着音乐看才知道。这一页把第 3 步的竖轴原样搬过来，再加上播放：
// 行块跟着亮，点珠子跳到那处；选中一行按 ↑↓ 挪整行，选中一个字按 ←→ 挪这个字，每次微调立刻落草稿。
//
// 写曲库只在这里做（第 2、3 步只暂存草稿）：`acceptLyricsDraft` 把 `.fia` 文本写进
// local_music.localLyricsContent，不动用户音频文件的任何标签。
//
// 播放位置来自 motionSignals.currentTime（每帧写、不进 store），这里只在「当前行的下标变了」
// 时 setState，时间读数另用 250 ms 的定时器，避免整页按帧重渲染。
// 步长：0.01 s 是「再小就听不出来」的那一档，默认落在 0.05 s，再往上是粗调。
const STEP_CHOICES = [10, 50, 100, 500, 1000];

/** 导出格式的按钮文案；四种格式共用一份映射，和设置里的批量导出说同一套话。 */
const FORMAT_LABEL_KEYS: Record<LyricExportFormat, string> = {
    fia: 'lyricExport.formatFia',
    lrc: 'lyricExport.formatLrc',
    vtt: 'lyricExport.format_vtt',
    ttml: 'lyricExport.format_ttml',
};

/** 1000 → `1s`，50 → `0.05s`：文案里不出现 `0.050`。 */
const stepLabel = (ms: number): string => `${Number((ms / 1000).toFixed(2))}s`;

const TestSection: React.FC = () => {
    const { t } = useTranslation();
    const currentSong = usePlaybackStore(state => state.currentSong);
    const playerState = usePlaybackStore(state => state.playerState);

    const [fia, setFia] = useState<string | null>(null);
    const [lines, setLines] = useState<EditableDraftLine[]>([]);
    const [draft, setDraft] = useState<LyricsDraft | null>(null);
    const [reading, setReading] = useState(true);
    const [active, setActive] = useState(-1);
    const [positionMs, setPositionMs] = useState(0);
    const [stepMs, setStepMs] = useState(50);
    const [stashed, setStashed] = useState(false);
    const [applying, setApplying] = useState(false);
    const [applied, setApplied] = useState(false);
    const [applyFailed, setApplyFailed] = useState(false);
    const [exporting, setExporting] = useState<LyricExportFormat | null>(null);
    const [exportNote, setExportNote] = useState<string | null>(null);

    const songId = currentSong && isLocalPlaybackSong(currentSong) ? currentSong.localRef.songId : null;
    const durationMs = currentSong && typeof currentSong.durationMs === 'number' && currentSong.durationMs > 0
        ? Math.round(currentSong.durationMs)
        : Math.max(0, ...lines.map(line => line.endMs));
    const playing = playerState === PlayerState.PLAYING;

    useEffect(() => {
        let alive = true;
        // 经函数读一次：TS 会按初值把 alive 收窄成恒真，函数返回值不参与收窄。
        const isAlive = () => alive;
        setReading(true);
        void (async () => {
            // 草稿优先：这一页承诺验的是「刚生成的那份」，所以读的不是曲库里的旧歌词。
            const stored = songId ? await loadWorkspaceLyrics(songId) : null;
            if (!isAlive()) return;
            setFia(stored?.fia ?? null);
            setLines(stored ? readDraftLines(stored.fia) : []);
            setDraft(stored?.draft ?? null);
            setReading(false);
        })();
        return () => {
            alive = false;
        };
    }, [songId]);

    // 只在「该亮哪一行」变化时更新 React state；位置读数另走一个低频定时器。
    useMotionValueEvent(currentTime, 'change', value => {
        if (lines.length === 0) return;
        const next = activeLineIndexAt(lines, value);
        setActive(previous => (previous === next ? previous : next));
    });

    useEffect(() => {
        const timer = window.setInterval(() => setPositionMs(Math.max(0, currentTime.get()) * 1000), 250);
        return () => window.clearInterval(timer);
    }, []);

    // 微调之后立刻存；下一轮渲染用新的 startMs 排珠子。存下来的草稿对象留着给「暂存草稿」提示用。
    const saveTimeline = useCallback((nextFia: string) => {
        if (!songId) return;
        const nextLines = readDraftLines(nextFia);
        setFia(nextFia);
        setLines(nextLines);
        setApplied(false);
        void saveLyricsDraft({
            songId,
            kind: 'wordTiming',
            fia: nextFia,
            lines: nextLines.length,
            chars: 0,
            refined: false,
        }).then(saved => {
            if (saved) setDraft(saved);
        });
    }, [songId]);

    /** 只把当前内容暂存成草稿；写进曲库由这里的「写入曲库」做。 */
    const stashDraft = async () => {
        if (!songId || !fia) return;
        const saved = await saveLyricsDraft({
            songId,
            kind: 'wordTiming',
            fia,
            lines: lines.length,
            chars: 0,
            refined: false,
        });
        if (!saved) return;
        setDraft(saved);
        setStashed(true);
    };

    /** 把草稿写进曲库（local_music.localLyricsContent）。音频文件一个字节都不动。 */
    const applyToLibrary = async () => {
        if (!songId || !fia || applying) return;
        setApplying(true);
        setApplyFailed(false);
        try {
            const saved = draft ?? await saveLyricsDraft({
                songId,
                kind: 'wordTiming',
                fia,
                lines: lines.length,
                chars: 0,
                refined: false,
            });
            if (!saved) {
                setApplyFailed(true);
                return;
            }
            const written = await acceptLyricsDraft(saved);
            if (!written) {
                setApplyFailed(true);
                return;
            }
            setDraft(null);
            setStashed(false);
            setApplied(true);
        } finally {
            setApplying(false);
        }
    };

    const discardDraft = async () => {
        if (!songId) return;
        await deleteLyricsDraft(songId);
        const stored = await loadWorkspaceLyrics(songId);
        setFia(stored?.fia ?? null);
        setLines(stored ? readDraftLines(stored.fia) : []);
        setDraft(stored?.draft ?? null);
        setStashed(false);
        setApplied(false);
        setApplyFailed(false);
    };

    const playFromStart = useCallback(() => {
        if (!currentSong) return;
        seekPlaybackNow(0);
        setActive(-1);
        if (!playing) togglePlayback();
    }, [currentSong, playing]);

    const seek = useCallback((ms: number) => {
        seekPlaybackNow(ms / 1000);
    }, []);

    /** 导出这首歌的歌词：口径与设置里的批量导出相同（读曲库里那份，不读屏幕上过滤过的）。 */
    const exportAs = async (format: LyricExportFormat) => {
        if (!currentSong) {
            setExportNote(t('lyricsWorkspace.outputNoSong'));
            return;
        }
        setExporting(format);
        setExportNote(null);
        try {
            const exported = await exportCurrentSongLyrics({
                song: currentSong,
                onScreenLyrics: usePlaybackStore.getState().lyrics ?? null,
                activeLocalLyricsSource: usePlaybackStore.getState().activeLocalLyricsSource,
                localLyricsPriority: useLyricSettingsStore.getState().localLyricsPriority,
            }, format);
            setExportNote(exported
                ? t('lyricsWorkspace.outputExported', { format: format.toUpperCase() })
                : t('lyricsWorkspace.outputNoLyrics'));
        } catch {
            setExportNote(t('lyricsWorkspace.outputNoLyrics'));
        } finally {
            setExporting(null);
        }
    };

    if (reading) {
        return <Hint>{t('lyricsWorkspace.testReading')}</Hint>;
    }

    if (!currentSong) {
        return <Hint>{t('lyricsWorkspace.testNoSong')}</Hint>;
    }

    const timed = lines.filter(line => line.startMs > 0);
    const lastEnd = timed.length > 0 ? Math.max(...timed.map(line => line.endMs)) : 0;
    const statusText = (): string => {
        if (applyFailed) return t('lyricsWorkspace.outputNoDraft');
        if (applied) return t('lyricsWorkspace.outputApplied');
        if (stashed) return t('lyricsWorkspace.translateAccepted');
        return draft ? t('lyricsWorkspace.draftPreview') : t('lyricsWorkspace.testHint');
    };

    return (
        <div className="flex h-full min-h-0 flex-col gap-2">
            <Bar testId="test-bar">
                <div className="flex flex-wrap items-center gap-1.5">
                    <Btn tone="primary" testId="test-restart" onClick={playFromStart} disabled={lines.length === 0}>
                        <RotateCcw size={13} />
                        {t('lyricsWorkspace.testPlayFromStart')}
                    </Btn>
                    <Btn testId="test-toggle" onClick={() => togglePlayback()} disabled={lines.length === 0}>
                        {playing ? <Pause size={13} /> : <Play size={13} />}
                        {playing ? t('lyricsWorkspace.testPause') : t('lyricsWorkspace.testResume')}
                    </Btn>
                    {/* 步长居中：左右两边分别是播放控件和「读数 + 写入曲库」，它是这一条的中轴。 */}
                    <div className="mx-auto flex items-center gap-1">
                        <span className="text-[11px] text-[color:var(--st-t3)]">{t('lyricsWorkspace.testStep')}</span>
                        {STEP_CHOICES.map(choice => (
                            <Btn
                                key={choice}
                                testId={`test-step-${choice}`}
                                tone={choice === stepMs ? 'primary' : 'plain'}
                                onClick={() => setStepMs(choice)}
                            >
                                {stepLabel(choice)}
                            </Btn>
                        ))}
                    </div>
                    <span className="font-mono text-[11.5px] text-[var(--st-t2)]" data-test-position="">
                        {formatTestClock(positionMs)} / {formatTestClock(lastEnd)}
                    </span>
                    <Btn
                        tone="primary"
                        testId="test-apply-library"
                        disabled={!fia || applying}
                        onClick={() => void applyToLibrary()}
                    >
                        <Save size={13} />
                        {t('lyricsWorkspace.outputApply')}
                    </Btn>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                    <Btn testId="test-stash-draft" disabled={!fia} onClick={() => void stashDraft()}>
                        {t('lyricsWorkspace.translateAccept')}
                    </Btn>
                    <Btn testId="test-discard-draft" disabled={!draft} onClick={() => void discardDraft()}>
                        {t('lyricsWorkspace.translateDiscard')}
                    </Btn>
                    <Hint>{statusText()}</Hint>
                </div>
                {/* 导出链路（2026-12-11 第 8 条加回）：写进曲库之后，这首歌的歌词可以另存成
                    别的格式给其它播放器用。口径与设置里的批量导出一致，见 `exportCurrentSongLyrics`。 */}
                <div className="mt-1 flex flex-wrap items-center gap-2" data-test-export-row="">
                    <span className="text-[11px] text-[color:var(--st-t3)]">{t('lyricsWorkspace.testExport')}</span>
                    {LYRIC_EXPORT_FORMATS.map(format => (
                        <Btn
                            key={format}
                            testId={`test-export-${format}`}
                            disabled={exporting !== null}
                            onClick={() => void exportAs(format)}
                        >
                            <Download size={12} strokeWidth={1.9} />
                            {t(FORMAT_LABEL_KEYS[format])}
                        </Btn>
                    ))}
                    {exportNote ? <Hint>{exportNote}</Hint> : null}
                </div>
            </Bar>

            {lines.length === 0 ? (
                <Hint>{t('lyricsWorkspace.testNoTiming')}</Hint>
            ) : fia ? (
                <LineTimeline
                    fill
                    fia={fia}
                    lines={lines}
                    durationMs={durationMs}
                    mode="test"
                    stepMs={stepMs}
                    activeIndex={active}
                    onSeek={seek}
                    playing={playing}
                    onPlay={() => togglePlayback()}
                    onSave={saveTimeline}
                />
            ) : null}
        </div>
    );
};

export default TestSection;
