import React from 'react';
import { useTranslation } from 'react-i18next';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { useLyricSegmentationStore } from '../../../stores/useLyricSegmentationStore';
import { bands, currentTime } from '../../../stores/motionSignals';
import { useSettingsKitTheme } from '../../modal/settings/kit';
import { chartBandEdges, chartBandPosition } from '../../../utils/spectrumBands';
import { getPlaybackAnalysisKey } from '../../../services/playbackRecovery/representationRegistry';
import { getTrackBeatGrid, readStoredBeatGrid, type AccentedBeatGrid } from '../../../services/analysis/beatGrid';
import { BEAT_THIS_SAMPLE_RATE } from '../../../services/analysis/beatThis';
import { decodeAtRate, toMidSide } from '../../../services/analysis/trackAudio';
import { decodeTrackAtRate } from '../../../services/analysis/trackBytes';
import { readTrackBytes } from '../../../services/beatFx/beatFxSource';
import { getPlaybackAnalysisTarget } from '../../../services/playbackRecovery/representationRegistry';
import { useSpectrumStatusStore } from '../../../services/spectrum/spectrumStatusStore';

// src/components/audio-workspace/sections/InspectSection.tsx
// 看这首：只读。实时频谱直接从 motionSignals 的 MotionValue 画到 canvas（不进 React 状态），
// 拍点分析与逐字对齐只报告「有没有、有多少」，没有就说明点「开始分析」会发生什么。
// HiFi 走 mpv、没有 analyser，频谱来自影子频谱（预计算缓存）；两条路由画的是同一组 64 条对数频段。

const SPECTRUM_HEIGHT = 132;
const BEAT_STRIP_HEIGHT = 34;
// The plot is inset so the rounded card never clips the top row of bars, and so there is room for the
// two axes the chart needs: level on the left, log frequency at the bottom.
const PLOT = { left: 30, right: 8, top: 8, bottom: 18 };
const BAND_EDGES = chartBandEdges();
const DB_MIN = -100;
const DB_MAX = 0;
const FREQ_TICKS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
const DB_TICKS = [0, -20, -40, -60, -80];

const bandIndexForHz = (hz: number) => chartBandPosition(hz, BAND_EDGES);

const BAR_ATTACK = 0.55;
const BAR_RELEASE = 0.16;
const REDRAW_MS = 1000 / 30;

const drawSpectrum = (canvas: HTMLCanvasElement, bands: ArrayLike<number>, isDaylight: boolean) => {
    const context = canvas.getContext('2d');
    if (!context) return;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(SPECTRUM_HEIGHT * ratio));
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
    }
    context.clearRect(0, 0, width, height);

    const left = PLOT.left * ratio;
    const right = width - PLOT.right * ratio;
    const top = PLOT.top * ratio;
    const bottom = height - PLOT.bottom * ratio;
    const plotWidth = Math.max(1, right - left);
    const plotHeight = Math.max(1, bottom - top);
    const grid = isDaylight ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.13)';
    const label = isDaylight ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.42)';

    context.font = `${Math.round(9 * ratio)}px ui-monospace, monospace`;
    context.fillStyle = label;
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    for (const db of DB_TICKS) {
        const y = bottom - ((db - DB_MIN) / (DB_MAX - DB_MIN)) * plotHeight;
        context.strokeStyle = grid;
        context.beginPath();
        context.moveTo(left, y);
        context.lineTo(right, y);
        context.stroke();
        context.fillText(`${db}`, left - 4 * ratio, y);
    }

    context.textAlign = 'center';
    context.textBaseline = 'top';
    for (const hz of FREQ_TICKS) {
        const x = left + (bandIndexForHz(hz) / BAND_EDGES.length) * plotWidth;
        context.strokeStyle = grid;
        context.beginPath();
        context.moveTo(x, top);
        context.lineTo(x, bottom);
        context.stroke();
        const text = hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
        context.fillText(text, x, bottom + 4 * ratio);
    }

    if (bands.length === 0) return;
    const barWidth = plotWidth / BAND_EDGES.length;
    const gap = Math.max(1, barWidth * 0.18);
    context.fillStyle = isDaylight ? 'rgba(24,24,28,0.62)' : 'rgba(255,255,255,0.62)';
    for (let index = 0; index < bands.length; index += 1) {
        const value = bands[index] ?? 0;
        // The bytes are laid out over -100…0 dBFS, so 255 is full scale and the plot can use all of it.
        const db = DB_MIN + (value / 255) * (DB_MAX - DB_MIN);
        // The 1px floor keeps silence visible as a baseline instead of nothing at all.
        const barHeight = Math.max(1 * ratio, ((db - DB_MIN) / (DB_MAX - DB_MIN)) * plotHeight);
        context.fillRect(
            left + index * barWidth + gap / 2,
            bottom - barHeight,
            Math.max(1, barWidth - gap),
            barHeight,
        );
    }
};

const SpectrumCanvas: React.FC<{ isDaylight: boolean }> = ({ isDaylight }) => {
    const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
    const daylightRef = React.useRef(isDaylight);
    daylightRef.current = isDaylight;
    React.useEffect(() => {
        let frame = 0;
        let lastDraw = 0;
        let smoothed = new Float32Array(0);
        const tick = (now: number) => {
            const canvas = canvasRef.current;
            if (canvas && now - lastDraw >= REDRAW_MS) {
                lastDraw = now;
                const target = bands.get();
                if (smoothed.length !== target.length) smoothed = new Float32Array(target.length);
                for (let index = 0; index < target.length; index += 1) {
                    const value = target[index] ?? 0;
                    const coefficient = value > smoothed[index] ? BAR_ATTACK : BAR_RELEASE;
                    smoothed[index] += (value - smoothed[index]) * coefficient;
                }
                drawSpectrum(canvas, smoothed, daylightRef.current);
            }
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, []);
    return (
        <canvas
            ref={canvasRef}
            className="w-full"
            style={{ height: SPECTRUM_HEIGHT }}
            data-audio-workspace-spectrum=""
        />
    );
};

/** 拍点条：整首一条横轴，每拍一根竖线，小节第一拍高一些，播放头跟着走。 */
const BeatStrip: React.FC<{ grid: AccentedBeatGrid; durationMs: number; isDaylight: boolean }> = ({
    grid,
    durationMs,
    isDaylight,
}) => {
    const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
    const daylightRef = React.useRef(isDaylight);
    daylightRef.current = isDaylight;
    React.useEffect(() => {
        let frame = 0;
        const draw = () => {
            const canvas = canvasRef.current;
            if (canvas) {
                const ratio = window.devicePixelRatio || 1;
                const width = canvas.clientWidth || 1;
                const height = canvas.clientHeight || 1;
                if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
                    canvas.width = Math.round(width * ratio);
                    canvas.height = Math.round(height * ratio);
                }
                const context = canvas.getContext('2d');
                if (context) {
                    context.setTransform(ratio, 0, 0, ratio, 0, 0);
                    context.clearRect(0, 0, width, height);
                    const seconds = durationMs / 1000;
                    const xAt = (time: number) => (seconds > 0 ? (time / seconds) * width : 0);
                    const downbeats = new Set(grid.downbeats.map(time => Math.round(time * 1000)));
                    const beatColor = daylightRef.current ? 'rgba(24,24,28,0.34)' : 'rgba(255,255,255,0.28)';
                    const barColor = daylightRef.current ? 'rgba(24,24,28,0.78)' : 'rgba(255,255,255,0.72)';
                    for (const beat of grid.beats) {
                        const bar = downbeats.has(Math.round(beat * 1000));
                        context.fillStyle = bar ? barColor : beatColor;
                        const x = xAt(beat);
                        context.fillRect(x, bar ? 6 : 12, bar ? 1.4 : 1, height - (bar ? 8 : 14));
                    }
                    const position = currentTime.get();
                    if (seconds > 0 && position >= 0 && position <= seconds) {
                        context.fillStyle = daylightRef.current ? 'rgba(24,24,28,0.9)' : 'rgba(255,255,255,0.9)';
                        context.fillRect(xAt(position) - 0.75, 0, 1.5, height);
                    }
                }
            }
            frame = requestAnimationFrame(draw);
        };
        frame = requestAnimationFrame(draw);
        return () => cancelAnimationFrame(frame);
    }, [grid, durationMs]);
    return <canvas ref={canvasRef} className="w-full" style={{ height: BEAT_STRIP_HEIGHT }} data-audio-workspace-beats="" />;
};

const InspectSection: React.FC<{ active: boolean }> = ({ active }) => {
    const { t } = useTranslation();
    const song = usePlaybackStore(state => state.currentSong);
    const lyricRecord = useLyricSegmentationStore(state => state.record);
    const spectrumPhase = useSpectrumStatusStore(state => state.phase);
    const spectrumProgress = useSpectrumStatusStore(state => state.progress);
    const spectrumReason = useSpectrumStatusStore(state => state.reason);
    const [beatGrid, setBeatGrid] = React.useState<AccentedBeatGrid | null>(null);
    const [analysing, setAnalysing] = React.useState(false);
    const [analysed, setAnalysed] = React.useState(false);
    const analysisKey = song ? getPlaybackAnalysisKey(song) : null;

    React.useEffect(() => {
        let live = true;
        setBeatGrid(null);
        setAnalysed(false);
        if (!analysisKey || !active) return () => { live = false; };
        void readStoredBeatGrid(analysisKey).then(stored => {
            if (live) setBeatGrid(stored);
        });
        return () => { live = false; };
    }, [analysisKey, active]);

    const analyse = React.useCallback(async () => {
        if (!song || !analysisKey || analysing) return;
        setAnalysing(true);
        try {
            // 模型要的是这首歌的单声道样本；只有真要跑分析时才会读字节、解码，已经存下的列表不会走到这里。
            const { representation } = getPlaybackAnalysisTarget(song);
            const readMid = async () => {
                const read = await readTrackBytes(song, analysisKey, representation);
                if (!read.bytes) return null;
                const buffer = await decodeTrackAtRate(analysisKey, BEAT_THIS_SAMPLE_RATE, read.bytes, decodeAtRate, 'beats', read.source);
                return buffer ? toMidSide(buffer).mid : null;
            };
            const grid = await getTrackBeatGrid(analysisKey, readMid, { cpuFallback: true, urgency: 'onScreen' });
            setBeatGrid(grid);
            setAnalysed(true);
        } finally {
            setAnalysing(false);
        }
    }, [analysisKey, analysing, song]);

    const { isDaylight } = useSettingsKitTheme();
    const card = 'rounded-xl bg-[var(--st-fill)] px-3 py-3';
    const title = 'text-[13px] leading-[18px] text-[color:var(--st-t1)]';
    const hint = 'text-[11px] leading-4 text-[color:var(--st-t3)]';

    return (
        <div className="flex flex-col gap-3" data-audio-workspace-inspect="">
            <div className={card}>
                <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-col">
                        <span className={title}>{t('audioWorkspace.inspectSpectrum')}</span>
                    </div>
                </div>
                <div className="mt-2">
                    <SpectrumCanvas isDaylight={isDaylight} />
                </div>
                {(spectrumPhase === 'preparing' || spectrumPhase === 'failed') && (
                    <span className={`mt-1 block ${hint}`} data-spectrum-status={spectrumPhase}>
                        {spectrumPhase === 'preparing'
                            ? t('audioWorkspace.inspectSpectrumPreparing', { percent: Math.round(spectrumProgress * 100) })
                            : t('audioWorkspace.inspectSpectrumFailed', { reason: spectrumReason ?? '' })}
                    </span>
                )}
            </div>

            <div className={card}>
                <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col">
                        <span className={title}>{t('audioWorkspace.inspectBeatsAnalysis')}</span>
                        <span className={hint}>
                            {beatGrid
                                ? t('audioWorkspace.inspectBeatReady', { beats: beatGrid.beats.length, downbeats: beatGrid.downbeats.length })
                                : t('audioWorkspace.inspectBeatNone')}
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={() => void analyse()}
                        disabled={!song || analysing}
                        className="st-t-fast h-7 shrink-0 rounded-lg bg-[var(--st-fill2)] px-3 text-[12px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill)] disabled:opacity-40"
                    >
                        {analysing ? t('audioWorkspace.inspectAnalyzing') : t('audioWorkspace.inspectAnalyse')}
                    </button>
                </div>
                {beatGrid && (
                    <div className="mt-2">
                        <BeatStrip grid={beatGrid} durationMs={song?.durationMs ?? 0} isDaylight={isDaylight} />
                    </div>
                )}
                <span className={`mt-1 block ${hint}`}>{analysed ? '' : t('audioWorkspace.inspectAnalyseHint')}</span>
            </div>

            <div className={card}>
                <span className={title}>{t('audioWorkspace.inspectLyricReady', { source: 'ai', lines: 0 })}</span>
                <span className={`mt-1 block ${hint}`}>
                    {lyricRecord
                        ? t('audioWorkspace.inspectLyricReady', { source: lyricRecord.source, lines: Object.keys(lyricRecord.lines).length })
                        : t('audioWorkspace.inspectLyricNone')}
                </span>
            </div>
        </div>
    );
};

export default InspectSection;
