// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n/config';
import { LiveSpectrumCard } from '@/components/audio-workspace/inspect/LiveSpectrumCard';
import { bands } from '@/stores/motionSignals';
import { resetSpectrumStatus, setSpectrumStatus } from '@/services/spectrum/spectrumStatusStore';

// test/unit/audio-workspace/liveSpectrumCard.test.tsx
// C2: the live spectrum card draws Peak Hold + average on canvas, and stays safe when 2d context is missing.

describe('LiveSpectrumCard', () => {
    let root: Root;
    let place: HTMLElement;
    let frames: FrameRequestCallback[];
    let getContext: ReturnType<typeof vi.spyOn>;

    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await i18n.changeLanguage('zh-CN');
        resetSpectrumStatus();
        bands.set(new Uint8Array(64));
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

    it('renders the card, its canvas and the status hint', () => {
        setSpectrumStatus({ phase: 'preparing', songId: 's1', progress: 0.5, reason: null });
        act(() => root.render(React.createElement(LiveSpectrumCard, { analysisKey: 'k1', isDaylight: true, active: false })));
        expect(place.querySelector('[data-audio-workspace-live-spectrum]')).not.toBeNull();
        expect(place.querySelector('canvas[data-audio-workspace-spectrum]')).not.toBeNull();
        expect(place.textContent).toContain(i18n.t('audioWorkspace.inspectSpectrum'));
        expect(place.textContent).toContain('50%');
        expect(place.querySelector('[data-spectrum-status="preparing"]')).not.toBeNull();
    });

    it('runs the rAF loop while active and survives getContext returning null', () => {
        act(() => root.render(React.createElement(LiveSpectrumCard, { analysisKey: 'k1', isDaylight: false, active: true })));
        expect(frames.length).toBe(1);
        // Advance two frames: first call sets the smoothed bars + meter baseline, second passes the redraw interval.
        act(() => {
            frames.shift()?.(1000);
            frames.shift()?.(1100);
        });
        expect(getContext).toHaveBeenCalled();
        expect(place.querySelector('canvas')).not.toBeNull();
    });

    it('does not schedule a frame when inactive', () => {
        act(() => root.render(React.createElement(LiveSpectrumCard, { analysisKey: 'k1', isDaylight: false, active: false })));
        expect(frames.length).toBe(0);
    });

    it('resets the meter when the song changes', () => {
        act(() => root.render(React.createElement(LiveSpectrumCard, { analysisKey: 'k1', isDaylight: false, active: false })));
        expect(() => act(() => root.render(React.createElement(LiveSpectrumCard, { analysisKey: 'k2', isDaylight: false, active: false })))).not.toThrow();
    });
});
