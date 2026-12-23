import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
// Why a portal: three of the four positions are pinned to the window, and the visualizer shell puts
// transforms and filters on the ancestors between here and the viewport. A fixed-position element
// inside those would be positioned against the ancestor, not the window. The portal target is the
// app shell root rather than <body>: the fixed shell is itself a stacking context, so a body-level
// canvas (even at a modest z-index) paints above every panel inside the shell. Staying inside the
// shell keeps the strip on the player's overlay level and below dialogs/sheets.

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
/** The dot is sized from the bar it rides: a dot as wide as its bar reads as the bar's tip. */
const PEAK_RADIUS_RATIO = 0.42;
const PEAK_RADIUS_MIN_PX = 2.4;
const PEAK_RADIUS_MAX_PX = 4.2;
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
    /** Room reserved above the bars for a dot that flies past the tallest bar. */
    headroom: number;
    /** Radius of the peak dot, in px; 0 when this placement has no dots. */
    peakRadius: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** One bar's width, from the strip's span and the bar count the geometry chose. */
const barUnit = (span: number, count: number) => span / (count + (count - 1) * BAR_GAP_RATIO);

/** The centre strip's bar density: the one the first version had. */
const centerCount = (width: number) => clamp(Math.round(width / CENTER_PITCH_PX), 24, 72);

/** Radius of a centre-strip dot: a shade under half a bar, so neighbouring dots never touch. */
const centerPeakRadius = (width: number) => clamp(
    barUnit(width, centerCount(width)) * PEAK_RADIUS_RATIO,
    PEAK_RADIUS_MIN_PX,
    PEAK_RADIUS_MAX_PX,
);

/** Reserved above the bars so a kicked dot, halo included, is never cut by the canvas edge. */
const peakHeadroom = (peakRadius: number) => Math.ceil(peakRadius * 1.6 + 4);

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
        // The canvas reaches a little higher than the bars: that band is where a kicked dot flies.
        const height = CENTER_LENGTH_PX + peakHeadroom(centerPeakRadius(width));
        return {
            left: Math.round((viewportWidth - width) / 2),
            top: Math.round(rect.top - CENTER_GAP_PX - height),
            width,
            height,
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
        const peakRadius = centerPeakRadius(box.width);
        const headroom = peakHeadroom(peakRadius);
        return {
            grow: 'up',
            count: centerCount(box.width),
            span: box.width,
            // The dots own the top band; the bars keep exactly the depth they had before.
            length: box.height - headroom,
            headroom,
            peakRadius,
        };
    }
    if (position === 'top') {
        return {
            grow: 'down',
            count: clamp(Math.round(box.width / EDGE_PITCH_PX), EDGE_BAR_MIN, EDGE_BAR_MAX),
            span: box.width,
            length: box.height,
            headroom: 0,
            peakRadius: 0,
        };
    }
    return {
        grow: position === 'left' ? 'right' : 'left',
        count: clamp(Math.round(box.height / EDGE_PITCH_PX), EDGE_BAR_MIN, EDGE_BAR_MAX),
        span: box.height,
        length: box.width,
        headroom: 0,
        peakRadius: 0,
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
const buildPeakGlow = (color: string, pixelRatio: number, peakRadius: number): HTMLCanvasElement => {
    const radius = peakRadius + 5;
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
    const [portalLayer, setPortalLayer] = useState<HTMLElement | 'pending'>('pending');

    useLayoutEffect(() => {
        if (portalLayer !== 'pending') return;
        // Resolved after commit: on the app's first render the shell root is not in the DOM yet.
        setPortalLayer(document.querySelector<HTMLElement>('[data-app-shell-root]') ?? document.body);
    }, [portalLayer]);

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
    }, [enabled, position, anchorRef, canvasRef, portalLayer]);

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
            const { grow, length, headroom } = next;
            // 'up': quiet end at the baseline, loud end at the top of the bar band (not the canvas top).
            const gradient = grow === 'up'
                ? context.createLinearGradient(0, length + headroom, 0, headroom)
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
            const { grow, length, span, count, headroom, peakRadius } = geometry;
            const baseline = length + headroom;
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
                    context.roundRect(cross, baseline - barLength, unit, barLength, radius);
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
                // The dot may fly above the bars, never above the canvas edge.
                const ceiling = length + headroom - peakRadius - 1;
                if (peaks[index] > ceiling) {
                    peaks[index] = ceiling;
                    peakVelocity[index] = Math.min(peakVelocity[index], 0);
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
                        glow = buildPeakGlow(color, pixelRatio, peakRadius);
                        glows.set(color, glow);
                    }
                    const centerX = cross + unit / 2;
                    const centerY = baseline - peaks[index];
                    // A dot that was just kicked glows wider and brighter, then settles back - the
                    // "dynamic light effect" the flat sprite lacked.
                    const kick = clamp(Math.abs(peakVelocity[index]) / 1100, 0, 1);
                    const glowScale = 1 + kick * 0.85;
                    const glowSize = (peakRadius + 5) * 2 * glowScale;
                    context.globalAlpha = 0.55 + kick * 0.45;
                    context.drawImage(glow, centerX - glowSize / 2, centerY - glowSize / 2, glowSize, glowSize);
                    context.globalAlpha = 1;
                    // Crisp core on top of the halo: without it the dot reads as a smudge.
                    context.fillStyle = color;
                    context.beginPath();
                    context.arc(centerX, centerY, peakRadius * 0.8, 0, Math.PI * 2);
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
        // The anchor (the subtitle text block) can be missing when this effect first runs — a song
        // switch clears the overlay's rows while the new lyrics load or before their first line.
        // Never bail out on that: the rAF loop keeps polling syncBox for 'center', so the strip
        // appears as soon as the text block mounts, even if nothing re-runs this effect.
        syncBox();

        if (staticMode) {
            let staticFrame = 0;
            const drawWhenAnchored = () => {
                if (disposed) return;
                if (!syncBox()) {
                    staticFrame = window.requestAnimationFrame(drawWhenAnchored);
                    return;
                }
                drawFrame(performance.now(), true);
            };
            drawWhenAnchored();
            return () => {
                disposed = true;
                window.cancelAnimationFrame(staticFrame);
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
    }, [position, style, staticMode, theme, enabled, anchorRef, portalLayer]);

    if (position === 'off' || !enabled || typeof document === 'undefined' || portalLayer === 'pending') return null;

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
        portalLayer,
    );
};

export default SubtitleSpectrumBars;
