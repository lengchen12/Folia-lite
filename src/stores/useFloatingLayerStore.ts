import { create } from 'zustand';

// src/stores/useFloatingLayerStore.ts
//
// 悬浮面板的「一层」约束：除了常驻的悬浮播放器胶囊，任何时刻最多只有一个临时浮层。
// 打开新的就等于顶掉旧的 —— 这里不关心里面是什么内容，只负责两件事：
//   1. 记住当前是谁（active）；
//   2. 顶掉别人时，调用对方注册的关闭函数（closer）。
//
// 为什么不让各个面板互相 import 对方的 store：那会绕出循环依赖。
// 面板在挂载时把自己的 closer 注册进来，谁被顶掉就由谁自己收场，顺序是确定的：
// 先关旧（它可能触发退场动画），再切到新。
export type FloatingLayerId =
    | 'queue'
    | 'effects'
    | 'history-day'
    | 'palette'
    | 'search'
    | 'stem-mixer'
    | 'audio-workspace'
    | 'lyrics-workspace'
    | 'lyrics-hub'
    | 'lyrics-amll-source'
    | 'lyrics-batch-export'
    | 'metadata-workspace'
    | 'year-review'
    | 'lyrics-rebuild'
    | 'song-match'
    | 'section-why'
| 'lan-remote'
| 'file-reconcile';

type FloatingLayerState = {
    /** 当前唯一打开着的临时浮层；null 表示没有。 */
    active: FloatingLayerId | null;
    /** 面板挂载时登记自己的关闭动作，不打开也要登记（顶掉时可能还没轮到它的 effect）。 */
    closers: Partial<Record<FloatingLayerId, () => void>>;
    register: (id: FloatingLayerId, close: () => void) => void;
    unregister: (id: FloatingLayerId) => void;
    /** 打开 id；如果另一个开着，先让它关掉。 */
    claim: (id: FloatingLayerId) => void;
    /** id 关掉了；只有它就是 active 时才清空。 */
    release: (id: FloatingLayerId) => void;
    closeActive: () => void;
};

export const useFloatingLayerStore = create<FloatingLayerState>()((set, get) => ({
    active: null,
    closers: {},

    register: (id, close) => set(state => ({ closers: { ...state.closers, [id]: close } })),

    unregister: (id) => set(state => {
        if (!state.closers[id]) return state;
        const next = { ...state.closers };
        Reflect.deleteProperty(next, id);
        return { closers: next };
    }),

    claim: (id) => {
        const { active, closers } = get();
        if (active === id) return;
        // 先关旧的：它的 closer 会走自己的关闭路径（动画、清理、focus 归还都由面板自己负责）。
        if (active) closers[active]?.();
        set({ active: id });
    },

    release: (id) => {
        if (get().active !== id) return;
        set({ active: null });
    },

    closeActive: () => {
        const { active, closers } = get();
        if (!active) return;
        closers[active]?.();
        set({ active: null });
    },
}));

/** For callers outside React (command palette, global hotkeys). */
export const claimFloatingLayer = (id: FloatingLayerId) => useFloatingLayerStore.getState().claim(id);
export const releaseFloatingLayer = (id: FloatingLayerId) => useFloatingLayerStore.getState().release(id);
export const closeActiveFloatingLayer = () => useFloatingLayerStore.getState().closeActive();
