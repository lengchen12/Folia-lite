// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWindowLayoutStore } from '../../../src/stores/useWindowLayoutStore';

// src/stores/useWindowLayoutStore.ts 的行为契约：
// 真正的开关在主进程 config（FREE_WINDOW_LAYOUT / REMEMBER_WINDOW_SIZE），这里是设置页要渲染的
// 影子：点一下先翻影子、再通过 IPC 让主进程立即应用；装不装得上桥都不影响界面。
// 两个默认值是有意的——自由比例默认关（吸附是大多数人要的），记住尺寸默认开。
// 这三个成员只在 store 自己声明的 WindowLayoutBridge 里，全局 Window['electron'] 没有它们，
// 所以测试用自己的形状装桥。
type Bridge = {
    getWindowLayout?: () => Promise<{ freeLayout: boolean } | null>;
    setWindowLayout?: (freeLayout: boolean) => Promise<{ applied: boolean; freeLayout: boolean } | null>;
    setRememberWindowSize?: (rememberSize: boolean) => Promise<{ applied: boolean; rememberSize: boolean } | null>;
    getRememberWindowSize?: () => Promise<{ rememberSize: boolean } | null>;
    setRememberWindowPosition?: (rememberPosition: boolean) => Promise<{ applied: boolean; rememberPosition: boolean } | null>;
    getRememberWindowPosition?: () => Promise<{ rememberPosition: boolean } | null>;
};

const installBridge = (bridge: Bridge) => {
    (window as unknown as { electron?: Partial<Bridge> }).electron = bridge;
};

const removeBridge = () => {
    delete (window as unknown as { electron?: unknown }).electron;
};

const reset = () => {
    removeBridge();
    useWindowLayoutStore.setState({ freeLayout: false, rememberSize: true, rememberPosition: false });
};

describe('the window layout switches', () => {
    beforeEach(reset);

    it('starts snapped and remembering its size', () => {
        expect(useWindowLayoutStore.getState().freeLayout).toBe(false);
        expect(useWindowLayoutStore.getState().rememberSize).toBe(true);
    });

    it('flips the free layout and tells the main process at once', () => {
        const setWindowLayout = vi.fn().mockResolvedValue({ applied: true, freeLayout: true });
        installBridge({ setWindowLayout });

        useWindowLayoutStore.getState().toggle();

        expect(useWindowLayoutStore.getState().freeLayout).toBe(true);
        expect(setWindowLayout).toHaveBeenCalledWith(true);
        useWindowLayoutStore.getState().toggle();
        expect(useWindowLayoutStore.getState().freeLayout).toBe(false);
        expect(setWindowLayout).toHaveBeenLastCalledWith(false);
    });

    it('flips remembering the size, and says which way', () => {
        const setRememberWindowSize = vi.fn().mockResolvedValue({ applied: true, rememberSize: false });
        installBridge({ setRememberWindowSize });

        useWindowLayoutStore.getState().toggleRememberSize();

        expect(useWindowLayoutStore.getState().rememberSize).toBe(false);
        expect(setRememberWindowSize).toHaveBeenCalledWith(false);
    });

    it('moves the switch even when there is no bridge to talk to', () => {
        expect(() => useWindowLayoutStore.getState().toggle()).not.toThrow();
        expect(useWindowLayoutStore.getState().freeLayout).toBe(true);
    });

    it('reads both switches back from the main process', async () => {
        installBridge({
            getWindowLayout: vi.fn().mockResolvedValue({ freeLayout: true }),
            getRememberWindowSize: vi.fn().mockResolvedValue({ rememberSize: false }),
        });

        await useWindowLayoutStore.getState().refresh();

        expect(useWindowLayoutStore.getState().freeLayout).toBe(true);
        expect(useWindowLayoutStore.getState().rememberSize).toBe(false);
    });

    it('leaves a switch alone when the main process has no answer for it', async () => {
        useWindowLayoutStore.setState({ freeLayout: true, rememberSize: false });
        installBridge({
            getWindowLayout: vi.fn().mockResolvedValue(null),
            getRememberWindowSize: vi.fn().mockResolvedValue(null),
        });

        await useWindowLayoutStore.getState().refresh();

        expect(useWindowLayoutStore.getState().freeLayout).toBe(true);
        expect(useWindowLayoutStore.getState().rememberSize).toBe(false);
    });

    it('keeps the defaults when the bridge throws', async () => {
        installBridge({
            getWindowLayout: vi.fn().mockRejectedValue(new Error('no window yet')),
            getRememberWindowSize: vi.fn().mockRejectedValue(new Error('no window yet')),
        });

        await expect(useWindowLayoutStore.getState().refresh()).resolves.toBeUndefined();
        expect(useWindowLayoutStore.getState().freeLayout).toBe(false);
        expect(useWindowLayoutStore.getState().rememberSize).toBe(true);
    });

    it('leaves the position switch off unless the main process says otherwise', async () => {
        installBridge({
            getWindowLayout: vi.fn().mockResolvedValue({ freeLayout: false }),
            getRememberWindowSize: vi.fn().mockResolvedValue({ rememberSize: true }),
            getRememberWindowPosition: vi.fn().mockResolvedValue({}),
        });

        await useWindowLayoutStore.getState().refresh();

        expect(useWindowLayoutStore.getState().rememberPosition).toBe(false);
    });

    it('flips the position switch and tells the main process', () => {
        const setRememberWindowPosition = vi.fn().mockResolvedValue({ applied: true, rememberPosition: true });
        installBridge({ setRememberWindowPosition });

        useWindowLayoutStore.getState().toggleRememberPosition();

        expect(useWindowLayoutStore.getState().rememberPosition).toBe(true);
        expect(setRememberWindowPosition).toHaveBeenCalledWith(true);
    });

    it('reads a remembered position back from the main process', async () => {
        installBridge({
            getRememberWindowPosition: vi.fn().mockResolvedValue({ rememberPosition: true }),
        });

        await useWindowLayoutStore.getState().refresh();

        expect(useWindowLayoutStore.getState().rememberPosition).toBe(true);
    });

    it('treats a missing remember flag as "remember"', async () => {
        installBridge({
            getWindowLayout: vi.fn().mockResolvedValue({ freeLayout: false }),
            getRememberWindowSize: vi.fn().mockResolvedValue({}),
        });
        useWindowLayoutStore.setState({ rememberSize: false });

        await useWindowLayoutStore.getState().refresh();

        expect(useWindowLayoutStore.getState().rememberSize).toBe(true);
    });
});
