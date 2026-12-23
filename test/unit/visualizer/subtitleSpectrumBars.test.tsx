// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SubtitleSpectrumBars from '@/components/visualizer/spectrum/SubtitleSpectrumBars';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import type { SubtitleSpectrumPosition } from '@/utils/lyrics/subtitleSpectrum';
import type { Theme } from '@/types';

// test/unit/visualizer/subtitleSpectrumBars.test.tsx
// The strip is a canvas, so what can be checked without pixels is the part that decides whether it
// exists at all and where it sits: off draws nothing, the three edge positions pin themselves to the
// window (fixed, at that edge, full span, no dots), and center hangs above the subtitle text block.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const theme = { accentColor: '#3b82f6', backgroundColor: '#000000' } as unknown as Theme;

let container: HTMLDivElement;
let root: Root;

const renderAt = (
    position: SubtitleSpectrumPosition,
    options: { anchorRef?: React.RefObject<HTMLElement | null>; enabled?: boolean } = {},
) => {
    useTypographySettingsStore.setState({ subtitleSpectrumPosition: position });
    act(() => {
        root.render(
            <SubtitleSpectrumBars
                theme={theme}
                anchorRef={options.anchorRef}
                enabled={options.enabled ?? true}
            />,
        );
    });
    return document.querySelector('[data-subtitle-spectrum]') as HTMLCanvasElement | null;
};

beforeEach(() => {
    // jsdom has no 2d context; the component is expected to leave the canvas empty and keep going.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => {
        root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    useTypographySettingsStore.setState({ subtitleSpectrumPosition: 'off', subtitleSpectrumStyle: 'spectrum' });
});

describe('SubtitleSpectrumBars', () => {
    it('draws nothing at all while the strip is off', () => {
        expect(renderAt('off')).toBeNull();
    });

    it('draws nothing in a preview (the strip is a window decoration)', () => {
        expect(renderAt('top', { enabled: false })).toBeNull();
    });

    it('hangs the top strip on the window top edge, full width, out of the flow', () => {
        const canvas = renderAt('top');

        expect(canvas).not.toBeNull();
        expect(canvas?.getAttribute('data-subtitle-spectrum')).toBe('top');
        expect(canvas?.className).toContain('pointer-events-none');
        expect(canvas?.style.position).toBe('fixed');
        expect(canvas?.style.top).toBe('0px');
        expect(canvas?.style.left).toBe('0px');
        expect(canvas?.style.width).toBe(`${window.innerWidth}px`);
        expect(canvas?.style.height).toBe('72px');
        expect(canvas?.getAttribute('aria-hidden')).toBe('true');
    });

    it('stays inside the app shell stacking context instead of portaling to body', () => {
        const shell = document.createElement('div');
        shell.setAttribute('data-app-shell-root', '');
        document.body.appendChild(shell);
        try {
            const canvas = renderAt('top');

            expect(canvas).not.toBeNull();
            expect(canvas?.parentElement).toBe(shell);
        } finally {
            shell.remove();
        }
    });

    it('hangs the left strip on the window left edge, full height', () => {
        const canvas = renderAt('left');

        expect(canvas?.style.left).toBe('0px');
        expect(canvas?.style.top).toBe('0px');
        expect(canvas?.style.width).toBe('72px');
        expect(canvas?.style.height).toBe(`${window.innerHeight}px`);
    });

    it('mirrors the right strip onto the window right edge', () => {
        const canvas = renderAt('right');

        expect(canvas?.style.left).toBe(`${window.innerWidth - 72}px`);
        expect(canvas?.style.width).toBe('72px');
        expect(canvas?.style.height).toBe(`${window.innerHeight}px`);
    });

    it('keeps center above the subtitle text block, as wide as the old top strip', () => {
        const anchor = document.createElement('div');
        vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({
            top: 500, left: 100, right: 700, bottom: 560, width: 600, height: 60, x: 100, y: 500, toJSON: () => ({}),
        } as DOMRect);
        const anchorRef: React.RefObject<HTMLElement | null> = { current: anchor };

        const canvas = renderAt('center', { anchorRef });

        // 1024 * 0.55 = 563.2 -> 563 wide, centered; the strip sits 12 px above the text top.
        expect(canvas?.style.width).toBe('563px');
        expect(canvas?.style.left).toBe('231px');
        // 563 px over 63 bars -> 6.7 px bars -> a 2.8 px dot, so the canvas keeps 9 px of headroom
        // above the 96 px bar band: that band is where a kicked dot flies, never off the edge.
        expect(canvas?.style.height).toBe(`${96 + 9}px`);
        expect(canvas?.style.top).toBe(`${500 - 12 - 105}px`);
    });

    it('gives the peak dots a headroom band above the bars, growing upwards', () => {
        const anchor = document.createElement('div');
        vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({
            top: 500, left: 100, right: 700, bottom: 560, width: 600, height: 60, x: 100, y: 500, toJSON: () => ({}),
        } as DOMRect);
        const anchorRef: React.RefObject<HTMLElement | null> = { current: anchor };

        const canvas = renderAt('center', { anchorRef });
        const height = Number.parseFloat(canvas?.style.height ?? '0');
        const top = Number.parseFloat(canvas?.style.top ?? '0');

        // The bars keep their 96 px band at the bottom; the extra height is above them, so the
        // strip's baseline stays exactly 12 px above the subtitle block.
        expect(height - 96).toBeGreaterThan(0);
        expect(top + height).toBe(500 - 12);
    });

    it('stays invisible until the text block has been measured', () => {
        const canvas = renderAt('center');

        expect(canvas).not.toBeNull();
        expect(canvas?.style.visibility).toBe('hidden');
    });

    it('keeps its loop alive when the anchor is missing and appears once the text block mounts', () => {
        const context = {
            setTransform: vi.fn(),
            clearRect: vi.fn(),
            fillRect: vi.fn(),
            beginPath: vi.fn(),
            roundRect: vi.fn(),
            fill: vi.fn(),
            arc: vi.fn(),
            drawImage: vi.fn(),
            createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
            createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
            fillStyle: '',
            globalAlpha: 1,
        };
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
        const frames: FrameRequestCallback[] = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
            frames.push(callback);
            return frames.length;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

        const anchorRef: { current: HTMLElement | null } = { current: null };
        const canvas = renderAt('center', { anchorRef: anchorRef as React.RefObject<HTMLElement | null> }) as HTMLCanvasElement;
        // A song switch cleared the subtitle rows: no anchor when the effect ran, but the loop must
        // still be running rather than bailing out of the effect for good.
        expect(canvas.style.visibility).toBe('hidden');
        expect(frames.length).toBeGreaterThan(0);

        const anchor = document.createElement('div');
        vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({
            top: 500, left: 100, right: 700, bottom: 560, width: 600, height: 60, x: 100, y: 500, toJSON: () => ({}),
        } as DOMRect);
        anchorRef.current = anchor;

        act(() => {
            frames.splice(0).forEach((frame) => frame(1000));
        });
        expect(canvas.style.visibility).toBe('visible');
        expect(canvas.style.width).toBe('563px');
    });
});
