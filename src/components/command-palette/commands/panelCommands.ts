import { BarChart3, Info, PanelRight, Sparkles } from 'lucide-react';
import type { CommandPaletteCommand } from '../types';
import { createPanelCommand, defineCommand } from '../commandFactories';
import { openPanelTab } from '../openPanelTab';
import { useEffectsPanelStore } from '../../../stores/useEffectsPanelStore';
import { openSettings } from '../../../stores/useSettingsModalStore';

// src/components/command-palette/commands/panelCommands.ts
// Commands in the `panel` group: opening the unified side panel on a given tab, toggling the panel
// itself, and the two player-page switches that used to live only inside it (transparent background,
// animation intensity). The panel's gear is gone, so `panel-open` is its keyboard/palette entry.

export const panelCommands: CommandPaletteCommand[] = [
    createPanelCommand('cover', 'Panel: cover', 'Open the cover panel tab', ['cover panel', '封面'], undefined, { executeShortcut: 'c' }),
    // 面板的定位从 2026-11-21 起是「歌曲信息」：队列搬去了悬浮面板，槽位上那颗新动作就是它。
    defineCommand({
        id: 'panel-song-info',
        group: 'panel',
        scope: 'player-surface',
        title: 'Song info panel',
        description: 'Open the song info panel on the playing page',
        keywords: ['song info', 'info panel', '歌曲信息', '信息面板'],
        icon: Info,
        execute: (_input, context) => {
            openPanelTab(context, 'cover');
            return true;
        },
    }),
    defineCommand({
        id: 'panel-effects-detail',
        group: 'panel',
        title: 'Playback effects details',
        description: 'Open the full effects workbench: lyrics animation, background, fonts, subtitles',
        keywords: ['effects detail', 'effects workbench', '播放特效详情', '特效详情', '歌词样式', '外观详情'],
        icon: Sparkles,
        execute: () => {
            // 工作台是设置弹窗里的一个子窗口：从这个命令进去就是它，不用先在外观页里找那一行。
            openSettings('options', 'visualizer', 'visualizer');
            return true;
        },
    }),
    createPanelCommand('history', 'Panel: history', 'Open the listening history tab', ['history panel', 'listening history', '历史', '收听历史'], BarChart3),
    createPanelCommand('params', 'Panel: params', 'Open the file and audio params tab', ['params panel', 'audio params', 'file info', '参数面板', '音频参数', '文件参数']),
    defineCommand({
        id: 'panel-open',
        group: 'panel',
        scope: 'player-surface',
        title: 'Toggle player panel',
        description: 'Open or close the side panel on the playing page',
        // No bare `panel` keyword: an exact trigger would outrank the remembered tab commands that
        // share the same word, and those are the ones users repeat.
        keywords: ['open panel', 'close panel', 'side panel', '播放面板', '开合面板', '侧栏'],
        icon: PanelRight,
        execute: (_input, context) => {
            // Functional update: the command runs from the palette, whose snapshot of isPanelOpen
            // may already be a render behind.
            context.panel.setIsPanelOpen(open => !open);
            return true;
        },
    }),
    defineCommand({
        id: 'player-transparent-background-toggle',
        group: 'settings',
        scope: 'player-surface',
        title: 'Transparent player background',
        description: 'Toggle the transparent background of the playing page',
        keywords: ['transparent', 'transparency', 'player background', '透明', '透明背景', '播放页透明'],
        execute: (_input, context) => {
            // The handoff in App.tsx is the same store toggle the panel switch used: it flips
            // usePlayerChromeSettingsStore.handleToggleTransparentPlayerBackground and rebuilds the
            // Electron window around it, which a raw store write would skip.
            context.settings.toggleTransparentBackground();
            return true;
        },
    }),
    defineCommand({
        id: 'animation-intensity-cycle',
        group: 'settings',
        scope: 'player-surface',
        title: 'Animation intensity',
        description: 'Cycle lyric animation intensity: calm, normal, chaotic',
        keywords: ['animation', 'intensity', 'motion', '动画强度', '动效', '动画'],
        icon: Sparkles,
        execute: (_input, context) => {
            context.settings.cycleAnimationIntensity();
            return true;
        },
    }),
    defineCommand({
        id: 'panel-effects',
        group: 'panel',
        // 不加 scope：这只壳挂在 App 上，首页/墙面/播放页都能开（播放队列那只也是这样）。
        title: 'Playback effects panel',
        description: 'Scene, lyric look, background type and the sound chain',
        keywords: ['effects', 'playback effects', 'scene', 'lyric look', 'background', '播放特效', '特效', '场景', '歌词样式', '背景'],
        icon: Sparkles,
        execute: () => {
            useEffectsPanelStore.getState().toggleEffectsPanel();
            return true;
        },
    }),
];
