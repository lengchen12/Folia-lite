import { ListMusic } from 'lucide-react';
import { defineCommand } from '../commandFactories';
import { useQueuePanelStore } from '../../../stores/useQueuePanelStore';
import type { CommandPaletteCommand } from '../types';

// src/components/command-palette/commands/queueCommand.ts
// 队列从「播放面板的一个页签」变成独立浮层（2026-11-21）。
//
// 同一个队列只有这一个界面：翻牌、拖拽、键盘移动都在浮层里；命令面板与胶囊槽位都只是
// 把浮层打开/收起，不再各自保留一套队列操作。
export const queueCommand: CommandPaletteCommand = defineCommand({
    id: 'queue',
    executeShortcut: 'q',
    group: 'playback',
    title: 'Queue',
    description: 'Open the floating play queue',
    keywords: ['queue', 'play queue', '播放队列', '队列', '播放队列列表', 'playQueue'],
    icon: ListMusic,
    isAvailable: () => true,
    openHotkey: { key: 'p', ctrl: true },
    execute: () => {
        // 2026-11-21：队列离开播放面板，成为独立浮层——从任何视图都能打开，
        // 不再受「非播放页就关面板」那条 effect 影响。
        // 再点一次就收起来：槽位与命令面板走同一条命令。
        useQueuePanelStore.getState().toggleQueuePanel();
        return true;
    },

});
