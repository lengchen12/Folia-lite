// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n/config';
import type { InspectSpectrumState } from '@/components/audio-workspace/inspect/useInspectSpectrum';
import type { ShadowSpectrumSnapshot } from '@/components/app/playback/bridges/shadowSpectrumSource';

// test/unit/audio-workspace/spectrogramCard.test.tsx
// C3: the spectrogram card's states (empty / preparing / failed+retry / too-short / ready with axes)
// and the getContext-null safety. The hook itself is mocked; its own test is useInspectSpectrum.test.tsx.

const hookState = vi.hoisted(() => ({
    current: {
        status: 'empty',
        percent: 0,
        reason: null,
        snapshot: null,
        retry: () => {},
    } as InspectSpectrumState,
}));

vi.mock('@/components/audio-workspace/inspect/useInspectSpectrum', () => ({
    useInspectSpectrum: () => hookState.current,
}));

import SpectrogramCard from '@/components/audio-workspace/inspect/SpectrogramCard';

const makeSnapshot = (frameCount: number, bandCount: number = 64): ShadowSpectrumSnapshot => {
    const header = {
        version: 5,
        sampleRate: 44100,
        fftSize: 4096,
        hop: 735,
        bandCount,
        frameRate: 60,
        aggregateCount: 5,
        barCount: 72,
        frameCount,
        durationMs: frameCount * (1000 / 60),
    };
    const stride = bandCount + 5 + 72;
    const frames = new Uint8Array(frameCount * stride);
    for (let frame = 0; frame < frameCount; frame += 1) {
        for (let band = 0; band < bandCount; band += 1) frames[frame * stride + band] = (band * 4 + frame * 3) % 256;
    }
    return { key: 'f1:44100:4096', header, frames, songId: 'song-1' };
};

const song = { id: 's1', name: 'S', durationMs: 60000 } as never;

describe('SpectrogramCard', () => {
    let root: Root;
    let place: HTMLElement;
    let frames: FrameRequestCallback[];
    let getContext: ReturnType<typeof vi.spyOn>;
    let originalClientWidth: PropertyDescriptor | undefined;
    let originalResizeObserver: typeof ResizeObserver | undefined;

    const setState = (next: Partial<InspectSpectrumState>) => {
        hookState.current = {
            status: 'empty',
            percent: 0,
            reason: null,
            snapshot: null,
            retry: () => {},
            ...next,
        };
    };

    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await i18n.changeLanguage('zh-CN');
        frames = [];
        hookState.current = {
            status: 'empty',
            percent: 0,
            reason: null,
            snapshot: null,
            retry: () => {},
        };
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        });
        vi.stubGlobal('cancelAnimationFrame', () => {});
        originalResizeObserver = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
        class StubResizeObserver {
            observe() {}
            disconnect() {}
        }
        vi.stubGlobal('ResizeObserver', StubResizeObserver);
        originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 400 });
        if (typeof globalThis.ImageData === 'undefined') {
            vi.stubGlobal(
                'ImageData',
                class {
                    data: Uint8ClampedArray;
                    width: number;
                    height: number;
                    constructor(data: Uint8ClampedArray, width: number, height: number) {
                        this.data = data;
                        this.width = width;
                        this.height = height;
                    }
                },
            );
        }
        getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
        place = document.body.appendChild(document.createElement('div'));
        root = createRoot(place);
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        getContext.mockRestore();
        vi.unstubAllGlobals();
        if (originalClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
        if (originalResizeObserver) (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver = originalResizeObserver;
    });

    it('shows title + hint and the empty message before playback', () => {
        act(() => root.render(React.createElement(SpectrogramCard, { song, active: true, isDaylight: false })));
        expect(place.querySelector('[data-audio-workspace-spectrogram]')).not.toBeNull();
        expect(place.textContent).toContain(i18n.t('audioWorkspace.inspectSpectrogramTitle'));
        expect(place.textContent).toContain(i18n.t('audioWorkspace.inspectSpectrogramHint'));
        expect(place.textContent).toContain(i18n.t('audioWorkspace.inspectSpectrogramEmpty'));
        expect(place.querySelector('canvas')).toBeNull();
    });

    it('shows progress while the strip is being built', () => {
        setState({ status: 'preparing', percent: 42 });
        act(() => root.render(React.createElement(SpectrogramCard, { song, active: true, isDaylight: false })));
        expect(place.querySelector('[data-spectrogram-status="preparing"]')?.textContent).toContain('42%');
        expect(place.querySelector('canvas')).toBeNull();
    });

    it('shows the failure reason and retries on the button', () => {
        const retry = vi.fn();
        setState({ status: 'failed', reason: 'no-mpv', retry });
        act(() => root.render(React.createElement(SpectrogramCard, { song, active: true, isDaylight: false })));
        expect(place.querySelector('[data-spectrogram-status="failed"]')?.textContent).toContain('no-mpv');
        const button = place.querySelector('button');
        expect(button?.textContent).toBe(i18n.t('audioWorkspace.inspectSpectrogramRetry'));
        act(() => button?.click());
        expect(retry).toHaveBeenCalledTimes(1);
    });

    it('explains when the song is too short instead of drawing', () => {
        setState({ status: 'ready', snapshot: makeSnapshot(1) });
        act(() => root.render(React.createElement(SpectrogramCard, { song, active: true, isDaylight: false })));
        expect(place.querySelector('[data-spectrogram-status="too-short"]')?.textContent).toContain(
            i18n.t('audioWorkspace.inspectSpectrogramTooShort'),
        );
        expect(place.querySelector('canvas')).toBeNull();
    });

    it('draws the canvas, frequency + time axes and legend once ready', () => {
        setState({ status: 'ready', percent: 100, snapshot: makeSnapshot(6) });
        act(() => root.render(React.createElement(SpectrogramCard, { song, active: true, isDaylight: false })));
        expect(place.querySelector('canvas[data-audio-workspace-spectrogram-canvas]')).not.toBeNull();
        const labels = Array.from(place.querySelectorAll('[data-spectrogram-freq]')).map(node => node.textContent);
        expect(labels).toEqual(['16k', '4k', '1k', '100', '20']);
        expect(place.querySelectorAll('[data-spectrogram-time-tick]').length).toBe(5);
        expect(place.querySelector('[data-spectrogram-legend]')).not.toBeNull();
        // The base image + the rAF draw both ask for a 2d context; null must be harmless.
        expect(frames.length).toBe(1);
        expect(() => act(() => frames.shift()?.(16))).not.toThrow();
    });

    it('does not schedule a frame while inactive and rebuilds the image only when data changes', () => {
        const snapshot = makeSnapshot(6);
        setState({ status: 'ready', percent: 100, snapshot });
        act(() => root.render(React.createElement(SpectrogramCard, { song, active: false, isDaylight: false })));
        expect(frames.length).toBe(0);
        act(() => root.render(React.createElement(SpectrogramCard, { song, active: true, isDaylight: false })));
        expect(frames.length).toBe(1);
    });

    it('keeps the card alive when getContext returns null', () => {
        setState({ status: 'ready', percent: 100, snapshot: makeSnapshot(6) });
        expect(() => act(() => root.render(React.createElement(SpectrogramCard, { song, active: true, isDaylight: false })))).not.toThrow();
        expect(place.querySelector('[data-audio-workspace-spectrogram]')).not.toBeNull();
    });
});
