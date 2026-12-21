import React from 'react';
import { useTranslation } from 'react-i18next';
import type { SongResult } from '../../../types';
import { currentTime } from '../../../stores/motionSignals';
import { formatTime } from '../../../utils/appPlaybackHelpers';
import { chartBandEdges, chartBandPosition } from '../../../utils/spectrumBands';
import { readCanvasPixelCap } from '../../visualizer/renderQuality/useCanvasPixelCap';
import { resolveLyricPixelRatio } from '../../../utils/lyricRenderQuality';
import { useInspectSpectrum } from './useInspectSpectrum';
import {
    renderSpectrogramRgba,
    spectrogramRgb,
    type SpectrogramPalette,
} from './spectrogramImage';

// src/components/audio-workspace/inspect/SpectrogramCard.tsx
// 整曲声谱图：64 个对数频段 × 整首歌的热力图，叠一根跟着播放头走的竖线。
//
// 像素只在「带着色带 / 宽度 / 主题变化」时算一次（离屏 ImageData），之后 rAF 里每帧只做
// drawImage + 画竖线；帧字节来自影子频谱（HiFi 由 useShadowSpectrumSync 生成，Web 由卡片自己
// 首次进入时请求一次），只读引用，不复制、不进 React state。

const CANVAS_HEIGHT = 140;
const MIN_IMAGE_WIDTH = 64;
const MAX_IMAGE_WIDTH = 2048;
const RESIZE_DEBOUNCE_MS = 180;

const BAND_EDGES = chartBandEdges();
const FREQ_TICKS = [16000, 4000, 1000, 100, 20];
const DB_TICKS = [-100, -60, -20, 0];
const DB_LEGEND_STOPS = DB_TICKS.map(db => Math.round(((db + 100) / 100) * 255));

const freqLabel = (hz: number): string => (hz >= 1000 ? `${hz / 1000}k` : `${hz}`);

const freqTopPercent = (hz: number): number => {
    const position = chartBandPosition(hz, BAND_EDGES);
    const top = 1 - (position + 0.5) / BAND_EDGES.length;
    return Math.min(0.94, Math.max(0.06, top)) * 100;
};

const legendGradient = (palette: SpectrogramPalette): string => {
    const stops = DB_LEGEND_STOPS.map((byte, index) => {
        const [r, g, b] = spectrogramRgb(palette, byte);
        return `rgb(${r}, ${g}, ${b}) ${(index / (DB_LEGEND_STOPS.length - 1)) * 100}%`;
    });
    return `linear-gradient(90deg, ${stops.join(', ')})`;
};

export interface SpectrogramCardProps {
    song: SongResult | null;
    active: boolean;
    isDaylight: boolean;
}

export const SpectrogramCard: React.FC<SpectrogramCardProps> = ({ song, active, isDaylight }) => {
    const { t } = useTranslation();
    const { status, percent, reason, snapshot, retry } = useInspectSpectrum(song, active);
    const palette: SpectrogramPalette = isDaylight ? 'light' : 'dark';

    const wrapperRef = React.useRef<HTMLDivElement | null>(null);
    const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
    const baseRef = React.useRef<HTMLCanvasElement | null>(null);
    const [widthCss, setWidthCss] = React.useState(0);

    const tooShort = status === 'ready' && snapshot !== null && (snapshot.header.frameCount < 2 || snapshot.header.durationMs <= 0);
    const placeAxes = status === 'ready' && snapshot !== null && !tooShort;

    // 画布出现（就绪）后才开始观察宽度；切换分区时不重新观察。
    React.useEffect(() => {
        if (!placeAxes) {
            setWidthCss(0);
            return;
        }
        const element = wrapperRef.current;
        if (!element) return;
        let timer: number | undefined;
        const apply = (next: number) => {
            if (next > 0) setWidthCss(next);
        };
        apply(element.clientWidth);
        const observer = new ResizeObserver(entries => {
            const width = entries[0]?.contentRect.width ?? 0;
            window.clearTimeout(timer);
            timer = window.setTimeout(() => apply(width), RESIZE_DEBOUNCE_MS);
        });
        observer.observe(element);
        return () => {
            window.clearTimeout(timer);
            observer.disconnect();
        };
    }, [placeAxes]);

    // 离屏底图：只在帧数据 / 色带 / 宽度 / 状态变化时重建。
    React.useEffect(() => {
        baseRef.current = null;
        if (!snapshot || !placeAxes || widthCss <= 0) return;
        const ratio = resolveLyricPixelRatio(window.devicePixelRatio || 1, 1, readCanvasPixelCap());
        const imageWidth = Math.max(MIN_IMAGE_WIDTH, Math.min(MAX_IMAGE_WIDTH, Math.round(widthCss * ratio)));
        const rgba = renderSpectrogramRgba(snapshot.header, snapshot.frames, imageWidth, palette);
        if (!rgba) return;
        const offscreen = document.createElement('canvas');
        offscreen.width = imageWidth;
        offscreen.height = snapshot.header.bandCount;
        const context = offscreen.getContext('2d');
        if (!context) return;
        context.putImageData(new ImageData(rgba, imageWidth, snapshot.header.bandCount), 0, 0);
        baseRef.current = offscreen;
    }, [snapshot, palette, widthCss, placeAxes]);

    const durationMs = snapshot?.header.durationMs ?? song?.durationMs ?? 0;

    // rAF：只 drawImage 底图 + 一根播放头竖线；停用时连第一帧也不画（下一帧由上面两个 effect 触发）。
    React.useEffect(() => {
        if (!snapshot || !placeAxes || widthCss <= 0) return;
        let frame = 0;
        const draw = () => {
            const canvas = canvasRef.current;
            const base = baseRef.current;
            if (!canvas || !base) return;
            const context = canvas.getContext('2d');
            if (!context) return;
            const ratio = Math.min(window.devicePixelRatio || 1, readCanvasPixelCap());
            const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
            const height = Math.max(1, Math.round(CANVAS_HEIGHT * ratio));
            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
            }
            context.clearRect(0, 0, width, height);
            context.drawImage(base, 0, 0, width, height);
            const seconds = durationMs / 1000;
            const position = currentTime.get();
            if (seconds > 0 && position >= 0 && position <= seconds) {
                const x = (position / seconds) * width;
                context.fillStyle = isDaylight ? 'rgba(24,24,28,0.92)' : 'rgba(255,255,255,0.95)';
                context.fillRect(Math.max(0, Math.min(width - 1.5, x - 0.75)), 0, 1.5, height);
            }
        };
        const tick = () => {
            draw();
            if (active) frame = requestAnimationFrame(tick);
        };
        if (active) frame = requestAnimationFrame(tick);
        else draw();
        return () => cancelAnimationFrame(frame);
    }, [snapshot, placeAxes, widthCss, palette, active, durationMs, isDaylight]);

    const card = 'rounded-xl bg-[var(--st-fill)] px-3 py-3';
    const title = 'text-[13px] leading-[18px] text-[color:var(--st-t1)]';
    const hint = 'text-[11px] leading-4 text-[color:var(--st-t3)]';
    const axis = 'text-[9px] leading-3 text-[color:var(--st-t3)] tabular-nums';

    const durationSec = durationMs / 1000;
    const timeTicks = [0, 0.25, 0.5, 0.75, 1].map(fraction => formatTime(durationSec * fraction));

    return (
        <div className={card} data-audio-workspace-spectrogram="">
            <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col">
                    <span className={title}>{t('audioWorkspace.inspectSpectrogramTitle')}</span>
                    <span className={hint}>{t('audioWorkspace.inspectSpectrogramHint')}</span>
                </div>
                {status === 'failed' && (
                    <button
                        type="button"
                        onClick={retry}
                        className="st-t-fast h-7 shrink-0 rounded-lg bg-[var(--st-fill2)] px-3 text-[12px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill)]"
                    >
                        {t('audioWorkspace.inspectSpectrogramRetry')}
                    </button>
                )}
            </div>

            {status === 'empty' && <div className={`mt-2 ${hint}`}>{t('audioWorkspace.inspectSpectrogramEmpty')}</div>}
            {status === 'preparing' && (
                <div className={`mt-2 ${hint}`} data-spectrogram-status="preparing">
                    {t('audioWorkspace.inspectSpectrumPreparing', { percent })}
                </div>
            )}
            {status === 'failed' && (
                <div className={`mt-2 ${hint}`} data-spectrogram-status="failed">
                    {t('audioWorkspace.inspectSpectrumFailed', { reason: reason ?? '' })}
                </div>
            )}
            {tooShort && (
                <div className={`mt-2 ${hint}`} data-spectrogram-status="too-short">
                    {t('audioWorkspace.inspectSpectrogramTooShort')}
                </div>
            )}

            {placeAxes && (
                <div className="mt-2 flex flex-col gap-1">
                    <div className="flex">
                        <div className="relative w-7 shrink-0" style={{ height: CANVAS_HEIGHT }} aria-hidden="true">
                            {FREQ_TICKS.map(hz => (
                                <span
                                    key={hz}
                                    className={`${axis} absolute right-1 -translate-y-1/2`}
                                    style={{ top: `${freqTopPercent(hz)}%` }}
                                    data-spectrogram-freq={hz}
                                >
                                    {freqLabel(hz)}
                                </span>
                            ))}
                        </div>
                        <div ref={wrapperRef} className="min-w-0 flex-1">
                            <canvas
                                ref={canvasRef}
                                className="block w-full"
                                style={{ height: CANVAS_HEIGHT }}
                                data-audio-workspace-spectrogram-canvas=""
                            />
                        </div>
                    </div>
                    <div className={`flex justify-between pl-7 ${axis}`} aria-hidden="true">
                        {timeTicks.map((text, index) => (
                            <span key={index} data-spectrogram-time-tick={index}>
                                {text}
                            </span>
                        ))}
                    </div>
                    <div className="flex items-center gap-2 pl-7">
                        <div
                            className="h-1.5 flex-1 rounded-full"
                            style={{ background: legendGradient(palette) }}
                            data-spectrogram-legend=""
                        />
                        <span className={`${axis} shrink-0`}>-100 – 0 dB</span>
                    </div>
                </div>
            )}
        </div>
    );
};

export default SpectrogramCard;
