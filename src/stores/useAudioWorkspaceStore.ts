import { create } from 'zustand';

// src/stores/useAudioWorkspaceStore.ts
// 音频处理工作台的一个开关与一个分区。工作台本身是浮层（见 useFloatingLayerStore 的
// 'audio-workspace'），这里只记「开着没」和「停在哪个分区」：分区是用户此刻的意图，
// 命令面板的深链与快速条都只改这一个值。
//
// 七个分区按意图分，不按后端链路分：
// listening（均衡与效果：开关 / 预设 / 均衡 / 效果）、loudness（响度：ReplayGain 与应用增益）、
// remix（人声与伴奏：分轨、场景与节拍特效）、
// flow（衔接：淡入淡出、交叉淡化、智能过渡、过渡动画）、inspect（看这首：波形、节拍网格、
// 逐字对齐、HiFi 影子频谱）、output（输出：路由、设备、独占、DoP、软件音量、格式兼容）、
// batch（批量伴奏：按歌单逐首生成去掉人声的 WAV）。

export type AudioWorkspaceSection = 'listening' | 'loudness' | 'remix' | 'flow' | 'inspect' | 'output' | 'batch';

export const AUDIO_WORKSPACE_SECTIONS: readonly AudioWorkspaceSection[] = [
    'listening',
    'loudness',
    'remix',
    'flow',
    'inspect',
    'output',
    'batch',
];

type AudioWorkspaceState = {
    open: boolean;
    section: AudioWorkspaceSection;
    /** 打开工作台；已开着时只切分区（不重复开）。 */
    openAudioWorkspace: (section?: AudioWorkspaceSection) => void;
    closeAudioWorkspace: () => void;
    setSection: (section: AudioWorkspaceSection) => void;
};

export const useAudioWorkspaceStore = create<AudioWorkspaceState>()(set => ({
    open: false,
    section: 'listening',
    openAudioWorkspace: section => set(state => ({ open: true, section: section ?? state.section })),
    closeAudioWorkspace: () => set({ open: false }),
    setSection: section => set({ section }),
}));

// 非 React 入口：命令、槽位、胶囊按钮都从这里进。
export const openAudioWorkspace = (section?: AudioWorkspaceSection) =>
    useAudioWorkspaceStore.getState().openAudioWorkspace(section);

export const closeAudioWorkspace = () => useAudioWorkspaceStore.getState().closeAudioWorkspace();

export const setAudioWorkspaceSection = (section: AudioWorkspaceSection) =>
    useAudioWorkspaceStore.getState().setSection(section);
