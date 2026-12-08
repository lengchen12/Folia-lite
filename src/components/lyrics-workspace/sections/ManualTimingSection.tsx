import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gauge, Play, RotateCcw, Save, Square, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PlayerState } from '../../../types';
import { getLocalSong } from '../../../services/db';
import { loadLocalSongAudio } from '../../app/playback/source/songAudioSource';
import { leaveHifiRoute } from '../../../services/hifi/hifiRouteGuard';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { togglePlayback } from '../../../player/playerCommands';
import { getStoredString, setStoredString } from '../../../stores/storagePrimitives';
import { loadWorkspaceLyrics } from '../../../services/lyrics/lyricsDraftActions';
import { saveLyricsDraft } from '../../../services/lyrics/lyricsDraft';
import { readDraftLines, writeWordTimings } from '../../../utils/lyrics/lyricsDraftEdit';
import {
    advanceCursor,
    buildManualRows,
    clampOffset,
    clearAt,
    clearRowFrom,
    deriveDraftWords,
    emptyStamps,
    retreatCursor,
    stampAt,
    stampCount,
    stepRate,
    tokenCount,
    type ManualCursor,
    type ManualRow,
} from '../../../services/lyrics/manualTiming';
import { Bar, Btn, Hint } from '../ui';

// src/components/lyrics-workspace/sections/ManualTimingSection.tsx
//
// 3b「手打时间轴」：听见哪个字，就在那个字上按一下回车。
//
// 为什么是自己开一个 <audio>：主播放器一头连着 HiFi（mpv 独占）与 automix 的节拍重建，改它的
// 速率会把那一整套假设踩坏，而且 mpv 在独占下变速本来就是 AGENTS.md 里冻结的那片雷区。这里只用
// 一个一次性的 blob 地址试听，速率、起播、停播全在本节内，主播放器不受影响；进本节时如果正在走
// HiFi，先把那条路线让给 Web 引擎（leaveHifiRoute 会停掉 mpv、放开独占的设备），否则这边的
// <audio> 抢不到输出设备。
//
// 时间从哪来：只从这一个 <audio> 的 currentTime 来。所以「听到的」与「记下的」是同一条时钟，
// 不会出现两块时钟各走各的、越打越偏。

type Props = { songId: string };

const OFFSET_KEY = 'manual_timing_offset_ms';

const formatClock = (ms: number): string => {
    const total = Math.max(0, Math.round(ms));
    const minutes = Math.floor(total / 60000);
    const seconds = Math.floor((total % 60000) / 1000);
    const tenths = Math.floor((total % 1000) / 100);
    return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
};

const ManualTimingSection: React.FC<Props> = ({ songId }) => {
    const { t } = useTranslation();
    // 取词/取音频的 effect 只跟 songId 重跑。文案用 ref 取最新的 t，这样切换语言不会把正在打的时间清空。
    const tRef = useRef(t);
    tRef.current = t;
    const [rows, setRows] = useState<ManualRow[]>([]);
    const [fia, setFia] = useState<string | null>(null);
    const [stamps, setStamps] = useState<(number | null)[][]>([]);
    const [cursor, setCursor] = useState<ManualCursor>({ row: 0, token: 0 });
    const [rate, setRate] = useState(1);
    const [offset, setOffset] = useState(() => clampOffset(Number(getStoredString(OFFSET_KEY, '0')) || 0));
    const [playing, setPlaying] = useState(false);
    const [src, setSrc] = useState<string | null>(null);
    const [durationMs, setDurationMs] = useState(0);
    const [notice, setNotice] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    const audioRef = useRef<HTMLAudioElement | null>(null);
    const clockRef = useRef<HTMLSpanElement | null>(null);
    const progressRef = useRef<HTMLDivElement | null>(null);
    const historyRef = useRef<{ stamps: (number | null)[][]; cursor: ManualCursor }[]>([]);
    const cursorRowRef = useRef<HTMLDivElement | null>(null);
    const latest = useRef({ rows, stamps, fia, offset, songId, durationMs });
    latest.current = { rows, stamps, fia, offset, songId, durationMs };

    // 进本节：先把主播放器停一下（顺序要紧——先暂停再让 HiFi 退场；反过来就成了「没有源却还在播」，
    // 主播放器会被 togglePlay 重新起播，和这边的试听一起响），再让 HiFi 退场放开独占的设备。
    useEffect(() => {
        if (usePlaybackStore.getState().playerState === PlayerState.PLAYING) togglePlayback();
        if (usePlaybackStore.getState().playbackRoute === 'hifi') leaveHifiRoute('manual timing');
    }, []);

    // 取歌词与试听音频。
    useEffect(() => {
        let cancelled = false;
        // 经函数读一次：TS 会按初值把 cancelled 收窄成恒假，函数返回值不参与收窄。
        const isCancelled = () => cancelled;
        setRows([]);
        setStamps([]);
        setFia(null);
        setSrc(null);
        setCursor({ row: 0, token: 0 });
        void (async () => {
            const local = await getLocalSong(songId);
            if (isCancelled()) return;
            if (!local) {
                setNotice(tRef.current('lyricsWorkspace.manualNoSong'));
                return;
            }
            setDurationMs(typeof local.duration === 'number' ? local.duration : 0);
            const workspace = await loadWorkspaceLyrics(songId);
            if (isCancelled()) return;
            if (!workspace) {
                setNotice(tRef.current('lyricsWorkspace.manualEmpty'));
                return;
            }
            const draftLines = readDraftLines(workspace.fia);
            const nextRows = buildManualRows(draftLines.map(line => ({ index: line.index, text: line.text })))
                .filter(row => row.tokens.length > 0);
            // 上次打到一半就走了的，从草稿里把已经打好的字读回来：不然重进这一次等于从头再打一遍。
            const restored = emptyStamps(nextRows);
            const rowOfLine = new Map<number, number>();
            nextRows.forEach((row, index) => rowOfLine.set(row.lineIndex, index));
            for (const line of draftLines) {
                const rowIndex = rowOfLine.get(line.index);
                if (rowIndex === undefined || !line.words || line.words.length !== nextRows[rowIndex].tokens.length) continue;
                line.words.forEach((word, at) => {
                    restored[rowIndex][at] = word.startMs;
                });
            }
            setFia(workspace.fia);
            setRows(nextRows);
            setStamps(restored);
            let resume: ManualCursor = { row: 0, token: 0 };
            for (let index = 0; index < restored.length; index += 1) {
                const open = restored[index].findIndex(value => value === null);
                if (open >= 0) {
                    resume = { row: index, token: open };
                    break;
                }
                resume = { row: index, token: Math.max(0, restored[index].length - 1) };
            }
            setCursor(resume);
            const audio = await loadLocalSongAudio(local);
            if (isCancelled()) {
                if (audio) URL.revokeObjectURL(audio.blobUrl);
                return;
            }
            if (!audio) {
                setNotice(tRef.current('lyricsWorkspace.manualLoadFailed'));
                return;
            }
            setSrc(audio.blobUrl);
        })();
        return () => {
            cancelled = true;
        };
        // 依赖只跟 songId：文案走 tRef，切换语言不该重跑这条链（否则正在打的时间会被清空）。
    }, [songId]);

    // 关掉这一节：停掉试听、还掉 blob、把没保存的打标落一次。
    useEffect(() => () => {
        const element = audioRef.current;
        if (element) {
            element.pause();
            element.removeAttribute('src');
        }
        const current = latest.current;
        const derivation = deriveDraftWords(current.rows, current.stamps, current.offset, current.durationMs);
        if (current.fia && derivation.wordsByLine.size > 0) {
            const nextFia = writeWordTimings(current.fia, derivation.wordsByLine);
            if (nextFia) {
                void saveLyricsDraft({
                    songId: current.songId,
                    kind: 'wordTiming',
                    fia: nextFia,
                    lines: derivation.wordsByLine.size,
                    chars: 0,
                    refined: false,
                    params: { origin: 'manual' },
                });
            }
        }
    }, []);

    // 速率跟着走：preservesPitch 保证慢放只是慢，不是变成低音鬼叫。
    useEffect(() => {
        const element = audioRef.current;
        if (!element) return;
        element.playbackRate = rate;
        element.preservesPitch = true;
    }, [rate, src]);

    // 进度与时间读数走 rAF 直写 DOM：逐帧值不进 React state。
    useEffect(() => {
        if (!playing) return;
        let frame = 0;
        const tick = () => {
            const element = audioRef.current;
            if (element) {
                const ms = element.currentTime * 1000;
                if (clockRef.current) clockRef.current.textContent = formatClock(ms);
                if (progressRef.current) {
                    const total = durationMs > 0 ? durationMs : element.duration * 1000;
                    progressRef.current.style.width = `${Math.min(100, total > 0 ? (ms / total) * 100 : 0)}%`;
                }
            }
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [playing, durationMs]);

    const seek = useCallback((ms: number) => {
        const element = audioRef.current;
        if (!element) return;
        element.currentTime = Math.max(0, ms) / 1000;
    }, []);

    const startPlay = useCallback(() => {
        const element = audioRef.current;
        if (!element) return;
        void element.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    }, []);

    const pause = useCallback(() => {
        audioRef.current?.pause();
        setPlaying(false);
    }, []);

    const toggle = useCallback(() => {
        if (audioRef.current?.paused === false) pause();
        else startPlay();
    }, [pause, startPlay]);

    const persist = useCallback(async (nextStamps: (number | null)[][], nextFia: string | null) => {
        const current = latest.current;
        if (!nextFia) return;
        const derivation = deriveDraftWords(current.rows, nextStamps, current.offset, durationMs);
        if (derivation.wordsByLine.size === 0) return;
        const written = writeWordTimings(nextFia, derivation.wordsByLine);
        if (!written) return;
        setSaving(true);
        const saved = await saveLyricsDraft({
            songId: current.songId,
            kind: 'wordTiming',
            fia: written,
            lines: derivation.wordsByLine.size,
            chars: 0,
            refined: false,
            params: { origin: 'manual' },
        });
        setSaving(false);
        if (saved) {
            setFia(written);
            setNotice(t('lyricsWorkspace.manualSaved', { lines: derivation.wordsByLine.size }));
        } else {
            setNotice(t('lyricsWorkspace.manualSaveFailed'));
        }
    }, [durationMs, t]);

    const undo = useCallback(() => {
        const last = historyRef.current.pop();
        if (!last) return;
        setStamps(last.stamps);
        setCursor(last.cursor);
    }, []);

    const stamp = useCallback(() => {
        const element = audioRef.current;
        if (!element) return;
        const { rows: currentRows, stamps: currentStamps, fia: currentFia } = latest.current;
        const row = currentRows.at(cursor.row);
        if (!row) return;
        const atMs = element.currentTime * 1000;
        const stamped = stampAt(currentStamps, cursor.row, cursor.token, atMs);
        historyRef.current.push({ stamps: currentStamps.map(inner => inner.slice()), cursor: { ...cursor } });
        if (historyRef.current.length > 50) historyRef.current.shift();
        setStamps(stamped.stamps);
        if (stamped.clamped) setNotice(t('lyricsWorkspace.manualNoticeClamped'));
        else setNotice(null);
        const next = advanceCursor(currentRows, cursor);
        if (next) setCursor(next);
        // 这一行打完了就顺手存一次：用户按下最后一个字的那一刻，这一行就该是安全的。
        if (stamped.stamps[cursor.row]?.every(value => value !== null)) {
            void persist(stamped.stamps, currentFia);
        }
    }, [cursor, persist, t]);

    const restartLine = useCallback(() => {
        const { rows: currentRows, stamps: currentStamps } = latest.current;
        const row = currentRows.at(cursor.row);
        if (!row) return;
        historyRef.current.push({ stamps: currentStamps.map(inner => inner.slice()), cursor: { ...cursor } });
        setStamps(clearRowFrom(currentStamps, cursor.row, 0));
        setCursor({ row: cursor.row, token: 0 });
    }, [cursor]);

    const replayFromCursorRow = useCallback(() => {
        const { stamps: currentStamps } = latest.current;
        const values = currentStamps[cursor.row] ?? [];
        const first = values.find(value => value !== null);
        seek(typeof first === 'number' ? Math.max(0, first - 1500) : 0);
        startPlay();
    }, [cursor.row, seek, startPlay]);

    const moveCursor = useCallback((direction: 1 | -1) => {
        const { rows: currentRows } = latest.current;
        const next = direction === 1 ? advanceCursor(currentRows, cursor) : retreatCursor(currentRows, cursor);
        if (next) setCursor(next);
    }, [cursor]);

    const nudge = useCallback((deltaMs: number) => {
        const { stamps: currentStamps } = latest.current;
        const value = currentStamps[cursor.row]?.[cursor.token];
        if (typeof value !== 'number') return;
        const next = currentStamps.map(inner => inner.slice());
        next[cursor.row][cursor.token] = Math.max(0, value + deltaMs);
        historyRef.current.push({ stamps: currentStamps.map(inner => inner.slice()), cursor: { ...cursor } });
        setStamps(next);
    }, [cursor]);

    const changeOffset = useCallback((value: number) => {
        const next = clampOffset(value);
        setOffset(next);
        setStoredString(OFFSET_KEY, String(next));
    }, []);

    const saveNow = useCallback(() => {
        void persist(latest.current.stamps, latest.current.fia);
    }, [persist]);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
            if (event.repeat) return;
            if (event.ctrlKey && event.key.toLowerCase() === 'z') {
                event.preventDefault();
                undo();
                return;
            }
            if (event.altKey && event.key === 'Backspace') {
                event.preventDefault();
                const { stamps: currentStamps } = latest.current;
                historyRef.current.push({ stamps: currentStamps.map(inner => inner.slice()), cursor: { ...cursor } });
                setStamps(clearRowFrom(currentStamps, cursor.row, cursor.token));
                return;
            }
            if (event.key === ' ') {
                event.preventDefault();
                if (event.shiftKey) replayFromCursorRow();
                else toggle();
                return;
            }
            if (event.key === 'Enter') {
                event.preventDefault();
                stamp();
                return;
            }
            if (event.key === 'Backspace') {
                event.preventDefault();
                const { stamps: currentStamps } = latest.current;
                historyRef.current.push({ stamps: currentStamps.map(inner => inner.slice()), cursor: { ...cursor } });
                setStamps(clearAt(currentStamps, cursor.row, cursor.token));
                return;
            }
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                if (event.shiftKey) nudge(event.key === 'ArrowLeft' ? -100 : 100);
                else moveCursor(event.key === 'ArrowLeft' ? -1 : 1);
                return;
            }
            if (event.key === '[') {
                event.preventDefault();
                setRate(current => stepRate(current, -1));
                return;
            }
            if (event.key === ']') {
                event.preventDefault();
                setRate(current => stepRate(current, 1));
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [cursor, moveCursor, nudge, replayFromCursorRow, stamp, toggle, undo]);

    // 光标所在行进视野。
    useEffect(() => {
        cursorRowRef.current?.scrollIntoView({ block: 'nearest' });
    }, [cursor.row]);

    const done = useMemo(() => stampCount(stamps), [stamps]);
    const total = useMemo(() => tokenCount(stamps), [stamps]);
    const complete = rows.filter((_, index) => (stamps[index] ?? []).length > 0
        && (stamps[index] ?? []).every(value => value !== null)).length;

    return (
        <div className="flex h-full min-h-0 flex-col gap-2" data-manual-timing="">
            <audio
                ref={audioRef}
                src={src ?? undefined}
                preload="auto"
                onPause={() => setPlaying(false)}
                onPlay={() => setPlaying(true)}
                onEnded={() => {
                    setPlaying(false);
                    saveNow();
                }}
                onLoadedMetadata={() => {
                    const element = audioRef.current;
                    if (element && Number.isFinite(element.duration)) setDurationMs(Math.round(element.duration * 1000));
                    if (element) {
                        element.playbackRate = rate;
                        element.preservesPitch = true;
                    }
                }}
                className="hidden"
            />
            <Bar testId="manual-bar">
                <div className="flex flex-wrap items-center gap-1.5">
                    <Btn tone="primary" testId="manual-play" onClick={toggle} disabled={!src}>
                        {playing
                            ? <Square size={14} strokeWidth={1.9} />
                            : <Play size={14} strokeWidth={1.9} />}
                        {playing ? t('lyricsWorkspace.manualPause') : t('lyricsWorkspace.manualPlay')}
                    </Btn>
                    <div className="flex items-center gap-0.5" data-manual-rate="">
                        <Btn testId="manual-rate-down" onClick={() => setRate(current => stepRate(current, -1))}>
                            −
                        </Btn>
                        <span className="min-w-11 text-center text-[11px] tabular-nums opacity-80">{rate}x</span>
                        <Btn testId="manual-rate-up" onClick={() => setRate(current => stepRate(current, 1))}>
                            +
                        </Btn>
                    </div>
                    <label className="flex items-center gap-1 text-[11px] opacity-80">
                        <Gauge size={13} strokeWidth={1.9} />
                        {t('lyricsWorkspace.manualOffset')}
                        <input
                            type="number"
                            data-manual-offset=""
                            className="w-16 rounded border border-[var(--st-border)] bg-transparent px-1 py-0.5 text-[11px] tabular-nums"
                            value={offset}
                            step={10}
                            min={-400}
                            max={400}
                            onChange={event => changeOffset(Number(event.target.value))}
                        />
                    </label>
                    <Btn testId="manual-restart" onClick={restartLine}>
                        <RotateCcw size={13} strokeWidth={1.9} />
                        {t('lyricsWorkspace.manualRestartLine')}
                    </Btn>
                    <Btn testId="manual-undo" onClick={undo} disabled={historyRef.current.length === 0}>
                        <Undo2 size={13} strokeWidth={1.9} />
                        {t('lyricsWorkspace.manualUndo')}
                    </Btn>
                    <Btn tone="primary" testId="manual-save" onClick={saveNow} disabled={saving || complete === 0}>
                        <Save size={13} strokeWidth={1.9} />
                        {saving ? t('lyricsWorkspace.manualSaving') : t('lyricsWorkspace.manualSave')}
                    </Btn>
                    <span className="ml-1 text-[11px] tabular-nums opacity-70">
                        <span ref={clockRef}>{formatClock(0)}</span>
                        {' · '}
                        {t('lyricsWorkspace.manualDone', { done, total })}
                    </span>
                </div>
                <div className="mt-1.5 h-0.5 w-full overflow-hidden rounded bg-[var(--st-border)]/40">
                    <div ref={progressRef} className="h-full bg-[var(--st-accent,#8ab4f8)]" style={{ width: '0%' }} />
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Hint>{t('lyricsWorkspace.manualKeyHint')}</Hint>
                    {notice ? <Hint>{notice}</Hint> : null}
                </div>
            </Bar>
            {rows.length === 0 ? <Hint>{notice ?? t('lyricsWorkspace.manualEmpty')}</Hint> : (
                <div className="min-h-0 flex-1 overflow-y-auto pr-1" data-manual-lines="">
                    {rows.map((row, rowIndex) => {
                        const values = stamps[rowIndex] ?? [];
                        const isCursorRow = rowIndex === cursor.row;
                        return (
                            <div
                                key={row.lineIndex}
                                ref={isCursorRow ? cursorRowRef : undefined}
                                data-manual-line={rowIndex}
                                className={`mb-1 flex flex-wrap items-baseline gap-1 rounded px-1.5 py-1 ${isCursorRow ? 'bg-[var(--st-accent,#8ab4f8)]/12' : ''}`}
                            >
                                <span className="w-7 shrink-0 text-right text-[10px] tabular-nums opacity-40">
                                    {rowIndex + 1}
                                </span>
                                {row.tokens.map((token, tokenIndex) => {
                                    const value = values[tokenIndex];
                                    const isCursor = isCursorRow && tokenIndex === cursor.token;
                                    return (
                                        <button
                                            key={tokenIndex}
                                            type="button"
                                            data-manual-token={`${rowIndex}:${tokenIndex}`}
                                            data-manual-stamped={value === null ? undefined : ''}
                                            data-manual-current={isCursor ? '' : undefined}
                                            onClick={() => setCursor({ row: rowIndex, token: tokenIndex })}
                                            className={`flex flex-col items-center rounded px-1 py-0.5 text-[13px] leading-tight transition-colors ${isCursor
                                                ? 'bg-[var(--st-accent,#8ab4f8)]/28 ring-1 ring-[var(--st-accent,#8ab4f8)]/60'
                                                : value !== null
                                                    ? 'opacity-90'
                                                    : 'opacity-65 hover:opacity-100'}`}
                                        >
                                            <span>{token}</span>
                                            <span className="text-[9px] tabular-nums opacity-55">
                                                {typeof value === 'number' ? formatClock(value) : '—'}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export default ManualTimingSection;
