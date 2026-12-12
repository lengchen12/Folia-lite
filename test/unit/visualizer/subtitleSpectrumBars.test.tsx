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
        expect(canvas?.style.top).toBe(`${500 - 12 - 96}px`);
        expect(canvas?.style.height).toBe('96px');
    });

    it('stays invisible until the text block has been measured', () => {
        const canvas = renderAt('center');

        expect(canvas).not.toBeNull();
        expect(canvas?.style.visibility).toBe('hidden');
    });
});
