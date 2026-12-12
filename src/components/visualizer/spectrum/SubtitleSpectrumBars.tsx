import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { Theme } from '../../../types';
import { bands as bandSignal } from '../../../stores/motionSignals';
import { useThemeSettingsStore } from '../../../stores/useThemeSettingsStore';
import { useTypographySettingsStore } from '../../../stores/useTypographySettingsStore';
import { colorWithAlpha, mixColors, parseColorChannels } from '../colorMix';
import { createVisualizerFrameGate } from '../frameBudget';
import type { SubtitleSpectrumPosition } from '../../../utils/lyrics/subtitleSpectrum';

// src/components/visualizer/spectrum/SubtitleSpectrumBars.tsx
// The spectrum strip that rides with the bottom subtitle: a band of bars fed by the same 64 log bands
// the "this song" chart draws (`bands` on the motion signals; filled on both the <audio> and the
// HiFi route), drawn on a canvas of its own.
//
// Four places it can sit:
//   top    - baseline on the window's top edge, bars hang down, full window width;
//   left   - baseline on the window's left edge, bars point right, full window height;
//   right  - mirrored: baseline on the right edge, bars point left;
//   center - the original strip: just above the first subtitle line, peak dots included.
// The three edge strips are pure decoration that reads as a frame edge; only 'center' keeps the
// bouncing peak dots, so the edges stay quiet.
//
// Why a canvas of its own instead of a styled div per bar: the bars move every frame. Driving 64-192
// elements through React (or through layout) at 60 fps is exactly the "逐帧值不进 React state" rule
// this repository forbids. The strip reads the MotionValue directly and never re-renders while a song
// plays - its box is written straight onto the canvas element, so a line change costs no render.
//
// Why a portal to <body>: three of the four positions are pinned to the window, and the visualizer
// shell puts transforms and filters on the ancestors between here and the viewport. A fixed-position
// element inside those would be positioned against the ancestor, not the window. The portal also
// keeps the strip out of the visualizer's stacking/compositing layers, so it cannot change how the
// subtitle's glow blends.

/** Window-edge strips: how far a bar can grow into the picture. */
const EDGE_LENGTH_PX = 72;
/** 'center': the strip above the first subtitle line, unchanged in size from the first version. */
const CENTER_LENGTH_PX = 96;
const CENTER_GAP_PX = 12;
const CENTER_WIDTH_VIEWPORT_RATIO = 0.55;
const CENTER_WIDTH_MIN_PX = 320;
const CENTER_WIDTH_MAX_PX = 760;
/** 'center' keeps the bar density it always had; the window edges ask for many more bars. */
const CENTER_PITCH_PX = 9;
const EDGE_PITCH_PX = 5;
const EDGE_BAR_MIN = 64;
const EDGE_BAR_MAX = 192;
const BAR_GAP_RATIO = 0.34;
/** Device pixel ratio cap: the strip is small and soft, 4K at dpr 3 is a waste of fill rate. */
const MAX_PIXEL_RATIO = 2;
/** Gravity for the peak dots, in px/s² (negative = falling back towards the bar tip). */
const PEAK_GRAVITY = -900;
const PEAK_MAX_RISE_SPEED = 1600;
const PEAK_RADIUS_PX = 1.7;
/** Per-frame attack/release of the bar envelope, expressed at 60 fps and scaled by dt. */
const ATTACK_RATE = 0.55;
const RELEASE_RATE = 0.20;
const FRAME_REFERENCE_HZ = 60;
/** Above the player's own sprite/glow layers, below the dialogs. */
const STRIP_Z_INDEX = 21;

type Grow = 'up' | 'down' | 'left' | 'right';

interface StripBox {
    left: number;
    top: number;
    width: number;
    height: number;
}

interface Geometry {
    grow: Grow;
    count: number;
    span: number;
    length: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * Where the strip's canvas sits, in viewport px. 'center' needs the subtitle text block's top edge;
 * the other three pin themselves to the window, whatever the visualizer shell does inside it.
 */
const resolveBox = (
    position: Exclude<SubtitleSpectrumPosition, 'off'>,
    anchor: HTMLElement | null,
    viewportWidth: number,
    viewportHeight: number,
): StripBox | null => {
    if (position === 'center') {
        if (!anchor) return null;
        const rect = anchor.getBoundingClientRect();
        if (rect.width < 24) return null;
        const width = Math.round(clamp(viewportWidth * CENTER_WIDTH_VIEWPORT_RATIO, CENTER_WIDTH_MIN_PX, CENTER_WIDTH_MAX_PX));
        return {
            left: Math.round((viewportWidth - width) / 2),
            top: Math.round(rect.top - CENTER_GAP_PX - CENTER_LENGTH_PX),
            width,
            height: CENTER_LENGTH_PX,
        };
    }
    if (position === 'top') return { left: 0, top: 0, width: viewportWidth, height: EDGE_LENGTH_PX };
    if (position === 'left') return { left: 0, top: 0, width: EDGE_LENGTH_PX, height: viewportHeight };
    return { left: viewportWidth - EDGE_LENGTH_PX, top: 0, width: EDGE_LENGTH_PX, height: viewportHeight };
};

const sameBox = (a: StripBox | null, b: StripBox | null): boolean => (
    a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height)
);

/** Bars, their growth direction and the box sizes the drawing pass needs, all in CSS px. */
const resolveGeometry = (position: Exclude<SubtitleSpectrumPosition, 'off'>, box: StripBox): Geometry => {
    if (position === 'center') {
        return {
            grow: 'up',
            count: clamp(Math.round(box.width / CENTER_PITCH_PX), 24, 72),
            span: box.width,
            length: box.height,
        };
    }
    if (position === 'top') {
        return {
            grow: 'down',
            count: clamp(Math.round(box.width / EDGE_PITCH_PX), EDGE_BAR_MIN, EDGE_BAR_MAX),
            span: box.width,
            length: box.height,
        };
    }
    return {
        grow: position === 'left' ? 'right' : 'left',
        count: clamp(Math.round(box.height / EDGE_PITCH_PX), EDGE_BAR_MIN, EDGE_BAR_MAX),
        span: box.height,
        length: box.width,
    };
};

/** Four-stop blue → green → yellow → red, sampled along the bar-growth axis (not across the bars).
 *  Green starts at 30 % and yellow at 62 % on purpose: with music landing around 50-75 % of the way,
 *  an even split would leave the strip blue-green forever and only a clipped bass drum would ever go red. */
const SPECTRUM_STOPS: Array<[number, [number, number, number]]> = [
    [0, [0, 80, 255]],
    [0.30, [0, 200, 0]],
    [0.62, [255, 230, 0]],
    [0.92, [255, 0, 0]],
];

const spectrumColorAt = (fraction: number): [number, number, number] => {
    const position = clamp(fraction, 0, 1);
    for (let index = 1; index < SPECTRUM_STOPS.length; index += 1) {
        const [stopAt, stopColor] = SPECTRUM_STOPS[index];
        if (position <= stopAt) {
            const [previousAt, previousColor] = SPECTRUM_STOPS[index - 1];
            const span = stopAt - previousAt;
            const t = span <= 0 ? 0 : (position - previousAt) / span;
            return [
                previousColor[0] + (stopColor[0] - previousColor[0]) * t,
                previousColor[1] + (stopColor[1] - previousColor[1]) * t,
                previousColor[2] + (stopColor[2] - previousColor[2]) * t,
            ];
        }
    }
    return SPECTRUM_STOPS[SPECTRUM_STOPS.length - 1][1];
};

const relativeLuminance = (channels: { r: number; g: number; b: number }) => {
    const linear = [channels.r, channels.g, channels.b].map(value => {
        const normalized = value / 255;
        return normalized <= 0.03928 ? normalized / 12.92 : Math.pow((normalized + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};

/** The accent colour, pushed towards white when it would disappear against the subtitle's own glass. */
const resolveAccentColor = (theme: Theme): string => {
    const accent = parseColorChannels(theme.accentColor);
    const background = parseColorChannels(theme.backgroundColor);
    if (!accent) return '#ffffff';
    const contrast = background ? Math.abs(relativeLuminance(accent) - relativeLuminance(background)) : 1;
    return contrast < 0.18 ? mixColors(theme.accentColor, '#ffffff', 0.6) : theme.accentColor;
};

/** The soft halo behind a peak dot: one sprite per colour, pre-rendered once per strip. */
const buildPeakGlow = (color: string, pixelRatio: number): HTMLCanvasElement => {
    const radius = PEAK_RADIUS_PX + 5;
    const size = Math.ceil(radius * 2 * pixelRatio);
    const sprite = document.createElement('canvas');
    sprite.width = size;
    sprite.height = size;
    const context = sprite.getContext('2d');
    if (context) {
        const center = size / 2;
        const gradient = context.createRadialGradient(center, center, 0, center, center, center);
        gradient.addColorStop(0, colorWithAlpha(color, 0.62));
        gradient.addColorStop(0.28, colorWithAlpha(color, 0.34));
        gradient.addColorStop(0.62, colorWithAlpha(color, 0.12));
        gradient.addColorStop(1, colorWithAlpha(color, 0));
        context.fillStyle = gradient;
        context.fillRect(0, 0, size, size);
    }
    return sprite;
};

interface SubtitleSpectrumBarsProps {
    theme: Theme;
    /** The subtitle text block; 'center' sits just above its top edge. */
    anchorRef?: React.RefObject<HTMLElement | null>;
    /** False in previews and OBS: the strip is window-anchored, so it only belongs on the player page. */
    enabled?: boolean;
    /** Follows the subtitle's own fade (the overlay animates its opacity). */
    opacity?: number;
}

/**
 * Draws nothing and portals nothing when the strip is off, so the overlay's tree stays as it was.
 * Everything else is read straight from the stores: the overlay is rendered by many visualizer
 * hosts and none of them should have to know this exists.
 */
const SubtitleSpectrumBars: React.FC<SubtitleSpectrumBarsProps> = ({
    theme,
    anchorRef,
    enabled = true,
    opacity = 1,
}) => {
    const position = useTypographySettingsStore(state => state.subtitleSpectrumPosition);
    const style = useTypographySettingsStore(state => state.subtitleSpectrumStyle);
    const staticMode = useThemeSettingsStore(state => state.staticMode);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const boxRef = useRef<StripBox | null>(null);

    /** Writes the box onto the element; 'center' follows the text block, so this runs per line change. */
    const applyBox = (next: StripBox | null) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        if (!next) {
            canvas.style.visibility = 'hidden';
            return;
        }
        canvas.style.visibility = 'visible';
        canvas.style.left = `${next.left}px`;
        canvas.style.top = `${next.top}px`;
        canvas.style.width = `${next.width}px`;
        canvas.style.height = `${next.height}px`;
    };

    // First placement happens before paint, so no frame is ever drawn at the top-left corner.
    useLayoutEffect(() => {
        if (!enabled || position === 'off') return;
        const next = resolveBox(position, anchorRef?.current ?? null, window.innerWidth, window.innerHeight);
        boxRef.current = next;
        applyBox(next);
    }, [enabled, position, anchorRef, canvasRef]);

    useEffect(() => {
        if (position === 'off' || !enabled) return undefined;
        const canvas = canvasRef.current;
        if (!canvas) return undefined;
        const context = canvas.getContext('2d');
        if (!context) return undefined;

        let frameId = 0;
        let disposed = false;
        let geometry: Geometry | null = null;
        let cssWidth = 0;
        let cssHeight = 0;
        let pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
        let envelope = new Float32Array(0);
        let peaks = new Float32Array(0);
        let peakVelocity = new Float32Array(0);
        let lastLengths = new Float32Array(0);
        let glows = new Map<string, HTMLCanvasElement>();
        const gate = createVisualizerFrameGate();
        let lastFrameMs = 0;

        const accentColor = resolveAccentColor(theme);

        const resetBuffers = (count: number) => {
            envelope = new Float32Array(count);
            peaks = new Float32Array(count);
            peakVelocity = new Float32Array(count);
            lastLengths = new Float32Array(count);
            glows = new Map();
        };

        /** Re-reads the box and re-sizes the canvas only when its size actually changed. */
        const syncBox = (): boolean => {
            const next = resolveBox(position, anchorRef?.current ?? null, window.innerWidth, window.innerHeight);
            if (!sameBox(boxRef.current, next)) {
                boxRef.current = next;
                applyBox(next);
            }
            if (!next) return false;
            const nextGeometry = resolveGeometry(position, next);
            const resized = next.width !== cssWidth || next.height !== cssHeight;
            const rebiased = !geometry || geometry.count !== nextGeometry.count;
            geometry = nextGeometry;
            if (!resized && !rebiased) return true;
            cssWidth = next.width;
            cssHeight = next.height;
            pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
            canvas.width = Math.max(1, Math.floor(cssWidth * pixelRatio));
            canvas.height = Math.max(1, Math.floor(cssHeight * pixelRatio));
            context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
            if (rebiased) resetBuffers(nextGeometry.count);
            return true;
        };

        /** The shaped level of one bar, 0..1: the raw band is noise-floored, compressed and tilted.
         *  Musical content sits around -60..-40 dBFS, i.e. bytes 145-220; a 2.2 exponent (the first
         *  version) turned that into 0.1-0.25 and the strip never grew past a third of its depth. */
        const shapedLevel = (raw: number, normalizedIndex: number) => {
            const noiseFloor = 12 + (1 - normalizedIndex) * 10;
            const clean = clamp((raw - noiseFloor) / (255 - noiseFloor), 0, 1);
            const power = 1.12 + (1 - normalizedIndex) * 0.22;
            const tilt = 0.74 + normalizedIndex * 0.26;
            return clamp(Math.pow(clean, power) * tilt * 1.22, 0, 1);
        };

        /** The rainbow runs along the bar-growth axis: quiet bars are blue, loud bars end in red. */
        const buildValueGradient = (next: Geometry): CanvasGradient => {
            const { grow, length } = next;
            const gradient = grow === 'up'
                ? context.createLinearGradient(0, length, 0, 0)
                : grow === 'down'
                    ? context.createLinearGradient(0, 0, 0, length)
                    : grow === 'right'
                        ? context.createLinearGradient(0, 0, length, 0)
                        : context.createLinearGradient(length, 0, 0, 0);
            for (const [at, [r, g, b]] of SPECTRUM_STOPS) {
                gradient.addColorStop(at, `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, 0.95)`);
            }
            return gradient;
        };

        const drawFrame = (nowMs: number, staticFrame = false) => {
            if (!geometry) return;
            const deltaSeconds = lastFrameMs === 0 ? 1 / FRAME_REFERENCE_HZ : clamp((nowMs - lastFrameMs) / 1000, 0, 0.05);
            lastFrameMs = nowMs;
            const data = bandSignal.get();
            const hasBands = data.length >= 64;
            context.clearRect(0, 0, cssWidth, cssHeight);

            const attack = 1 - Math.pow(1 - ATTACK_RATE, deltaSeconds * FRAME_REFERENCE_HZ);
            const release = 1 - Math.pow(1 - RELEASE_RATE, deltaSeconds * FRAME_REFERENCE_HZ);
            const { grow, length, span, count } = geometry;
            const verticalStack = grow === 'up' || grow === 'down';
            const unit = span / (count + (count - 1) * BAR_GAP_RATIO);
            const gap = unit * BAR_GAP_RATIO;
            const solidColor = style === 'mono'
                ? 'rgba(255, 255, 255, 0.92)'
                : style === 'accent' ? colorWithAlpha(accentColor, 0.9) : null;
            const fill: string | CanvasGradient = solidColor ?? buildValueGradient(geometry);
            const dotColor = (fraction: number) => {
                if (solidColor) return solidColor;
                const [r, g, b] = spectrumColorAt(fraction);
                return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, 0.95)`;
            };

            for (let index = 0; index < count; index += 1) {
                const normalizedIndex = count <= 1 ? 0 : index / (count - 1);
                // The window edges show more bars than there are bands: interpolate between neighbours.
                const bandPosition = normalizedIndex * 63;
                const lower = Math.floor(bandPosition);
                const upper = Math.min(63, lower + 1);
                const mix = bandPosition - lower;
                const raw = hasBands
                    ? (data as Uint8Array)[lower] * (1 - mix) + ((data as Uint8Array)[upper] ?? 0) * mix
                    : 0;
                const target = staticFrame
                    ? 0.18 + 0.62 * Math.abs(Math.sin(index * 0.42))
                    : shapedLevel(raw, normalizedIndex);
                envelope[index] += (target - envelope[index]) * (target > envelope[index] ? attack : release);

                const barLength = Math.max(1.5, envelope[index] * length);
                const cross = index * (unit + gap);
                const radius = Math.min(unit, barLength) / 2;
                context.fillStyle = fill;
                context.beginPath();
                if (grow === 'up') {
                    context.roundRect(cross, length - barLength, unit, barLength, radius);
                } else if (grow === 'down') {
                    context.roundRect(cross, 0, unit, barLength, radius);
                } else if (grow === 'right') {
                    context.roundRect(0, cross, barLength, unit, radius);
                } else {
                    context.roundRect(length - barLength, cross, barLength, unit, radius);
                }
                context.fill();

                // Peak dot: only the 'center' strip has them - the window edges stay quiet.
                if (!verticalStack || grow !== 'up') continue;
                const previousLength = lastLengths[index];
                const riseSpeed = (barLength - previousLength) / Math.max(deltaSeconds, 1 / 240);
                if (barLength > peaks[index]) {
                    peaks[index] = barLength;
                    peakVelocity[index] = Math.max(peakVelocity[index], Math.min(riseSpeed * 1.15, PEAK_MAX_RISE_SPEED));
                } else if (!staticFrame) {
                    peakVelocity[index] += PEAK_GRAVITY * deltaSeconds;
                    peaks[index] += peakVelocity[index] * deltaSeconds;
                    if (peaks[index] < barLength) {
                        peaks[index] = barLength;
                        peakVelocity[index] = 0;
                    }
                }
                lastLengths[index] = barLength;

                if (peaks[index] > 1.5) {
                    // Colour follows the height with a gamma so the middle of the strip reaches yellow
                    // instead of hugging blue-green: a dot at half depth reads green-yellow, not teal.
                    const fraction = length <= 0 ? 0 : Math.pow(clamp(peaks[index] / length, 0, 1), 0.72);
                    // The glow sprite is cached per colour string, so quantise the fraction: a continuous
                    // value would mint a new sprite (a new canvas) almost every frame, for every dot.
                    const color = dotColor(Math.round(fraction * 24) / 24);
                    let glow = glows.get(color);
                    if (!glow) {
                        glow = buildPeakGlow(color, pixelRatio);
                        glows.set(color, glow);
                    }
                    const centerX = cross + unit / 2;
                    const centerY = length - peaks[index];
                    // A dot that was just kicked glows wider and brighter, then settles back - the
                    // "dynamic light effect" the flat sprite lacked.
                    const kick = clamp(Math.abs(peakVelocity[index]) / 1100, 0, 1);
                    const glowScale = 1 + kick * 0.85;
                    const glowSize = (PEAK_RADIUS_PX + 5) * 2 * glowScale;
                    context.globalAlpha = 0.55 + kick * 0.45;
                    context.drawImage(glow, centerX - glowSize / 2, centerY - glowSize / 2, glowSize, glowSize);
                    context.globalAlpha = 1;
                    // Crisp core on top of the halo: without it the dot reads as a smudge.
                    context.fillStyle = color;
                    context.beginPath();
                    context.arc(centerX, centerY, PEAK_RADIUS_PX * 0.72, 0, Math.PI * 2);
                    context.fill();
                }
            }
        };

        const loop = (nowMs: number) => {
            if (disposed) return;
            frameId = window.requestAnimationFrame(loop);
            if (document.visibilityState === 'hidden') return;
            if (!gate.shouldDraw(nowMs)) return;
            // 'center' follows the text block: a new line moves it, so re-read the box each drawn frame.
            if (position === 'center' && !syncBox()) return;
            drawFrame(nowMs);
        };

        const onResize = () => {
            syncBox();
            drawFrame(performance.now(), staticMode);
        };

        window.addEventListener('resize', onResize);
        if (!syncBox()) {
            return () => window.removeEventListener('resize', onResize);
        }

        if (staticMode) {
            drawFrame(performance.now(), true);
            return () => {
                disposed = true;
                gate.dispose();
                window.removeEventListener('resize', onResize);
            };
        }

        frameId = window.requestAnimationFrame(loop);

        return () => {
            disposed = true;
            window.cancelAnimationFrame(frameId);
            gate.dispose();
            window.removeEventListener('resize', onResize);
        };
    }, [position, style, staticMode, theme, enabled, anchorRef]);

    if (position === 'off' || !enabled || typeof document === 'undefined') return null;

    return createPortal(
        <canvas
            ref={canvasRef}
            aria-hidden="true"
            data-subtitle-spectrum={position}
            className="pointer-events-none"
            style={{
                position: 'fixed',
                left: 0,
                top: 0,
                width: 0,
                height: 0,
                zIndex: STRIP_Z_INDEX,
                opacity,
                visibility: 'hidden',
                transition: 'opacity 0.24s ease-out',
            }}
        />,
        document.body,
    );
};

export default SubtitleSpectrumBars;
