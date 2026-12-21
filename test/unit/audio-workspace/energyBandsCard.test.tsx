// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n/config';
import { EnergyBandsCard } from '@/components/audio-workspace/inspect/EnergyBandsCard';
import { bands } from '@/stores/motionSignals';

// test/unit/audio-workspace/energyBandsCard.test.tsx
// C4: six fixed rows, labels from i18n, rAF-driven bar width / average line / dB readout, inactive idle.

describe('EnergyBandsCard', () => {
    let root: Root;
    let place: HTMLElement;
    let frames: FrameRequestCallback[];

    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        await i18n.changeLanguage('zh-CN');
        bands.set(new Uint8Array(64));
        frames = [];
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        });
        vi.stubGlobal('cancelAnimationFrame', () => {});
        place = document.body.appendChild(document.createElement('div'));
        root = createRoot(place);
    });

    afterEach(() => {
        act(() => root.unmount());
        place.remove();
        vi.unstubAllGlobals();
    });

    it('renders six labelled bands and the hint', () => {
        act(() => root.render(React.createElement(EnergyBandsCard, { analysisKey: 'k1', active: false })));
        expect(place.querySelector('[data-audio-workspace-energy]')).not.toBeNull();
        expect(place.textContent).toContain(i18n.t('audioWorkspace.inspectEnergyTitle'));
        expect(place.textContent).toContain(i18n.t('audioWorkspace.inspectEnergyHint'));
        const rows = Array.from(place.querySelectorAll('[data-energy-band]')).map(node => node.getAttribute('data-energy-band'));
        expect(rows).toEqual(['sub', 'bass', 'lowMid', 'mid', 'highMid', 'high']);
        expect(place.querySelector('[data-energy-band="sub"] [data-energy-label]')?.textContent).toBe(i18n.t('audioWorkspace.inspectBandSub'));
        expect(frames.length).toBe(0);
    });

    it('updates bars, average lines and dB numbers from the live bands', () => {
        act(() => root.render(React.createElement(EnergyBandsCard, { analysisKey: 'k1', active: true })));
        expect(frames.length).toBe(1);
        // Every band at 255 → 0 dB → linear energy 1 in each group → equal shares of 1/6.
        bands.set(new Uint8Array(64).fill(255));
        act(() => {
            frames.shift()?.(0);
        });
        expect(frames.length).toBe(1);
        act(() => {
            frames.shift()?.(100);
        });
        const bar = place.querySelector('[data-energy-band="sub"] [data-energy-bar]') as HTMLElement;
        expect(bar.style.width).toBe(`${(100 / 6).toFixed(1)}%`);
        const db = place.querySelector('[data-energy-band="sub"] [data-energy-db]')?.textContent;
        expect(db).toBe('0.0 dB');
        const avg = place.querySelector('[data-energy-band="mid"] [data-energy-average]') as HTMLElement;
        expect(avg.style.left).toBe(`${(100 / 6).toFixed(1)}%`);
    });

    it('shows silence as −∞ dB and 0% and resets when the song changes', () => {
        act(() => root.render(React.createElement(EnergyBandsCard, { analysisKey: 'k1', active: true })));
        bands.set(new Uint8Array(64));
        act(() => {
            frames.shift()?.(0);
            frames.shift()?.(100);
        });
        expect(place.querySelector('[data-energy-band="bass"] [data-energy-db]')?.textContent).toBe('−∞ dB');
        // CSSOM normalises "0.0%" to "0%".
        expect(parseFloat((place.querySelector('[data-energy-band="bass"] [data-energy-bar]') as HTMLElement).style.width)).toBe(0);
        act(() => root.render(React.createElement(EnergyBandsCard, { analysisKey: 'k2', active: true })));
        expect(place.querySelector('[data-energy-band="bass"] [data-energy-db]')?.textContent).toBe('−∞ dB');
    });
});
