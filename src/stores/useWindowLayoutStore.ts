import { create } from 'zustand';

/**
 * 窗口相关的两个开关（docs/plans/window-geometry.md）。
 *
 * 真正的来源都在主进程 config：FREE_WINDOW_LAYOUT（自由比例/吸附）与
 * REMEMBER_WINDOW_SIZE（是否沿用上次的尺寸）。这里只保存影子给设置页渲染，
 * 并通过 IPC 让主进程立即应用。
 */

type WindowLayoutBridge = {
    getWindowLayout?: () => Promise<{ freeLayout: boolean } | null>;
    setWindowLayout?: (freeLayout: boolean) => Promise<{ applied: boolean; freeLayout: boolean } | null>;
    getRememberWindowSize?: () => Promise<{ rememberSize: boolean } | null>;
    setRememberWindowSize?: (rememberSize: boolean) => Promise<{ applied: boolean; rememberSize: boolean } | null>;
};

function bridge(): WindowLayoutBridge | null {
    const electron = (window as unknown as { electron?: WindowLayoutBridge }).electron;
    return electron ?? null;
}

export type WindowLayoutState = {
    freeLayout: boolean;
    rememberSize: boolean;
    toggle: () => void;
    toggleRememberSize: () => void;
    refresh: () => Promise<void>;
};

export const useWindowLayoutStore = create<WindowLayoutState>()((set, get) => ({
    freeLayout: false,
    rememberSize: true,
    toggle: () => {
        const next = !get().freeLayout;
        set({ freeLayout: next });
        void bridge()?.setWindowLayout?.(next).catch(() => {});
    },
    toggleRememberSize: () => {
        const next = !get().rememberSize;
        set({ rememberSize: next });
        void bridge()?.setRememberWindowSize?.(next).catch(() => {});
    },
    refresh: async () => {
        try {
            const [layout, remember] = await Promise.all([
                bridge()?.getWindowLayout?.(),
                bridge()?.getRememberWindowSize?.(),
            ]);
            if (layout) {
                set({ freeLayout: layout.freeLayout === true });
            }
            if (remember) {
                set({ rememberSize: remember.rememberSize !== false });
            }
        } catch {
            // 拿不到就保持默认，不影响其他设置。
        }
    },
}));

void useWindowLayoutStore.getState().refresh();
