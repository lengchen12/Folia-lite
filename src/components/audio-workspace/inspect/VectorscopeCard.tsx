import React from 'react';
import { useTranslation } from 'react-i18next';
import { readCanvasPixelCap } from '../../visualizer/renderQuality/useCanvasPixelCap';
import {
    GONIOMETER_SIZE,
    stereoStatsOf,
    gonioCell,
    gonioCoordinates,
    type InspectVisuals,
} from '../../../services/analysis/inspectVisuals';
import { readLiveStereo, STEREO_TAP_FFT_SIZE } from '../../../services/analysis/stereoTap';
import type { InspectVisualsState } from './useInspectVisuals';

// src/components/audio-workspace/inspect/VectorscopeCard.tsx
// 「看这首」的立体声相位：Web 路由正在播放时画实时 2048 点（播放中 20 fps，暂停保留最后一帧并标注），
// 其余情况（HiFi 路由、停顿且无实时数据）回退到整曲分析结果。单声道只说明事实，不画假的左右分布。
//
// Offline: services/analysis/inspectVisuals.ts draws the 96 × 96 density grid, correlation r and
// the side/mid balance. Live: services/analysis/stereoTap.ts exposes the two analyser nodes that
// playbackGraph.ts wires after the fade node; `readLiveStereo` returns false when there is no tap
// (HiFi route / no Web graph yet), and the card simply shows the offline result.

const SCOPES_HEIGHT = 168;
const REDRAW_MS = 1000 / 20;
const STATS_UPDATE_MS = 250;
const LIVE_DECAY_MS = 90;

type LiveMode = 'off' | 'live' | 'paused' | 'fallback';

export interface VectorscopeCardProps {
    state: InspectVisualsState;
    active: boolean;
    isDaylight: boolean;
    /** 当前曲的分析键；变化时清空实时帧与读数。 */
    analysisKey: string | null;
    /** 当前播放路线：'web' 才有实时 tap，HiFi 与外部播放回退整曲离线视图。 */
    route: 'web' | 'hifi' | 'external';
    playing: boolean;
}

const drawGrid = (
    canvas: HTMLCanvasElement,
    getCell: (x: number, y: number) => number,
    isDaylight: boolean,
): void => {
    const context = canvas.getContext('2d');
    if (!context) return;
    const ratio = Math.min(window.devicePixelRatio || 1, readCanvasPixelCap());
    const cssWidth = Math.max(1, canvas.clientWidth);
    const cssHeight = SCOPES_HEIGHT;
    const width = Math.max(1, Math.round(cssWidth * ratio));
    const height = Math.max(1, Math.round(cssHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
    }
    context.clearRect(0, 0, width, height);

    const side = Math.min(width, height) * 0.86;
    const left = (width - side) / 2;
    const top = (height - side) / 2;
    const cell = side / GONIOMETER_SIZE;
    const centerX = left + side / 2;
    const centerY = top + side / 2;
    const grid = isDaylight ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.14)';
    const axis = isDaylight ? 'rgba(0,0,0,0.34)' : 'rgba(255,255,255,0.32)';

    // 外框 + 中心十字 + 两条对角（L=0 / R=0 的硬声像边界）。
    context.strokeStyle = grid;
    context.lineWidth = Math.max(1, ratio * 0.75);
    context.strokeRect(left, top, side, side);
    context.beginPath();
    context.moveTo(centerX, top);
    context.lineTo(centerX, top + side);
    context.moveTo(left, centerY);
    context.lineTo(left + side, centerY);
    context.stroke();
    context.strokeStyle = axis;
    context.beginPath();
    context.moveTo(left, top + side);
    context.lineTo(left + side, top);
    context.moveTo(left, top);
    context.lineTo(left + side, top + side);
    context.stroke();

    const red = isDaylight ? 37 : 147;
    const green = isDaylight ? 99 : 197;
    const blue = isDaylight ? 235 : 253;
    for (let y = 0; y < GONIOMETER_SIZE; y += 1) {
        for (let x = 0; x < GONIOMETER_SIZE; x += 1) {
            const density = getCell(x, y);
            if (density <= 0) continue;
            const alpha = Math.max(0.06, Math.min(0.95, density));
            context.fillStyle = `rgba(${red},${green},${blue},${alpha.toFixed(3)})`;
            context.fillRect(left + x * cell, top + y * cell, Math.ceil(cell) + 0.5, Math.ceil(cell) + 0.5);
        }
    }
};

const formatCorrelation = (value: number): string => {
    if (!Number.isFinite(value)) return '—';
    return value.toFixed(2);
};

const formatSideMid = (value: number | null): string => {
    if (value === null || !Number.isFinite(value)) return '—';
    if (value === 0) return '0.0 dB';
    return `${value > 0 ? '+' : ''}${value.toFixed(1)} dB`;
};

export const VectorscopeCard: React.FC<VectorscopeCardProps> = ({ state, active, isDaylight, analysisKey, route, playing }) => {
    const { t } = useTranslation();
    const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
    const daylightRef = React.useRef(isDaylight);
    daylightRef.current = isDaylight;
    const modeRef = React.useRef<LiveMode>('off');
    const [mode, setMode] = React.useState<LiveMode>('off');
    const [liveStats, setLiveStats] = React.useState<{ correlation: number; sideToMidDb: number | null } | null>(null);
    const hasFrameRef = React.useRef(false);
    const gridRef = React.useRef<Float32Array | null>(null);
    const scratchRef = React.useRef<{ left: Float32Array; right: Float32Array } | null>(null);
    const visualsRef = React.useRef<InspectVisuals | null>(null);
    visualsRef.current = state.visuals;
    const lastDrawRef = React.useRef(0);
    const lastStatsRef = React.useRef(0);

    const applyMode = (next: LiveMode) => {
        if (modeRef.current === next) return;
        modeRef.current = next;
        setMode(next);
    };

    // 切歌 / 失去激活：清空实时帧与读数。
    React.useEffect(() => {
        hasFrameRef.current = false;
        gridRef.current = null;
        setLiveStats(null);
        applyMode('off');
    }, [analysisKey, active]);

    // Web 路由实时：播放中每 50 ms 读一次，20 fps 重画。
    React.useEffect(() => {
        if (!active || route !== 'web' || !playing) return;
        let frame = 0;
        const tick = (now: number) => {
            if (modeRef.current === 'fallback') {
                frame = 0;
                return;
            }
            frame = requestAnimationFrame(tick);
            if (now - lastDrawRef.current < REDRAW_MS) return;
            lastDrawRef.current = now;
            const canvas = canvasRef.current;
            if (!canvas) return;
            if (!scratchRef.current) {
                scratchRef.current = {
                    left: new Float32Array(STEREO_TAP_FFT_SIZE),
                    right: new Float32Array(STEREO_TAP_FFT_SIZE),
                };
            }
            const { left, right } = scratchRef.current;
            if (!readLiveStereo(left, right)) {
                applyMode('fallback');
                return;
            }
            if (!gridRef.current) gridRef.current = new Float32Array(GONIOMETER_SIZE * GONIOMETER_SIZE);
            const grid = gridRef.current;
            const decay = Math.exp(-REDRAW_MS / LIVE_DECAY_MS);
            let max = 0;
            for (let index = 0; index < grid.length; index += 1) {
                grid[index] *= decay;
                if (grid[index] > max) max = grid[index];
            }
            const points = STEREO_TAP_FFT_SIZE;
            // 点数多于像素时不必每个都记；隔一个取一个仍然覆盖整段时间。
            const stride = 2;
            for (let index = 0; index < points; index += stride) {
                const { u, v } = gonioCoordinates(left[index], right[index]);
                const cell = gonioCell(u, v);
                const at = cell.y * GONIOMETER_SIZE + cell.x;
                grid[at] += 1;
                if (grid[at] > max) max = grid[at];
            }
            const normalization = max > 0 ? max : 1;
            drawGrid(canvas, (x, y) => {
                const value = grid[y * GONIOMETER_SIZE + x] / normalization;
                // 平方根压缩：稀疏的外圈点也看得见。
                return Math.sqrt(Math.max(0, value));
            }, daylightRef.current);
            hasFrameRef.current = true;
            applyMode('live');
            if (now - lastStatsRef.current >= STATS_UPDATE_MS) {
                lastStatsRef.current = now;
                setLiveStats(stereoStatsOf(left, right));
            }
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [active, route, playing, analysisKey]);

    // 暂停：保留最后一帧并标注，不继续读。
    React.useEffect(() => {
        if (route !== 'web') {
            applyMode('off');
            return;
        }
        if (!playing && hasFrameRef.current) applyMode('paused');
    }, [route, playing]);

    // 离线 / 回退：根据整曲分析结果重画密度图；画布尺寸变化后重画，避免位图被拉伸。
    React.useEffect(() => {
        if (mode !== 'off' && mode !== 'fallback') return undefined;
        const canvas = canvasRef.current;
        if (!canvas) return undefined;
        const visuals = state.visuals;
        if (!visuals || !visuals.stereo) return undefined;
        const gonio = visuals.gonio;
        const redraw = () => drawGrid(canvas, (x, y) => gonio[y * GONIOMETER_SIZE + x] / 255, daylightRef.current);
        redraw();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(redraw);
        observer.observe(canvas);
        return () => observer.disconnect();
    }, [mode, state.visuals, isDaylight]);

    const card = 'rounded-xl bg-[var(--st-fill)] px-3 py-3';
    const title = 'text-[13px] leading-[18px] text-[color:var(--st-t1)]';
    const hint = 'text-[11px] leading-4 text-[color:var(--st-t3)]';

    const live = mode === 'live' || mode === 'paused';
    const stats = live && liveStats ? liveStats : state.visuals?.stereo ? state.visuals : null;
    const showMono = !live && state.visuals !== null && !state.visuals.stereo;
    const modeLabel =
        mode === 'live'
            ? t('audioWorkspace.inspectVectorscopeLive')
            : mode === 'paused'
                ? t('audioWorkspace.inspectVectorscopePaused')
                : t('audioWorkspace.inspectVectorscopeStatic');

    return (
        <div className={card} data-audio-workspace-vectorscope="">
            <div className="flex items-start justify-between gap-3">
                <span className={title}>{t('audioWorkspace.inspectVectorscopeTitle')}</span>
                <span className={hint} data-inspect-vectorscope-mode={mode}>
                    {modeLabel}
                </span>
            </div>
            {showMono ? (
                <span className={`mt-2 block ${hint}`} data-inspect-vectorscope-mono="">
                    {t('audioWorkspace.inspectVectorscopeMono')}
                </span>
            ) : (
                <>
                    <div className="mt-2">
                        <canvas
                            ref={canvasRef}
                            className="w-full"
                            style={{ height: SCOPES_HEIGHT }}
                            data-audio-workspace-vectorscope-canvas=""
                        />
                    </div>
                    {stats && (
                        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                            <span className={hint} data-inspect-vectorscope-correlation="">
                                {t('audioWorkspace.inspectVectorscopeCorrelation', { value: formatCorrelation(stats.correlation) })}
                            </span>
                            <span className={hint} data-inspect-vectorscope-side-mid="">
                                {t('audioWorkspace.inspectVectorscopeSideMid', { value: formatSideMid(stats.sideToMidDb) })}
                            </span>
                        </div>
                    )}
                    {(mode === 'off' || mode === 'fallback') && !state.visuals && (
                        <span className={`mt-1 block ${hint}`} data-inspect-vectorscope-hint="">
                            {t('audioWorkspace.inspectWaveformHint')}
                        </span>
                    )}
                </>
            )}
        </div>
    );
};

export default VectorscopeCard;
