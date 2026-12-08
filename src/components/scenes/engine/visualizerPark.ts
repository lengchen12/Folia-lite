// src/components/scenes/engine/visualizerPark.ts
// 播放页被卡片墙完全盖住时，可视化宿主仍然挂着（挂一次很贵），但**不该继续处理尺寸变化**：
// 每次 resize 都会重建渲染表面，而这时它根本没人看得见。这里把「停靠」状态放在模块里，
// 让 SceneHost 与 App 不必为了一个布尔值互相穿参数；恢复显示时把最后一次量到的尺寸补上一次。
type VisualizerSize = { width: number; height: number; dpr: number };

let parked = false;
let pending: VisualizerSize | null = null;
let applier: ((size: VisualizerSize) => void) | null = null;

export const registerVisualizerResize = (apply: (size: VisualizerSize) => void) => {
    applier = apply;
    return () => {
        if (applier === apply) applier = null;
    };
};

/** true = 尺寸变化先记下来，别真的去重建表面。 */
export const requestVisualizerResize = (size: VisualizerSize) => {
    if (parked) {
        pending = size;
        return false;
    }
    applier?.(size);
    return true;
};

export const setVisualizerParked = (next: boolean) => {
    if (parked === next) return;
    parked = next;
    if (next || !pending) return;
    const size = pending;
    pending = null;
    applier?.(size);
};

export const isVisualizerParked = () => parked;
