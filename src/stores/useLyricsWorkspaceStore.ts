import { create } from 'zustand';

// src/stores/useLyricsWorkspaceStore.ts
// 歌词工作台的一个开关、一种模式与一个分区。工作台本身是浮层（见 useFloatingLayerStore 的
// 'lyrics-workspace'），这里只记「开着没」「是逐字稿还是翻译」「停在哪一区」。
//
// 两种模式不是两套数据：草稿（.fia）、曲库里的原文与译文都是同一份，模式只决定把哪些分区
// 摆出来。逐字稿只做逐字与时间轴，译文只读；翻译只做译文与双语修复，不碰时间轴。
// 分区按意图切，不按后端链路切：
// source（这首歌的歌词从哪来、谁生成）、content（逐字稿里是草稿与注音，翻译里是译文）、
// timing（时间轴与逐字，只在逐字稿里出现）、test（跟着音乐验一遍，并把草稿写进曲库）、
// batch（逐字稿这条线上的整张歌单批处理）、style（样式在歌词可视化里管，这里只做跳转）。
// 批量翻译整条链已移除（2026-12-11），batch 只服务逐字稿。
export type LyricsWorkspaceSection = 'select' | 'source' | 'content' | 'timing' | 'test' | 'batch' | 'style';

/** 第 3 步内部的两个页签：3a 自动生成逐字稿，3b 手打时间轴。 */
export type LyricsWorkspaceTimingMode = 'auto' | 'manual';

/** 工作台的两种模式：逐字稿与翻译。 */
export type LyricsWorkspaceMode = 'timing' | 'translation';

export const LYRICS_TIMING_SECTIONS: readonly LyricsWorkspaceSection[] = [
    'source',
    'timing',
    'content',
    'test',
    'batch',
    'style',
];

export const LYRICS_TRANSLATION_SECTIONS: readonly LyricsWorkspaceSection[] = [
    'select',
    'source',
    'content',
    'test',
];

export const sectionsForMode = (mode: LyricsWorkspaceMode): readonly LyricsWorkspaceSection[] =>
    mode === 'translation' ? LYRICS_TRANSLATION_SECTIONS : LYRICS_TIMING_SECTIONS;

export const isSectionInMode = (mode: LyricsWorkspaceMode, section: LyricsWorkspaceSection): boolean =>
    sectionsForMode(mode).includes(section);

/** The song the translation workspace is working on, for display only. */
export type LyricsWorkspaceSong = { id: string; title: string; artist: string };

type LyricsWorkspaceState = {
    open: boolean;
    /** 卡片式歌词工作台导航浮窗。 */
    hubOpen: boolean;
    /** AMLL 在线歌词源浮窗。 */
    amllSourceOpen: boolean;
    /** 批量导出逐字稿占位浮窗。 */
    batchExportOpen: boolean;
    mode: LyricsWorkspaceMode;
    section: LyricsWorkspaceSection;
    /** Translation mode's target song: picked from the library, not the playing one. */
    translationSong: LyricsWorkspaceSong | null;
    timingMode: LyricsWorkspaceTimingMode;
    /** 打开工作台；已开着时只切模式与分区（不重复开）。 */
    openLyricsWorkspace: (mode?: LyricsWorkspaceMode, section?: LyricsWorkspaceSection) => void;
    closeLyricsWorkspace: () => void;
    openLyricsHub: () => void;
    closeLyricsHub: () => void;
    openAmllSource: () => void;
    closeAmllSource: () => void;
    openBatchExport: () => void;
    closeBatchExport: () => void;
    returnToLyricsHub: () => void;
    setSection: (section: LyricsWorkspaceSection) => void;
    setTimingMode: (mode: LyricsWorkspaceTimingMode) => void;
    selectTranslationSong: (song: LyricsWorkspaceSong | null) => void;
};

export const useLyricsWorkspaceStore = create<LyricsWorkspaceState>()(set => ({
    open: false,
    hubOpen: false,
    amllSourceOpen: false,
    batchExportOpen: false,
    mode: 'timing',
    section: 'content',
    timingMode: 'auto',
    translationSong: null,
    openLyricsWorkspace: (mode, section) => set(state => {
        const nextMode = mode ?? state.mode;
        const wanted = section ?? state.section;
        // 分区只在模式允许时保留，否则回到「草稿 / 选歌」，避免切模式后落在空区。
        const kept = isSectionInMode(nextMode, wanted)
            ? wanted
            : nextMode === 'translation' ? 'select' : 'content';
        // 翻译这一侧没有目标歌时，任何一页都无从下手：先回选歌。
        const needsPick = nextMode === 'translation' && !state.translationSong;
        return {
            open: true,
            hubOpen: false,
            amllSourceOpen: false,
            batchExportOpen: false,
            mode: nextMode,
            section: needsPick ? 'select' : kept,
            timingMode: nextMode === 'timing' ? 'auto' : state.timingMode,
        };
    }),
    closeLyricsWorkspace: () => set({ open: false }),
    openLyricsHub: () => set({ open: false, hubOpen: true, amllSourceOpen: false, batchExportOpen: false }),
    closeLyricsHub: () => set({ hubOpen: false }),
    openAmllSource: () => set({ open: false, hubOpen: false, amllSourceOpen: true, batchExportOpen: false }),
    closeAmllSource: () => set({ amllSourceOpen: false }),
    openBatchExport: () => set({ open: false, hubOpen: false, amllSourceOpen: false, batchExportOpen: true }),
    closeBatchExport: () => set({ batchExportOpen: false }),
    returnToLyricsHub: () => set({ open: false, hubOpen: true, amllSourceOpen: false, batchExportOpen: false }),
    setSection: section => set({ section }),
    setTimingMode: timingMode => set({ timingMode }),
    selectTranslationSong: translationSong => set({ translationSong }),
}));

// 非 React 入口：命令、槽位、面板按钮都从这里进。
// 老调用点只传分区，语义是「打开逐字稿并停在这一区」，所以默认按逐字稿解释。
export const openLyricsWorkspace = (section?: LyricsWorkspaceSection) =>
    useLyricsWorkspaceStore.getState().openLyricsWorkspace('timing', section);

export const openLyricsTranslationWorkspace = (section?: LyricsWorkspaceSection) =>
    useLyricsWorkspaceStore.getState().openLyricsWorkspace('translation', section);

export const closeLyricsWorkspace = () => useLyricsWorkspaceStore.getState().closeLyricsWorkspace();

export const openLyricsHub = () => useLyricsWorkspaceStore.getState().openLyricsHub();
export const closeLyricsHub = () => useLyricsWorkspaceStore.getState().closeLyricsHub();
export const openAmllSource = () => useLyricsWorkspaceStore.getState().openAmllSource();
export const closeAmllSource = () => useLyricsWorkspaceStore.getState().closeAmllSource();
export const openBatchExport = () => useLyricsWorkspaceStore.getState().openBatchExport();
export const closeBatchExport = () => useLyricsWorkspaceStore.getState().closeBatchExport();
export const returnToLyricsHub = () => useLyricsWorkspaceStore.getState().returnToLyricsHub();

export const setLyricsWorkspaceSection = (section: LyricsWorkspaceSection) =>
    useLyricsWorkspaceStore.getState().setSection(section);

/** Non-React entry: clicking a row on the picker step lands here. */
export const selectTranslationSong = (song: LyricsWorkspaceSong | null) =>
    useLyricsWorkspaceStore.getState().selectTranslationSong(song);
