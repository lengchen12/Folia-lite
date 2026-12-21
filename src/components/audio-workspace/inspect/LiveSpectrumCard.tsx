import React from 'react';
import { useTranslation } from 'react-i18next';
import { bands } from '../../../stores/motionSignals';
import { chartBandEdges, chartBandPosition } from '../../../utils/spectrumBands';
import { useSpectrumStatusStore } from '../../../services/spectrum/spectrumStatusStore';
import { readCanvasPixelCap } from '../../visualizer/renderQuality/useCanvasPixelCap';
import {
    advanceSpectrumMeter,
    createSpectrumMeter,
    resetSpectrumMeter,
    type SpectrumMeterState,
} from './spectrumMeterMath';

// src/components/audio-workspace/inspect/LiveSpectrumCard.tsx
// 「看这首」顶部的实时频谱：64 条对数频段 + 固定展示的 Peak Hold（0.5 s 保持 / 30 dB/s 回落）
// 与 3 s 长期平均线。逐帧值只在 rAF 里读 motionSignals、画到 canvas，不进 React state。

const SPECTRUM_HEIGHT = 132;
const PLOT = { left: 30, right: 8, top: 8, bottom: 18 };
const BAND_EDGES = chartBandEdges();
const DB_MIN = -100;
const DB_MAX = 0;
const FREQ_TICKS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
const DB_TICKS = [0, -20, -40, -60, -80];
const BAR_ATTACK = 0.55;
const BAR_RELEASE = 0.16;
const REDRAW_MS = 1000 / 30;

const bandIndexForHz = (hz: number) => chartBandPosition(hz, BAND_EDGES);

export interface LiveSpectrumCardProps {
    /** 当前曲的分析键；变化时清空峰值与平均线。 */
    analysisKey: string | null;
    isDaylight: boolean;
    active: boolean;
}

const drawSpectrum = (
    canvas: HTMLCanvasElement,
    bars: ArrayLike<number>,
    meter: SpectrumMeterState,
    isDaylight: boolean,
): void => {
    const context = canvas.getContext('2d');
    if (!context) return;
    const ratio = Math.min(window.devicePixelRatio || 1, readCanvasPixelCap());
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

    if (bars.length === 0) return;
    const barWidth = plotWidth / BAND_EDGES.length;
    const gap = Math.max(1, barWidth * 0.18);
    const yFor = (value: number) => bottom - (Math.max(0, Math.min(255, value)) / 255) * plotHeight;

    context.fillStyle = isDaylight ? 'rgba(24,24,28,0.62)' : 'rgba(255,255,255,0.62)';
    for (let index = 0; index < bars.length; index += 1) {
        const barHeight = Math.max(1 * ratio, bottom - yFor(bars[index] ?? 0));
        context.fillRect(
            left + index * barWidth + gap / 2,
            bottom - barHeight,
            Math.max(1, barWidth - gap),
            barHeight,
        );
    }

    // 长期平均线：1 px 折线，颜色与柱区分。
    context.strokeStyle = isDaylight ? 'rgba(37,99,235,0.85)' : 'rgba(147,197,253,0.9)';
    context.lineWidth = Math.max(1, ratio);
    context.beginPath();
    for (let index = 0; index < meter.average.length; index += 1) {
        const x = left + index * barWidth + barWidth / 2;
        const y = yFor(meter.average[index] ?? 0);
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
    }
    context.stroke();

    // Peak Hold：每段一根 2 px 细横杠。
    context.fillStyle = isDaylight ? 'rgba(180,83,9,0.9)' : 'rgba(253,224,71,0.9)';
    const peakThickness = Math.max(2, 2 * ratio);
    for (let index = 0; index < meter.peak.length; index += 1) {
        if (meter.peak[index] <= 0) continue;
        context.fillRect(
            left + index * barWidth + gap / 2,
            yFor(meter.peak[index]) - peakThickness / 2,
            Math.max(1, barWidth - gap),
            peakThickness,
        );
    }
};

export const LiveSpectrumCard: React.FC<LiveSpectrumCardProps> = ({ analysisKey, isDaylight, active }) => {
    const { t } = useTranslation();
    const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
    const daylightRef = React.useRef(isDaylight);
    daylightRef.current = isDaylight;
    const meterRef = React.useRef<SpectrumMeterState | null>(null);
    if (!meterRef.current) meterRef.current = createSpectrumMeter(BAND_EDGES.length);
    const smoothedRef = React.useRef<Float32Array>(new Float32Array(0));
    const lastDrawRef = React.useRef(0);
    const spectrumPhase = useSpectrumStatusStore(state => state.phase);
    const spectrumProgress = useSpectrumStatusStore(state => state.progress);
    const spectrumReason = useSpectrumStatusStore(state => state.reason);

    React.useEffect(() => {
        const meter = meterRef.current;
        if (meter) resetSpectrumMeter(meter);
        smoothedRef.current = new Float32Array(0);
        lastDrawRef.current = 0;
    }, [analysisKey]);

    React.useEffect(() => {
        if (!active) return;
        let frame = 0;
        const tick = (now: number) => {
            frame = requestAnimationFrame(tick);
            if (now - lastDrawRef.current < REDRAW_MS) return;
            lastDrawRef.current = now;
            const canvas = canvasRef.current;
            if (!canvas) return;
            const target = bands.get();
            const meter = meterRef.current;
            if (!meter) return;
            if (smoothedRef.current.length !== BAND_EDGES.length) smoothedRef.current = new Float32Array(BAND_EDGES.length);
            const smoothed = smoothedRef.current;
            for (let index = 0; index < smoothed.length; index += 1) {
                const value = target[index] ?? 0;
                const coefficient = value > smoothed[index] ? BAR_ATTACK : BAR_RELEASE;
                smoothed[index] += (value - smoothed[index]) * coefficient;
            }
            advanceSpectrumMeter(meter, target, now / 1000);
            drawSpectrum(canvas, smoothed, meter, daylightRef.current);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [active]);

    const card = 'rounded-xl bg-[var(--st-fill)] px-3 py-3';
    const title = 'text-[13px] leading-[18px] text-[color:var(--st-t1)]';
    const hint = 'text-[11px] leading-4 text-[color:var(--st-t3)]';

    return (
        <div className={card} data-audio-workspace-live-spectrum="">
            <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col">
                    <span className={title}>{t('audioWorkspace.inspectSpectrum')}</span>
                </div>
            </div>
            <div className="mt-2">
                <canvas
                    ref={canvasRef}
                    className="w-full"
                    style={{ height: SPECTRUM_HEIGHT }}
                    data-audio-workspace-spectrum=""
                />
            </div>
            {(spectrumPhase === 'preparing' || spectrumPhase === 'failed') && (
                <span className={`mt-1 block ${hint}`} data-spectrum-status={spectrumPhase}>
                    {spectrumPhase === 'preparing'
                        ? t('audioWorkspace.inspectSpectrumPreparing', { percent: Math.round(spectrumProgress * 100) })
                        : t('audioWorkspace.inspectSpectrumFailed', { reason: spectrumReason ?? '' })}
                </span>
            )}
        </div>
    );
};

export default LiveSpectrumCard;
