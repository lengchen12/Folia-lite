import type { VisualizerBackgroundMode } from '../types';

// src/utils/randomVisualizerBackgrounds.ts
// 背景的随机池：哪些背景参与，以及一首歌抽到哪一个。
//
// 抽签是**确定性**的（按歌曲键哈希），不写状态、不依赖 effect：同一首歌永远是同一个背景，
// 来回切歌不会重摇，React 严格模式重放也不会换。样式随机的旧实现是写状态的，切页会重摇，
// 这里不重复那个毛病。

/** 归一化存储/导入来的池子：只留非空字符串，去重，保持顺序。 */
export const normalizeRandomVisualizerBackgroundModes = (
    value: unknown,
): VisualizerBackgroundMode[] => {
    if (!Array.isArray(value)) {
        return [];
    }
    const seen = new Set<string>();
    const modes: VisualizerBackgroundMode[] = [];
    for (const entry of value) {
        if (typeof entry !== 'string' || entry.length === 0 || seen.has(entry)) {
            continue;
        }
        seen.add(entry);
        modes.push(entry);
    }
    return modes;
};

/** FNV-1a：短字符串上足够散，且不依赖平台。 */
const hashOf = (text: string): number => {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
};

/**
 * 这首歌抽到的背景。
 *
 * 池子空 → null（调用方保持原背景）；池子只有一个 → 就是它；否则按歌曲键在池子里取一个。
 * `songKey` 用 `getPlaybackSongKey` 的结果（本地歌是 `local:<songId>`），没有歌时用空串，
 * 于是「没有歌」也有一个稳定的选择，不会闪。
 */
export const pickRandomVisualizerBackground = (
    modes: readonly VisualizerBackgroundMode[],
    songKey: string | null,
): VisualizerBackgroundMode | null => {
    if (modes.length === 0) {
        return null;
    }
    if (modes.length === 1) {
        return modes[0];
    }
    return modes[hashOf(songKey ?? '') % modes.length];
};
