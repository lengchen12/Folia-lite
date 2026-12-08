import { useShallow } from 'zustand/react/shallow';
import type { SongResult, VisualizerBackgroundMode } from '../../types';
import { pickRandomVisualizerBackground } from '../../utils/randomVisualizerBackgrounds';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import { useVisualizerSettingsStore } from '../../stores/useVisualizerSettingsStore';

// src/components/visualizer/useRandomBackgroundMode.ts
// 每首歌一个背景：背景页打开「随机背景」后，本曲用池子里的哪一个。
//
// 只给渲染层用（useVisualizerRendererModel 把它盖到 backgroundConfig.mode 上），设置页继续
// 显示「用户选的」那个背景，于是翻背景瓦片时预览不会跟着乱跳。

export const useRandomBackgroundMode = (
    song: SongResult | null | undefined,
): VisualizerBackgroundMode | null => {
    const { enabled, modes } = useVisualizerSettingsStore(useShallow(state => ({
        enabled: state.randomBackgroundModePerSong,
        modes: state.randomBackgroundModes,
    })));
    if (!enabled) {
        return null;
    }
    return pickRandomVisualizerBackground(modes, song ? getPlaybackSongKey(song) : null);
};
