import { useVisualizerSettingsStore } from '../../../stores/useVisualizerSettingsStore';
import { resolveCanvasPixelCap } from '../../../utils/lyricRenderQuality';

/**
 * 这台机器上「像素上限」实际生效的值（utils/lyricRenderQuality.ts）。
 *
 * 样式内部算画布像素比时把它当 `resolveLyricPixelRatio(base, scale, cap)` 的第三个参数；
 * 订阅了设置，所以改挡位会让组件重渲染、下一帧就按新的上限重设画布。
 */
export const useCanvasPixelCap = (): number => {
    const cap = useVisualizerSettingsStore(state => state.canvasDprCap);
    const devicePixelRatio = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
    return resolveCanvasPixelCap(cap, devicePixelRatio);
};

/**
 * 非 React 的运行时（Pixi / WebGL / r3f 创建器）在算画布尺寸时用这个：读当前设置，别把值存下来。
 * 样式内部每次 resize 都会重算分辨率，所以改挡位后下一次 resize / 切歌 / 切样式就按新上限走。
 */
export const readCanvasPixelCap = (): number => {
    const cap = useVisualizerSettingsStore.getState().canvasDprCap;
    const devicePixelRatio = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
    return resolveCanvasPixelCap(cap, devicePixelRatio);
};
