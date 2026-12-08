import { useEffect, useRef } from 'react';
import {
    useFloatingLayerStore,
    type FloatingLayerId,
} from '../../stores/useFloatingLayerStore';

// src/components/floating-base/useFloatingPanelHost.ts
//
// 每个临时浮层都挂一次这个 hook，就得到「最多开一个」的行为：
//   - 自己打开时 claim()，顶掉上一个（上一个自己关掉自己）；
//   - 自己关掉时 release()；
//   - 卸载时把注册的 closer 撤掉。
//
// Esc 不在这里处理：每个面板的 Esc 语义不同（有的要层层退出、有的要先收输入框焦点），
// 统一在容器里抢键反而会破坏它们各自的阶梯。
type Options = {
    id: FloatingLayerId;
    open: boolean;
    onClose: () => void;
};

export const useFloatingPanelHost = ({ id, open, onClose }: Options): void => {
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;

    useEffect(() => {
        const store = useFloatingLayerStore.getState();
        // 不打开时也登记：被别人 claim 时，只有当前 active 才会被调用，
        // 但 effect 的执行顺序不受我们控制，先登记永远安全。
        store.register(id, () => onCloseRef.current());
        return () => {
            useFloatingLayerStore.getState().unregister(id);
        };
    }, [id]);

    useEffect(() => {
        if (!open) {
            useFloatingLayerStore.getState().release(id);
            return;
        }
        useFloatingLayerStore.getState().claim(id);
    }, [id, open]);
};
