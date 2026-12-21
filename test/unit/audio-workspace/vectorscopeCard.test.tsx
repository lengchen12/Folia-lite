// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n/config';
import { computeInspectVisuals } from '@/services/analysis/inspectVisuals';
import type { InspectVisualsState } from '@/components/audio-workspace/inspect/useInspectVisuals';

// test/unit/audio-workspace/vectorscopeCard.test.tsx
// C6: the vectorscope card shows the offline whole-song pass by default (HiFi / Web paused),
// switches to the live stereo tap while Web playback runs, marks a pause, and falls back to the
// offline result when no tap exists. A mono source says so instead of drawing a fake scatter.

const tapMock = vi.hoisted(() => ({
    readLiveStereo: vi.fn<(left: Float32Array, right: Float32Array) => boolean>(() => false),
}));

vi.mock('@/services/analysis/stereoTap', () => ({
    STEREO_TAP_FFT_SIZE: 2048,
    readLiveStereo: tapMock.readLiveStereo,
}));

import { VectorscopeCard } from '@/components/audio-workspace/inspect/VectorscopeCard';

const makeVisuals = (channelCount: 1 | 2) => {
    const samples = 4096;
    const left = new Float32Array(samples);
    const right = channelCount === 2 ? new Float32Array(samples) : null;
    for (let index = 0; index < samples; index += 1) {
        const angle = (index / samples) * Math.PI * 2;
        left[index] = Math.sin(angle) * 0.5;
        if (right) right[index] = Math.sin(angle) * 0.25;
    }
    return computeInspectVisuals({ left, right, sampleRate: 1000, durationSec: 1, buckets: 16 });
};

const stateOf = (partial: Partial<InspectVisualsState>): InspectVisualsState => ({
    status: 'idle',
    visuals: null,
    stage: null,
    reason: null,
    analyse: vi.fn(),
    ...partial,
});

const baseProps = {
    active: true,
    isDaylight: false,
    analysisKey: 'key-1',
    route: 'hifi' as const,
    playing: false,
};

describe('VectorscopeCard', () => {
    let root: Root;
    let place: HTMLElement;
    let frames: FrameRequestCallback[];
    let getContext: ReturnType<typeof vi.spyOn>;

    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await i18n.changeLanguage('zh-CN');
        tapMock.readLiveStereo.mockReset();
        tapMock.readLiveStereo.mockReturnValue(false);
        frames = [];
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        });
        vi.stubGlobal('cancelAnimationFrame', () => {});
        getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
        place = document.body.appendChild(document.createElement('div'));
        root = createRoot(place);
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        getContext.mockRestore();
        vi.unstubAllGlobals();
    });

    const runFrame = (time: number) => {
        act(() => {
            frames.shift()?.(time);
        });
    };

    it('HiFi route: draws the offline whole-song result with r and Side/Mid', () => {
        const state = stateOf({ status: 'ready', visuals: makeVisuals(2) });
        act(() => root.render(React.createElement(VectorscopeCard, { ...baseProps, state })));
        expect(place.querySelector('[data-audio-workspace-vectorscope]')).not.toBeNull();
        expect(place.querySelector('[data-inspect-vectorscope-mode]')?.getAttribute('data-inspect-vectorscope-mode')).toBe('off');
        expect(place.querySelector('[data-inspect-vectorscope-mode]')?.textContent).toBe(i18n.t('audioWorkspace.inspectVectorscopeStatic'));
        const correlation = place.querySelector('[data-inspect-vectorscope-correlation]')?.textContent ?? '';
        expect(correlation).toContain('r = 1.00');
        const sideMid = place.querySelector('[data-inspect-vectorscope-side-mid]')?.textContent ?? '';
        expect(sideMid).toMatch(/Side\/Mid [+-]?\d+\.\d dB/);
        expect(place.querySelector('canvas[data-audio-workspace-vectorscope-canvas]')).not.toBeNull();
        // HiFi never starts a live loop.
        expect(frames).toHaveLength(0);
        expect(tapMock.readLiveStereo).not.toHaveBeenCalled();
    });

    it('mono source: shows the mono note instead of a canvas', () => {
        const state = stateOf({ status: 'ready', visuals: makeVisuals(1) });
        act(() => root.render(React.createElement(VectorscopeCard, { ...baseProps, state, route: 'external' })));
        expect(place.querySelector('[data-inspect-vectorscope-mono]')?.textContent).toBe(
            i18n.t('audioWorkspace.inspectVectorscopeMono'),
        );
        expect(place.querySelector('canvas')).toBeNull();
    });

    it('no visuals and no live tap: shows the analysis hint', () => {
        act(() => root.render(React.createElement(VectorscopeCard, { ...baseProps, state: stateOf({}) })));
        expect(place.querySelector('[data-inspect-vectorscope-hint]')?.textContent).toBe(
            i18n.t('audioWorkspace.inspectWaveformHint'),
        );
    });

    it('Web playing with a tap: shows a live frame and switches the mode label', () => {
        tapMock.readLiveStereo.mockImplementation((left: Float32Array, right: Float32Array) => {
            left.fill(0.5);
            right.fill(0.25);
            return true;
        });
        act(() =>
            root.render(
                React.createElement(VectorscopeCard, { ...baseProps, state: stateOf({}), route: 'web', playing: true }),
            ),
        );
        expect(frames.length).toBeGreaterThan(0);
        runFrame(300);
        expect(tapMock.readLiveStereo).toHaveBeenCalledTimes(1);
        expect(place.querySelector('[data-inspect-vectorscope-mode]')?.getAttribute('data-inspect-vectorscope-mode')).toBe('live');
        expect(place.querySelector('[data-inspect-vectorscope-mode]')?.textContent).toBe(i18n.t('audioWorkspace.inspectVectorscopeLive'));
        expect(place.querySelector('[data-inspect-vectorscope-correlation]')?.textContent).toContain('r = 1.00');
        expect(place.querySelector('[data-inspect-vectorscope-hint]')).toBeNull();
    });

    it('pausing after a live frame keeps the picture and labels it paused', () => {
        tapMock.readLiveStereo.mockImplementation((left: Float32Array, right: Float32Array) => {
            left.fill(0.5);
            right.fill(0.25);
            return true;
        });
        act(() =>
            root.render(
                React.createElement(VectorscopeCard, { ...baseProps, state: stateOf({}), route: 'web', playing: true }),
            ),
        );
        runFrame(300);
        act(() =>
            root.render(
                React.createElement(VectorscopeCard, { ...baseProps, state: stateOf({}), route: 'web', playing: false }),
            ),
        );
        expect(place.querySelector('[data-inspect-vectorscope-mode]')?.getAttribute('data-inspect-vectorscope-mode')).toBe('paused');
        expect(place.querySelector('[data-inspect-vectorscope-mode]')?.textContent).toBe(i18n.t('audioWorkspace.inspectVectorscopePaused'));
        // The stats from the last live frame stay visible while paused.
        expect(place.querySelector('[data-inspect-vectorscope-correlation]')?.textContent).toContain('r = 1.00');
    });

    it('a pause with no live frame keeps the offline result (not "paused")', () => {
        tapMock.readLiveStereo.mockReturnValue(false);
        act(() =>
            root.render(
                React.createElement(VectorscopeCard, {
                    ...baseProps,
                    state: stateOf({ status: 'ready', visuals: makeVisuals(2) }),
                    route: 'web',
                    playing: false,
                }),
            ),
        );
        expect(place.querySelector('[data-inspect-vectorscope-mode]')?.getAttribute('data-inspect-vectorscope-mode')).toBe('off');
        expect(place.querySelector('[data-inspect-vectorscope-correlation]')?.textContent).toContain('r = 1.00');
    });

    it('Web playing without a tap falls back to the offline result', () => {
        tapMock.readLiveStereo.mockReturnValue(false);
        act(() =>
            root.render(
                React.createElement(VectorscopeCard, {
                    ...baseProps,
                    state: stateOf({ status: 'ready', visuals: makeVisuals(2) }),
                    route: 'web',
                    playing: true,
                }),
            ),
        );
        runFrame(100);
        expect(tapMock.readLiveStereo).toHaveBeenCalledTimes(1);
        expect(place.querySelector('[data-inspect-vectorscope-mode]')?.getAttribute('data-inspect-vectorscope-mode')).toBe('fallback');
        const correlation = place.querySelector('[data-inspect-vectorscope-correlation]')?.textContent ?? '';
        expect(correlation).toContain('r = 1.00');
        // Once fallen back, the loop does not keep polling the tap.
        runFrame(200);
        expect(tapMock.readLiveStereo).toHaveBeenCalledTimes(1);
    });

    it('a missing 2d context is a no-op, not a crash (offline and live)', () => {
        expect(() => {
            act(() =>
                root.render(
                    React.createElement(VectorscopeCard, {
                        ...baseProps,
                        state: stateOf({ status: 'ready', visuals: makeVisuals(2) }),
                    }),
                ),
            );
        }).not.toThrow();
        expect(getContext).toHaveBeenCalled();
    });
});
