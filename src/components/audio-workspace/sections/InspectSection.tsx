import React from 'react';
import { useTranslation } from 'react-i18next';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { useLyricSegmentationStore } from '../../../stores/useLyricSegmentationStore';
import { currentTime } from '../../../stores/motionSignals';
import { useSettingsKitTheme } from '../../modal/settings/kit';
import { getPlaybackAnalysisKey } from '../../../services/playbackRecovery/representationRegistry';
import { getTrackBeatGrid, readStoredBeatGrid, type AccentedBeatGrid } from '../../../services/analysis/beatGrid';
import { BEAT_THIS_SAMPLE_RATE } from '../../../services/analysis/beatThis';
import { decodeAtRate, toMidSide } from '../../../services/analysis/trackAudio';
import { decodeTrackAtRate } from '../../../services/analysis/trackBytes';
import { readTrackBytes } from '../../../services/beatFx/beatFxSource';
import { getPlaybackAnalysisTarget } from '../../../services/playbackRecovery/representationRegistry';
import LiveSpectrumCard from '../inspect/LiveSpectrumCard';
import SpectrogramCard from '../inspect/SpectrogramCard';
import EnergyBandsCard from '../inspect/EnergyBandsCard';
import LoudnessCard from '../inspect/LoudnessCard';
import WaveformCard from '../inspect/WaveformCard';
import VectorscopeCard from '../inspect/VectorscopeCard';
import { useInspectVisuals } from '../inspect/useInspectVisuals';
import { PlayerState } from '../../../types';
// src/components/audio-workspace/sections/InspectSection.tsx
// 看这首：只读。实时频谱、声谱图、频段能量、响度、波形与相位都只读显示；
// 逐帧值只在 canvas / rAF 里处理，不进 React state。

const BEAT_STRIP_HEIGHT = 34;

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
    const playbackRoute = usePlaybackStore(state => state.playbackRoute);
    const playerState = usePlaybackStore(state => state.playerState);
    const playing = playerState === PlayerState.PLAYING;
    const inspectVisuals = useInspectVisuals(song, active);
    const card = 'rounded-xl bg-[var(--st-fill)] px-3 py-3';
    const title = 'text-[13px] leading-[18px] text-[color:var(--st-t1)]';
    const hint = 'text-[11px] leading-4 text-[color:var(--st-t3)]';

    return (
        <div className="flex flex-col gap-3" data-audio-workspace-inspect="">
            <LiveSpectrumCard analysisKey={analysisKey} isDaylight={isDaylight} active={active} />
            <SpectrogramCard song={song} active={active} isDaylight={isDaylight} />
            <EnergyBandsCard analysisKey={analysisKey} active={active} />
            <LoudnessCard song={song} active={active} />
            <WaveformCard state={inspectVisuals} active={active} isDaylight={isDaylight} canAnalyse={Boolean(song)} />
            <VectorscopeCard
                state={inspectVisuals}
                active={active}
                isDaylight={isDaylight}
                analysisKey={analysisKey}
                route={playbackRoute}
                playing={playing}
            />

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
                <span className={title}>
                    {lyricRecord
                        ? t('audioWorkspace.inspectLyricReady', { source: lyricRecord.source, lines: Object.keys(lyricRecord.lines).length })
                        : t('audioWorkspace.inspectLyricNone')}
                </span>
            </div>
        </div>
    );
};

export default InspectSection;
