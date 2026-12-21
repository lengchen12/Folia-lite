// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n/config';
import { WaveformCard } from '@/components/audio-workspace/inspect/WaveformCard';
import { computeInspectVisuals } from '@/services/analysis/inspectVisuals';
import type { InspectVisualsState } from '@/components/audio-workspace/inspect/useInspectVisuals';

// test/unit/audio-workspace/waveformCard.test.tsx
// C5: the waveform card's states (idle → analysing → ready / failed), its button and the fact
// that a missing 2d context is harmless.

const makeVisuals = (clipCount = 0) => {
    const left = new Float32Array(4096).fill(0.25);
    const right = new Float32Array(4096).fill(-0.25);
    if (clipCount > 0) {
        for (let index = 0; index < clipCount; index += 1) left[index] = 1;
    }
    const visuals = computeInspectVisuals({
        left,
        right,
        sampleRate: 1000,
        durationSec: 2,
        buckets: 64,
        analysisKey: 'k1',
    });
    return { ...visuals, clipCount: clipCount > 0 ? clipCount : visuals.clipCount };
};

const stateOf = (partial: Partial<InspectVisualsState>): InspectVisualsState => ({
    status: 'idle',
    visuals: null,
    stage: null,
    reason: null,
    analyse: vi.fn(),
    ...partial,
});

describe('WaveformCard', () => {
    let root: Root;
    let place: HTMLElement;
    let frames: FrameRequestCallback[];
    let getContext: ReturnType<typeof vi.spyOn>;

    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await i18n.changeLanguage('zh-CN');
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

    it('idle: shows the title, hint and an enabled Analyse button that calls analyse', () => {
        const state = stateOf({});
        act(() => root.render(React.createElement(WaveformCard, { state, active: true, isDaylight: true, canAnalyse: true })));
        expect(place.querySelector('[data-audio-workspace-waveform]')).not.toBeNull();
        expect(place.textContent).toContain(i18n.t('audioWorkspace.inspectWaveformTitle'));
        expect(place.textContent).toContain(i18n.t('audioWorkspace.inspectWaveformHint'));
        const button = place.querySelector('[data-audio-workspace-waveform-analyse]') as HTMLButtonElement;
        expect(button).not.toBeNull();
        expect(button.disabled).toBe(false);
        expect(button.textContent).toBe(i18n.t('audioWorkspace.inspectWaveformAnalyse'));
        act(() => button.click());
        expect(state.analyse).toHaveBeenCalledTimes(1);
    });

    it('disables the button when there is no song and while analysing', () => {
        const state = stateOf({ status: 'analysing' });
        act(() => root.render(React.createElement(WaveformCard, { state, active: true, isDaylight: false, canAnalyse: false })));
        const button = place.querySelector('[data-audio-workspace-waveform-analyse]') as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        expect(button.textContent).toBe(i18n.t('audioWorkspace.inspectVisualsAnalysing'));
    });

    it('failed: shows the failure text with the reason', () => {
        const state = stateOf({ status: 'failed', reason: 'decode-failed' });
        act(() => root.render(React.createElement(WaveformCard, { state, active: true, isDaylight: false, canAnalyse: true })));
        expect(place.querySelector('[data-inspect-visuals-failed]')?.textContent).toContain(i18n.t('audioWorkspace.inspectVisualsFailed'));
        expect(place.querySelector('[data-inspect-visuals-failed]')?.textContent).toContain('decode-failed');
        expect(place.querySelector('canvas')).toBeNull();
    });

    it('ready: draws the canvas, reports clipping and survives a null 2d context', () => {
        const visuals = makeVisuals(3);
        const state = stateOf({ status: 'ready', visuals });
        act(() => root.render(React.createElement(WaveformCard, { state, active: true, isDaylight: false, canAnalyse: true })));
        expect(place.querySelector('canvas[data-audio-workspace-waveform-canvas]')).not.toBeNull();
        expect(place.querySelector('[data-inspect-waveform-clipping]')?.textContent).toContain('3');

        // The rAF loop draws once per redraw interval; a null context is a no-op, not a throw.
        expect(frames.length).toBeGreaterThan(0);
        expect(() =>
            act(() => {
                frames.shift()?.(1000);
            }),
        ).not.toThrow();
        expect(getContext).toHaveBeenCalled();
    });

    it('ready without clipping hides the clipping note and does not loop while inactive', () => {
        const state = stateOf({ status: 'ready', visuals: makeVisuals(0) });
        act(() => root.render(React.createElement(WaveformCard, { state, active: false, isDaylight: true, canAnalyse: true })));
        expect(place.querySelector('[data-inspect-waveform-clipping]')).toBeNull();
        expect(frames).toHaveLength(0);
    });
});
