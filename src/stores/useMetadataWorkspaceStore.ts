import { create } from 'zustand';

// src/stores/useMetadataWorkspaceStore.ts
// 元数据工作台的开关与分区。工作台本身是浮层（见 useFloatingLayerStore 的 'metadata-workspace'），
// 这里只记「开着没」和「停在哪一区」：分区是用户此刻的意图，命令面板与「⋯」菜单都只改这一个值。
//
// 三个分区按目的切，不按数据表切：
//   overview（总览）—— 曲库每一行的内嵌元数据、歌词三态与已固化的产物，用来「看」和「找」；
//   issues（缺失筛查）—— 同一批行的毛病清单，用来「修」；
//   artists（歌手）—— 每位歌手的简介与照片：简介是唯一一段「我们自己写」的文本，照片是每歌手一目录的图库。
export type MetadataWorkspaceSection = 'overview' | 'issues' | 'artists';

export const METADATA_WORKSPACE_SECTIONS: readonly MetadataWorkspaceSection[] = [
    'overview',
    'issues',
    'artists',
];

type MetadataWorkspaceState = {
    open: boolean;
    section: MetadataWorkspaceSection;
    /** 打开的瞬间要选中的歌手：歌手页与集合菜单的「编辑」都从这里进来。 */
    focusArtistId: string | null;
    /** 打开工作台；已开着时只切分区（不重复开）。 */
    openMetadataWorkspace: (section?: MetadataWorkspaceSection) => void;
    closeMetadataWorkspace: () => void;
    setSection: (section: MetadataWorkspaceSection) => void;
    openArtistInWorkspace: (entityId: string) => void;
    clearFocusedArtist: () => void;
};

export const useMetadataWorkspaceStore = create<MetadataWorkspaceState>()(set => ({
    open: false,
    section: 'overview',
    focusArtistId: null,
    openMetadataWorkspace: section => set(state => ({ open: true, section: section ?? state.section })),
    closeMetadataWorkspace: () => set({ open: false }),
    setSection: section => set({ section }),
    openArtistInWorkspace: entityId => set({ open: true, section: 'artists', focusArtistId: entityId }),
    clearFocusedArtist: () => set({ focusArtistId: null }),
}));

// 非 React 入口：命令、「⋯」菜单、面板按钮都从这里进。
export const openMetadataWorkspace = (section?: MetadataWorkspaceSection) =>
    useMetadataWorkspaceStore.getState().openMetadataWorkspace(section);

export const closeMetadataWorkspace = () => useMetadataWorkspaceStore.getState().closeMetadataWorkspace();

export const setMetadataWorkspaceSection = (section: MetadataWorkspaceSection) =>
    useMetadataWorkspaceStore.getState().setSection(section);

/** 非 React 入口：库里任何一处「编辑歌手」都走这里，落到工作台的歌手分区并选中那位。 */
export const openArtistInWorkspace = (entityId: string) =>
    useMetadataWorkspaceStore.getState().openArtistInWorkspace(entityId);
