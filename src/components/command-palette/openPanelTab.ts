// src/components/command-palette/openPanelTab.ts
// 「打开播放面板的某一页」这一件事的唯一实现。
//
// 面板长在播放页上：App.tsx 有一条「不在播放页就把面板收起来」的规则
// （currentView !== 'player' && isPanelOpen → setIsPanelOpen(false)）。于是从首页、
// 墙面或看板里点「播放队列」时，面板刚开就被那条规则关掉，用户看到的是「有时候打不开」。
//
// 两次写都发生在同一个事件里，React 会把它们批进同一次渲染，所以中间不会闪一下首页。

import type { PanelTab } from '../UnifiedPanel';
import type { CommandPaletteContext } from './types';

export const openPanelTab = (context: CommandPaletteContext, tab: PanelTab): void => {
    if (context.scope.view !== 'player') {
        context.navigation.navigateToPlayer();
    }
    context.panel.setPanelTab(tab);
    context.panel.setIsPanelOpen(true);
};
