import React from 'react';
import { useTranslation } from 'react-i18next';
import { currentTime } from '../../../stores/motionSignals';
import { formatTime } from '../../../utils/appPlaybackHelpers';
import { readCanvasPixelCap } from '../../visualizer/renderQuality/useCanvasPixelCap';
import type { InspectVisuals } from '../../../services/analysis/inspectVisuals';
import type { InspectVisualsState } from './useInspectVisuals';

// src/components/audio-workspace/inspect/WaveformCard.tsx
// 「看这首」的整曲波形：每桶 min/max 包络 + ±RMS 细线 + 瞬态标记 + 播放头。
// 波形来自一次整曲分析（见 services/analysis/inspectVisuals.ts），按钮显式触发；
// 播放头读 motionSignals 的 currentTime，只在 rAF 里画，不进 React state。

const WAVEFORM_HEIGHT = 120;
const PLOT = { left: 30, right: 8, top: 8, bottom: 16 };
const REDRAW_MS = 1000 / 30;
const TIME_FRACTIONS = [0, 0.25, 0.5, 0.75, 1];

export interface WaveformCardProps {
    state: InspectVisualsState;
    active: boolean;
    isDaylight: boolean;
    /** 没有歌/分析未进行时给按钮的禁用理由。 */
    canAnalyse: boolean;
}

const drawWaveform = (
    canvas: HTMLCanvasElement,
    visuals: InspectVisuals,
    isDaylight: boolean,
    playhead: number | null,
): void => {
    const context = canvas.getContext('2d');
    if (!context) return;
    const ratio = Math.min(window.devicePixelRatio || 1, readCanvasPixelCap());
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round((canvas.clientHeight || WAVEFORM_HEIGHT) * ratio));
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
    }
    context.clearRect(0, 0, width, height);
    if (width < 8 || height < 8) return;

    const left = PLOT.left * ratio;
    const right = width - PLOT.right * ratio;
    const top = PLOT.top * ratio;
    const bottom = height - PLOT.bottom * ratio;
    const plotWidth = Math.max(1, right - left);
    const plotHeight = Math.max(1, bottom - top);
    const centerY = top + plotHeight / 2;
    const halfHeight = plotHeight / 2;

    const grid = isDaylight ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.13)';
    const label = isDaylight ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.42)';

    // 时间刻度：0 / ¼ / ½ / ¾ / 尾。
    context.font = `${Math.round(9 * ratio)}px ui-monospace, monospace`;
    context.fillStyle = label;
    context.textAlign = 'center';
    context.textBaseline = 'top';
    const seconds = visuals.durationSec > 0 ? visuals.durationSec : 0;
    for (const fraction of TIME_FRACTIONS) {
        const x = left + fraction * plotWidth;
        context.strokeStyle = grid;
        context.beginPath();
        context.moveTo(x, top);
        context.lineTo(x, bottom);
        context.stroke();
        context.textAlign = fraction === 0 ? 'left' : fraction === 1 ? 'right' : 'center';
        context.fillText(formatTime(seconds * fraction), x, bottom + 4 * ratio);
    }

    // 零线。
    context.strokeStyle = grid;
    context.beginPath();
    context.moveTo(left, centerY);
    context.lineTo(right, centerY);
    context.stroke();

    if (visuals.buckets > 0 && visuals.peakMin.length >= visuals.buckets) {
        const columnCount = Math.max(1, Math.round(right - left));
        const buckets = visuals.buckets;
        const peakColor = isDaylight ? 'rgba(37,99,235,0.78)' : 'rgba(147,197,253,0.82)';
        const rmsColor = isDaylight ? 'rgba(37,99,235,0.95)' : 'rgba(191,219,254,0.95)';
        context.fillStyle = peakColor;
        for (let column = 0; column < columnCount; column += 1) {
            const start = Math.floor((column * buckets) / columnCount);
            const end = Math.min(buckets, Math.max(start + 1, Math.floor(((column + 1) * buckets) / columnCount)));
            let low = 1;
            let high = -1;
            for (let bucket = start; bucket < end; bucket += 1) {
                const min = visuals.peakMin[bucket] / 32767;
                const max = visuals.peakMax[bucket] / 32767;
                if (min < low) low = min;
                if (max > high) high = max;
            }
            if (high < low) continue;
            const yTop = centerY - Math.max(0, Math.min(1, high)) * halfHeight;
            const yBottom = centerY - Math.max(0, Math.min(1, low)) * halfHeight;
            context.fillRect(left + column, yTop, 1, Math.max(1, yBottom - yTop));
        }
        // ±RMS：细线，一眼看出响度而不是峰值。
        context.strokeStyle = rmsColor;
        context.lineWidth = Math.max(1, ratio * 0.75);
        context.beginPath();
        for (let bucket = 0; bucket < buckets; bucket += 1) {
            const x = left + ((bucket + 0.5) / buckets) * plotWidth;
            const value = Math.min(1, visuals.rms[bucket] / 32767);
            const y = centerY - value * halfHeight;
            if (bucket === 0) context.moveTo(x, y);
            else context.lineTo(x, y);
        }
        context.stroke();
        context.beginPath();
        for (let bucket = 0; bucket < buckets; bucket += 1) {
            const x = left + ((bucket + 0.5) / buckets) * plotWidth;
            const value = Math.min(1, visuals.rms[bucket] / 32767);
            const y = centerY + value * halfHeight;
            if (bucket === 0) context.moveTo(x, y);
            else context.lineTo(x, y);
        }
        context.stroke();
    }

    // 瞬态 / 起音：从底到顶的细标记线。
    if (visuals.transients.length > 0 && seconds > 0) {
        context.fillStyle = isDaylight ? 'rgba(180,83,9,0.75)' : 'rgba(253,224,71,0.7)';
        const markHeight = Math.max(4, 8 * ratio);
        for (let index = 0; index < visuals.transients.length; index += 1) {
            const at = visuals.transients[index];
            if (!(at >= 0 && at <= seconds)) continue;
            const x = left + (at / seconds) * plotWidth;
            context.fillRect(x - Math.max(0.5, 0.5 * ratio), bottom - markHeight, Math.max(1, ratio), markHeight);
        }
    }

    // 播放头。
    if (playhead !== null && seconds > 0 && playhead >= 0 && playhead <= seconds) {
        const x = left + (playhead / seconds) * plotWidth;
        context.fillStyle = isDaylight ? 'rgba(24,24,28,0.9)' : 'rgba(255,255,255,0.9)';
        context.fillRect(x - Math.max(0.75, 0.75 * ratio), top, Math.max(1.5, 1.5 * ratio), plotHeight);
    }
};

export const WaveformCard: React.FC<WaveformCardProps> = ({ state, active, isDaylight, canAnalyse }) => {
    const { t } = useTranslation();
    const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
    const daylightRef = React.useRef(isDaylight);
    daylightRef.current = isDaylight;
    const visualsRef = React.useRef<InspectVisuals | null>(null);
    visualsRef.current = state.visuals;
    const lastDrawRef = React.useRef(0);

    React.useEffect(() => {
        if (!active || state.status !== 'ready' || !state.visuals) return;
        let frame = 0;
        const tick = (now: number) => {
            frame = requestAnimationFrame(tick);
            if (now - lastDrawRef.current < REDRAW_MS) return;
            lastDrawRef.current = now;
            const canvas = canvasRef.current;
            const visuals = visualsRef.current;
            if (!canvas || !visuals) return;
            const time = currentTime.get();
            drawWaveform(canvas, visuals, daylightRef.current, Number.isFinite(time) ? time : null);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [active, state.status, state.visuals]);

    // 尺寸变化（面板宽度/明暗切换）时重画一帧，不等下一次 rAF。
    React.useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !state.visuals) return;
        const time = currentTime.get();
        drawWaveform(canvas, state.visuals, isDaylight, Number.isFinite(time) ? time : null);
    }, [state.visuals, isDaylight]);

    const card = 'rounded-xl bg-[var(--st-fill)] px-3 py-3';
    const title = 'text-[13px] leading-[18px] text-[color:var(--st-t1)]';
    const hint = 'text-[11px] leading-4 text-[color:var(--st-t3)]';
    const button =
        'st-t-fast h-7 shrink-0 rounded-lg bg-[var(--st-fill2)] px-3 text-[12px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill)] disabled:opacity-40';

    return (
        <div className={card} data-audio-workspace-waveform="">
            <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col">
                    <span className={title}>{t('audioWorkspace.inspectWaveformTitle')}</span>
                    <span className={hint}>{t('audioWorkspace.inspectWaveformHint')}</span>
                </div>
                <button
                    type="button"
                    onClick={state.analyse}
                    disabled={!canAnalyse || state.status === 'analysing'}
                    className={button}
                    data-audio-workspace-waveform-analyse=""
                >
                    {state.status === 'analysing' ? t('audioWorkspace.inspectVisualsAnalysing') : t('audioWorkspace.inspectWaveformAnalyse')}
                </button>
            </div>
            {state.status === 'failed' && (
                <span className={`mt-2 block ${hint}`} data-inspect-visuals-failed="">
                    {t('audioWorkspace.inspectVisualsFailed')}
                    {state.reason ? ` (${state.reason})` : ''}
                </span>
            )}
            {state.status === 'ready' && state.visuals && (
                <>
                    <div className="mt-2">
                        <canvas
                            ref={canvasRef}
                            className="w-full"
                            style={{ height: WAVEFORM_HEIGHT }}
                            data-audio-workspace-waveform-canvas=""
                        />
                    </div>
                    {state.visuals.clipCount > 0 && (
                        <span className={`mt-1 block ${hint}`} data-inspect-waveform-clipping="">
                            {t('audioWorkspace.inspectWaveformClipping', { count: state.visuals.clipCount })}
                        </span>
                    )}
                </>
            )}
        </div>
    );
};

export default WaveformCard;
