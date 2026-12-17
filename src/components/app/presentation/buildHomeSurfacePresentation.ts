// src/components/app/presentation/buildHomeSurfacePresentation.ts

type BuildHomeSurfacePresentationInput = {
    currentView: string;
    isPanelOpen: boolean;
    /** 翻牌交接进 Lattice 期间（wallHandoffPresentation.keepsHome）：首页层留着、保持显示，Lattice 叠在上面落下来。 */
    keepsHomeForHandoff?: boolean;
};

// Derives independent mount and visibility state for the Home surface.
// 三个值各管一件事：
// - shouldKeepHomeMounted：首页外壳挂着（为假 350ms 后 Home 返回 null，surface / stage 一起卸载）；
// - shouldRevealHomeSurface：首页层看得见（visibility / 整层 opacity）；
// - shouldShowHomeSurface：首页可交互（isInteractive、pointer-events）。
// 设置弹窗盖在首页上时（2026-10-09，用户要求）：首页照常显示在半透明遮罩下面、只是不可交互——资料库原地留着，
// 关掉设置不重新淡入，bravais 实色墙也继续遮挡 visualizer（见 playerVisualizerMount）。
// 设置弹窗的不可交互不写在这里：由 HomeMountLayer 给首页层加 `inert`，避免整棵墙树跟着设置重渲染。
export const buildHomeSurfacePresentation = ({
    currentView,
    isPanelOpen,
    keepsHomeForHandoff = false,
}: BuildHomeSurfacePresentationInput) => {
    // Overlays may hide Home while it is active, but must not remount it from the player view.
    const shouldKeepHomeMounted = currentView === 'home' || keepsHomeForHandoff;
    const shouldShowHomeSurface = currentView === 'home' && !isPanelOpen;
    // 显示比可交互多一种情况：交接进 Lattice 时首页墙还看得见，但不接输入。设置弹窗盖着时由 inert 管。
    const shouldRevealHomeSurface = (currentView === 'home' && !isPanelOpen) || keepsHomeForHandoff;

    return {
        shouldKeepHomeMounted,
        shouldShowHomeSurface,
        shouldRevealHomeSurface,
    };
};
