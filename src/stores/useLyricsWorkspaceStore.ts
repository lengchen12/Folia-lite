import { create } from 'zustand';

// src/stores/useLyricsWorkspaceStore.ts
// 歌词工作台的一个开关与一个分区。工作台本身是浮层（见 useFloatingLayerStore 的
// 'lyrics-workspace'），这里只记「开着没」和「停在哪一区」：分区是用户此刻的意图，
// 命令面板的深链与胶囊槽位都只改这一个值。
//
// 五个分区按意图切，不按后端链路切：
// source（这首歌的歌词从哪来、谁生成）、content（翻译与注音）、timing（时间轴与逐字）、
// test（跟着音乐验一遍，并把草稿写进曲库）、style（样式在播放特效里管，这里只做跳转）。
// 原来的 output（保存与导出）已删除：导出格式只是「接线」，等元数据工作台来接；单曲导出仍从
// 播放页的歌词导出对话框走，工作台里不再重复一套按钮。
// batch（批量处理）是第六条平级的路，不是第五步：它整张歌单地跑，不针对当前这首歌。
export type LyricsWorkspaceSection = 'source' | 'content' | 'timing' | 'test' | 'style' | 'batch';

/** 第 3 步内部的两个页签：3a 自动生成逐字稿，3b 手打时间轴。 */
export type LyricsWorkspaceTimingMode = 'auto' | 'manual';

export const LYRICS_WORKSPACE_SECTIONS: readonly LyricsWorkspaceSection[] = [
    'source',
    'content',
    'timing',
    'test',
    'style',
    'batch',
];

type LyricsWorkspaceState = {
    open: boolean;
    section: LyricsWorkspaceSection;
    timingMode: LyricsWorkspaceTimingMode;
    /** 打开工作台；已开着时只切分区（不重复开）。 */
    openLyricsWorkspace: (section?: LyricsWorkspaceSection) => void;
    closeLyricsWorkspace: () => void;
    setSection: (section: LyricsWorkspaceSection) => void;
    setTimingMode: (mode: LyricsWorkspaceTimingMode) => void;
};

export const useLyricsWorkspaceStore = create<LyricsWorkspaceState>()(set => ({
    open: false,
    section: 'content',
    timingMode: 'auto',
    openLyricsWorkspace: section => set(state => ({ open: true, section: section ?? state.section, timingMode: 'auto' })),
    closeLyricsWorkspace: () => set({ open: false }),
    setSection: section => set({ section }),
    setTimingMode: timingMode => set({ timingMode }),
}));

// 非 React 入口：命令、槽位、面板按钮都从这里进。
export const openLyricsWorkspace = (section?: LyricsWorkspaceSection) =>
    useLyricsWorkspaceStore.getState().openLyricsWorkspace(section);

export const closeLyricsWorkspace = () => useLyricsWorkspaceStore.getState().closeLyricsWorkspace();

export const setLyricsWorkspaceSection = (section: LyricsWorkspaceSection) =>
    useLyricsWorkspaceStore.getState().setSection(section);
