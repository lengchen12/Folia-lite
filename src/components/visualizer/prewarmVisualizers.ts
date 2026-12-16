import { useVisualizerSettingsStore } from '../../stores/useVisualizerSettingsStore';
import { usePlaybackStore } from '../../stores/usePlaybackStore';
import { PlayerState } from '../../types';
import { VISUALIZER_REGISTRY, getVisualizerRegistryEntry, type VisualizerRegistryEntry } from './registry';

// src/components/visualizer/prewarmVisualizers.ts
// 让启动慢的歌词样式提前准备（entry 的 `prewarm`，definition.ts；比如雾笺在后台先编着色器），分两档：
// - 保存的样式：应用一启动就调（首屏加载遮罩还在），它马上要挂上；
// - 声明了 `prewarmWhenIdle` 的其他样式：首屏出来后再等一会儿，页面空闲时调，第一次切过去时就不用现准备。
// 都在主窗口里，各调一次。

/** 首屏出来后先等这么久再找空闲（C4：启动头一分钟留给库加载、封面解码与首轮绘制，别撞上）。 */
const IDLE_DELAY_MS = 60_000;
/** 一直不空闲时最多再等这么久，到点照样调。 */
const IDLE_TIMEOUT_MS = 10_000;
/** 正在播放时先不准备，隔一会儿再看（播放中编译着色器会抢帧）。 */
const PLAYBACK_RECHECK_MS = 5_000;

const run = (entry: VisualizerRegistryEntry) => {
    try {
        entry.prewarm?.();
    } catch (error) {
        console.warn(`[Visualizer] prewarm of ${entry.mode} failed`, error);
    }
};

/** 启动预热总开关（「动画与性能」→ 性能组，默认开）：关掉后两个入口都不做事，首次切过去现编。 */
const startupPrewarmEnabled = () => useVisualizerSettingsStore.getState().visualizerStartupPrewarm;

/** 保存的那个样式：主窗口启动时调一次（bootstrap.tsx）。 */
export const prewarmSavedVisualizer = (): void => {
    if (!startupPrewarmEnabled()) return;
    const { visualizerMode } = useVisualizerSettingsStore.getState();
    const entry = getVisualizerRegistryEntry(visualizerMode);
    // 存着的模式没注册时注册表退回默认样式：那不是保存的样式，不替它准备
    if (entry.mode !== visualizerMode) return;
    run(entry);
};

let idleScheduled = false;

const playbackActive = (): boolean => usePlaybackStore.getState().playerState === PlayerState.PLAYING;

/** 其他声明了 `prewarmWhenIdle` 的样式：首屏挂好时调（bootstrap.tsx），过一会儿等页面空闲再准备；再调（StrictMode 下 effect 跑两遍）不再排。 */
export const prewarmVisualizersWhenIdle = (): void => {
    if (idleScheduled) return;
    if (!startupPrewarmEnabled()) return;
    idleScheduled = true;
    const scheduleWhenQuiet = () => {
        if (!startupPrewarmEnabled()) return;
        if (playbackActive()) {
            setTimeout(scheduleWhenQuiet, PLAYBACK_RECHECK_MS);
            return;
        }
        const start = () => {
            const saved = useVisualizerSettingsStore.getState().visualizerMode;
            // 保存的样式启动时已经准备过
            for (const entry of VISUALIZER_REGISTRY) if (entry.prewarmWhenIdle && entry.mode !== saved) run(entry);
        };
        if (typeof globalThis.requestIdleCallback === 'function') globalThis.requestIdleCallback(start, { timeout: IDLE_TIMEOUT_MS });
        else start();
    };
    setTimeout(scheduleWhenQuiet, IDLE_DELAY_MS);
};
