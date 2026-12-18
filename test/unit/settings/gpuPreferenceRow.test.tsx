// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/settings/gpuPreferenceRow.test.tsx
// Opening the settings page must never ask Chromium for its complete GPU info: on Windows that
// stops the GPU process for about half a second and freezes the frames. The active adapter is
// read only when the user presses 检测.

const setPreference = vi.fn();

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('../../../src/stores/useDesktopSettingsStore', () => ({
    GPU_PREFERENCES: ['auto', 'high-performance', 'low-power'],
    useDesktopSettingsStore: (selector: (state: unknown) => unknown) => selector({
        gpuPreference: 'high-performance',
        handleSetGpuPreference: setPreference,
    }),
}));

import { GpuPreferenceRow } from '../../../src/components/modal/settings/pages/graphics/GpuPreferenceRow';

type ElectronApi = {
    getGpuPreferenceState?: () => Promise<unknown>;
    getActiveGpu?: () => Promise<string | null>;
};

describe('GpuPreferenceRow', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        (window as unknown as { electron: ElectronApi }).electron = {};
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        delete (window as unknown as { electron?: ElectronApi }).electron;
    });

    const renderRow = async (electron: ElectronApi): Promise<void> => {
        (window as unknown as { electron: ElectronApi }).electron = electron;
        await act(async () => {
            root.render(React.createElement(GpuPreferenceRow, {
                option: { id: 'gpuPreference', labelKey: 'options.gpuPreference' } as never,
            }));
        });
        await act(async () => {});
    };

    const detectButton = (): HTMLButtonElement | null => {
        const buttons = Array.from(container.querySelectorAll('button'));
        return (buttons.find(button => button.textContent === 'options.gpuPreferenceDetect')
            ?? buttons.find(button => button.textContent === 'options.gpuPreferenceDetecting')
            ?? null);
    };

    it('reads only the cheap saved choice when the page opens', async () => {
        const getGpuPreferenceState = vi.fn(async () => ({ applied: 'high-performance', source: 'setting' }));
        const getActiveGpu = vi.fn(async () => 'NVIDIA GeForce RTX 5080 Laptop GPU');
        await renderRow({ getGpuPreferenceState, getActiveGpu });

        expect(getGpuPreferenceState).toHaveBeenCalledTimes(1);
        expect(getActiveGpu).not.toHaveBeenCalled();
        expect(detectButton()?.textContent).toBe('options.gpuPreferenceDetect');
        expect(container.textContent).not.toContain('NVIDIA');
    });

    it('reads the active adapter only after 检测 is pressed', async () => {
        const getGpuPreferenceState = vi.fn(async () => ({ applied: 'high-performance', source: 'setting' }));
        const getActiveGpu = vi.fn(async () => 'NVIDIA GeForce RTX 5080 Laptop GPU');
        await renderRow({ getGpuPreferenceState, getActiveGpu });

        const button = detectButton();
        expect(button).not.toBeNull();
        await act(async () => {
            button!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
        await act(async () => {});

        expect(getActiveGpu).toHaveBeenCalledTimes(1);
        expect(getGpuPreferenceState).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain('NVIDIA GeForce RTX 5080 Laptop GPU');
    });

    it('keeps the detect button when the read fails', async () => {
        const getGpuPreferenceState = vi.fn(async () => ({ applied: 'high-performance', source: 'setting' }));
        const getActiveGpu = vi.fn(async () => { throw new Error('GPU process gone'); });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await renderRow({ getGpuPreferenceState, getActiveGpu });

        const button = detectButton();
        await act(async () => {
            button!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
        await act(async () => {});

        expect(getActiveGpu).toHaveBeenCalledTimes(1);
        expect(detectButton()?.textContent).toBe('options.gpuPreferenceDetect');
        warn.mockRestore();
    });
});
