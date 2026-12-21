// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n/config';

// test/unit/audio-workspace/useInspectSpectrum.test.tsx
// C3: the inspector's spectrogram source. On HiFi it only reads the shared shadow ref; on Web it
// requests a strip once while visible, installs it, and exposes retry on failure.

const storeState = vi.hoisted(() => ({ playbackRoute: 'web' as 'web' | 'hifi' }));
const mockRequest = vi.hoisted(() => vi.fn());
const mockForget = vi.hoisted(() => vi.fn());

vi.mock('../../../src/stores/usePlaybackStore', () => ({
    usePlaybackStore: (selector: (state: { playbackRoute: string }) => unknown) => selector(storeState),
}));
vi.mock('../../../src/services/spectrum/requestSongSpectrum', () => ({
    requestSongSpectrum: mockRequest,
    forgetCachedSongSpectrum: mockForget,
}));

import { useInspectSpectrum, type InspectSpectrumState } from '@/components/audio-workspace/inspect/useInspectSpectrum';
import {
    clearShadowSpectrum,
    setShadowSpectrum,
} from '@/components/app/playback/bridges/shadowSpectrumSource';
import { resetSpectrumStatus } from '@/services/spectrum/spectrumStatusStore';
import type { SpectrumFramesHeader } from '@/services/spectrum/spectrumClient';

const header: SpectrumFramesHeader = {
    version: 5,
    sampleRate: 44100,
    fftSize: 4096,
    hop: 735,
    bandCount: 64,
    frameRate: 60,
    aggregateCount: 5,
    barCount: 72,
    frameCount: 4,
    durationMs: 64,
};
const frames = new Uint8Array(4 * 141);
const key = 'k'.repeat(40);
const song = { id: 'row-1', name: 'S', durationMs: 1000, localRef: { songId: 'song-1' } } as never;

let latest: InspectSpectrumState | null = null;
const Probe: React.FC<{ song: never | null; active: boolean }> = ({ song: current, active }) => {
    latest = useInspectSpectrum(current, active);
    return React.createElement('div', { 'data-status': latest.status, 'data-percent': latest.percent });
};

const flush = async () => {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
};

describe('useInspectSpectrum', () => {
    let root: Root;
    let place: HTMLElement;

    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await i18n.changeLanguage('zh-CN');
        storeState.playbackRoute = 'web';
        latest = null;
        clearShadowSpectrum();
        resetSpectrumStatus();
        mockRequest.mockReset();
        mockForget.mockReset();
        place = document.body.appendChild(document.createElement('div'));
        root = createRoot(place);
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        clearShadowSpectrum();
    });

    it('is empty without a song or a local library id', () => {
        act(() => root.render(React.createElement(Probe, { song: null, active: true })));
        expect(latest?.status).toBe('empty');
        expect(mockRequest).not.toHaveBeenCalled();

        act(() => root.render(React.createElement(Probe, { song: { id: 'x', name: 'X', durationMs: 1 } as never, active: true })));
        expect(latest?.status).toBe('empty');
        expect(mockRequest).not.toHaveBeenCalled();
    });

    it('requests a strip once on the Web route while visible, then exposes it as ready', async () => {
        mockRequest.mockResolvedValue({ status: 'ready', key, header, frames });
        act(() => root.render(React.createElement(Probe, { song, active: true })));
        await flush();
        expect(mockRequest).toHaveBeenCalledTimes(1);
        expect(mockRequest.mock.calls[0][0]).toBe(song);
        expect(latest?.status).toBe('ready');
        expect(latest?.snapshot?.key).toBe(key);
        expect(latest?.snapshot?.songId).toBe('song-1');
    });

    it('does not request while the section is hidden', async () => {
        act(() => root.render(React.createElement(Probe, { song, active: false })));
        await flush();
        expect(mockRequest).not.toHaveBeenCalled();
        expect(latest?.status).toBe('empty');
    });

    it('does not request on the HiFi route and reads the installed shadow strip instead', () => {
        storeState.playbackRoute = 'hifi';
        setShadowSpectrum(key, header, frames, 'song-1');
        act(() => root.render(React.createElement(Probe, { song, active: true })));
        expect(mockRequest).not.toHaveBeenCalled();
        expect(latest?.status).toBe('ready');
        expect(latest?.snapshot?.frames).toBe(frames);
    });

    it('ignores a shadow strip that belongs to another song', () => {
        storeState.playbackRoute = 'hifi';
        setShadowSpectrum(key, header, frames, 'song-other');
        act(() => root.render(React.createElement(Probe, { song, active: true })));
        expect(latest?.status).toBe('preparing');
        expect(latest?.snapshot).toBeNull();
    });

    it('exposes a failure, and retry forces a fresh request and installs it', async () => {
        mockRequest.mockResolvedValueOnce({ status: 'failed', reason: 'no-mpv' });
        act(() => root.render(React.createElement(Probe, { song, active: true })));
        await flush();
        expect(latest?.status).toBe('failed');
        expect(latest?.reason).toBe('no-mpv');

        mockRequest.mockResolvedValueOnce({ status: 'ready', key, header, frames });
        act(() => latest?.retry());
        await flush();
        expect(mockForget).toHaveBeenCalledWith('song-1');
        expect(mockRequest).toHaveBeenLastCalledWith(song, { force: true });
        expect(latest?.status).toBe('ready');
    });
});
