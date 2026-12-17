// @vitest-environment jsdom
// test/unit/visualizer/canvasPixelCap.test.tsx
// 可视化画布的 DPR 封顶（W7 计划）：`readCanvasPixelCap` 的同步读取与 `useCanvasPixelCap` 的订阅。
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readCanvasPixelCap, useCanvasPixelCap } from '@/components/visualizer/renderQuality/useCanvasPixelCap';
import { AUTO_CANVAS_DPR_CAP, AUTO_CANVAS_DPR_MID_CAP, CANVAS_DPR_CAP_STORAGE_KEY } from '@/utils/lyricRenderQuality';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';

const setDevicePixelRatio = (value: number) => {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => value });
};
const originalDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const mount = (): { current: number } => {
    const seen = { current: -1 };
    const Probe: React.FC = () => {
        seen.current = useCanvasPixelCap();
        return null;
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(<Probe />));
    return seen;
};

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.removeItem(CANVAS_DPR_CAP_STORAGE_KEY);
    useVisualizerSettingsStore.setState({ canvasDprCap: 'auto' });
});

afterEach(() => {
    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    localStorage.removeItem(CANVAS_DPR_CAP_STORAGE_KEY);
    useVisualizerSettingsStore.setState({ canvasDprCap: 'auto' });
    if (originalDpr) {
        Object.defineProperty(window, 'devicePixelRatio', originalDpr);
    }
});

describe('canvas pixel cap', () => {
    it('reads the current cap against the live device pixel ratio, auto segmented above 1.25', () => {
        setDevicePixelRatio(2);
        expect(readCanvasPixelCap()).toBe(AUTO_CANVAS_DPR_CAP);
        setDevicePixelRatio(1.5);
        expect(readCanvasPixelCap()).toBe(AUTO_CANVAS_DPR_MID_CAP);
        setDevicePixelRatio(1.25);
        expect(readCanvasPixelCap()).toBe(Infinity);

        // 显式档不看屏幕倍率；配 1 倍、1.25 倍屏都按档位封顶。
        useVisualizerSettingsStore.setState({ canvasDprCap: 1.25 });
        setDevicePixelRatio(2);
        expect(readCanvasPixelCap()).toBe(1.25);
        setDevicePixelRatio(1);
        expect(readCanvasPixelCap()).toBe(1.25);
        setDevicePixelRatio(2.5);
        useVisualizerSettingsStore.setState({ canvasDprCap: 2 });
        expect(readCanvasPixelCap()).toBe(2);
    });

    it('renders the resolved cap and re-renders when the setting or the screen changes', () => {
        setDevicePixelRatio(2);
        const seen = mount();
        expect(seen.current).toBe(AUTO_CANVAS_DPR_CAP);

        act(() => useVisualizerSettingsStore.getState().handleSetCanvasDprCap(1));
        expect(seen.current).toBe(1);

        act(() => useVisualizerSettingsStore.getState().handleSetCanvasDprCap(2));
        expect(seen.current).toBe(2);

        act(() => useVisualizerSettingsStore.getState().handleSetCanvasDprCap('auto'));
        expect(seen.current).toBe(AUTO_CANVAS_DPR_CAP);
    });
});
