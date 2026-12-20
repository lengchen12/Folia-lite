import { ALL_COMMAND_PALETTE_COMMANDS } from '../commands';
import type { CommandPaletteCommand } from '../types';
import type { PaletteMenu, PaletteMenuId } from './paletteMenuTypes';

/**
 * 命令面板的一级分组。
 *
 * 分两层看：`menuIdForCommand` 回答「这条命令属于哪一家」（规则制，214 条全有归属，
 * 新命令不会掉出去）；`PALETTE_MENU_PICKS` 回答「这一家先摆哪几条」（人工挑，每组不超过
 * `MENU_LEAF_LIMIT` 条）。
 *
 * 为什么菜单只摆精选：面板里现在有两百多条命令，八组平摊也还有二十多条，扫一遍就得滚。
 * 一级菜单是「常用的门」，不是目录——真正的目录是搜索框（它索引全部命令）与根层的
 * 「全部命令」。所以菜单静置时只摆手挑的十来条；一旦开始打字，`levelRows` 会回到
 * `menuIdForCommand` 的全家桶里找，不会因为没被挑中就搜不到。
 */
export const MENU_LEAF_LIMIT = 12;

// Inside a menu the leaves are ordered the way someone looks for them: the action first, then the
// panels and pickers it opens, and the "open the settings for this" deep links last. The order here
// is the order on screen; menus themselves are not sorted at runtime.
const PALETTE_MENU_PICKS: Partial<Record<string, PaletteMenuId>> = {
    // 播放控制：最常按的那几颗，加两个不进队列的临时动作。
    'playback-toggle': 'playback',
    'playback-next': 'playback',
    'playback-prev': 'playback',
    'playback-loop': 'playback',
    'playback-like': 'playback',
    'playback-mute': 'playback',
    'playback-volume': 'playback',
    'playback-volume-up': 'playback',
    'playback-volume-down': 'playback',
    'playback-equalizer': 'playback',
    'playback-toggle-pure-music': 'playback',
    'sleep-timer': 'playback',

    // 队列：看队列、改队列、清队列。
    'queue': 'queue',
    'panel-queue': 'queue',
    'queue-keep-open': 'queue',
    'playback-clear-queue': 'queue',
    'playback-add-to-playlist': 'queue',
    'playback-replaygain-off': 'queue',
    'playback-replaygain-auto': 'queue',
    'automix-toggle': 'queue',
    'transition-mode-crossfade': 'queue',
    'transition-mode-automix': 'queue',
    'transition-performance-toggle': 'queue',
    'panel-song-info': 'queue',

    // 曲库与导航：去哪、怎么看、怎么重扫。
    'search-current': 'library',
    'search-local': 'library',
    'navigate-home': 'library',
    'navigate-player': 'library',
    'navigate-lattice': 'library',
    'locate-playing-song': 'library',
    'grid-toggle-track-list': 'library',
    'grid-sort-album-track': 'library',
    'directory-play-selection': 'library',
    'artist-play-top-songs': 'library',
    'settings-library-suite': 'library',
    'home-local': 'library',

    // 歌词：渲染、偏移、导出。
    'settings-lyrics-renderer': 'lyrics',
    'settings-lyric-render-quality': 'lyrics',
    'settings-global-lyric-offset': 'lyrics',
    'lyric-segmentation': 'lyrics',
    'lyric-staff-policy-cycle': 'lyrics',
    'lyric-staff-absorb-cycle': 'lyrics',
    'auto-ai-lyric-segmentation-toggle': 'lyrics',
    'export-current-lyrics-lrc': 'lyrics',
    'export-current-lyrics-fia': 'lyrics',
    'export-lyric-cache': 'lyrics',

    // 音质与输出：HiFi、分轨。
    'hifi-toggle': 'audio',
    'hifi-settings': 'audio',
    'hifi-signal-path': 'audio',
    'hifi-exclusive-toggle': 'audio',
    'audio-open': 'audio',
    'audio-open-listening': 'audio',
    'audio-open-loudness': 'audio',
    'audio-open-output': 'audio',
    'audio-open-batch': 'audio',
    'stem-mixer-toggle': 'audio',
    'stem-mixer-karaoke': 'audio',

    // 外观与动效：可视化、背景、主题、墙面。
    'visualizer-picker': 'appearance',
    'background-picker': 'appearance',
    'theme-source-cover': 'appearance',
    'theme-quick-editor': 'appearance',
    'settings-theme-presets': 'appearance',
    'settings-theme-park': 'appearance',
    'settings-bravais': 'appearance',
    'settings-visualizer': 'appearance',
    'panel-effects': 'appearance',
    'wall-look-cycle': 'appearance',
    'wall-lights-toggle': 'appearance',
    'animation-intensity-cycle': 'appearance',

    // 数据与备份：存储、扫描、导出、面板自身。
    'settings-storage': 'data',
    'settings-local-library-watch': 'data',
    'grid-resync-folder': 'data',
    'grid-resync-all-folders': 'data',
    'grid-organize-song-info': 'data',
    'grid-export-playlist': 'data',
    'settings-pinned-commands': 'data',
    'settings-global-shortcuts': 'data',
    'settings-help': 'data',
    'settings-options': 'data',

    // 设置深链：剩下那些「打开设置某一页/某一行」的入口。
    'settings-appearance': 'settings',
    'settings-general': 'settings',
    'settings-playback': 'settings',
    'settings-audio-output': 'settings',
    'settings-interaction': 'settings',
    'settings-graphics': 'settings',
    'settings-desktop': 'settings',
    'settings-integration': 'settings',
    'settings-player-control-slots': 'settings',
    'settings-wallpaper-mode': 'settings',
    'settings-language-system': 'settings',
    'settings-lab': 'settings',
};

const PALETTE_MENU_PREFIXES: ReadonlyArray<readonly [string, PaletteMenuId]> = [
    ['playback-', 'playback'],
    ['sleep-timer', 'playback'],
    ['queue-', 'queue'],
    ['transition-', 'queue'],
    ['automix-', 'queue'],
    ['visualizer-', 'appearance'],
    ['background-', 'appearance'],
    ['smart-beat-', 'appearance'],
    ['scene-', 'appearance'],
    ['lattice-', 'appearance'],
    ['wall-', 'appearance'],
    ['theme-', 'appearance'],
    ['video-layer-', 'appearance'],
    ['lyric-', 'lyrics'],
    ['auto-ai-lyric-', 'lyrics'],
    ['audio-', 'audio'],
    ['stem-mixer-', 'audio'],
    ['hifi-', 'audio'],
    ['desktop-', 'settings'],
    ['gpu-preference-', 'settings'],
    ['settings-', 'settings'],
];

const menus: ReadonlyArray<{ id: PaletteMenuId; titleKey: string }> = [
    { id: 'playback', titleKey: 'commandPalette.menus.playback' },
    { id: 'queue', titleKey: 'commandPalette.menus.queue' },
    { id: 'library', titleKey: 'commandPalette.menus.library' },
    { id: 'lyrics', titleKey: 'commandPalette.menus.lyrics' },
    { id: 'audio', titleKey: 'commandPalette.menus.audio' },
    { id: 'appearance', titleKey: 'commandPalette.menus.appearance' },
    { id: 'data', titleKey: 'commandPalette.menus.data' },
    { id: 'settings', titleKey: 'commandPalette.menus.settings' },
];

/** 曲库系的前缀单独一组，因为它们大多不是 `settings-` 开头。 */
const LIBRARY_PREFIXES: ReadonlyArray<string> = [
    'grid-', 'directory-', 'artist-', 'library-', 'local-library-', 'settings-library-',
    'settings-grid', 'home-', 'settings-home', 'settings-pinned',
];

export const menuIdForCommand = (commandId: string): PaletteMenuId => {
    const picked = PALETTE_MENU_PICKS[commandId];
    if (picked) {
        return picked;
    }
    if (LIBRARY_PREFIXES.some(prefix => commandId.startsWith(prefix))) {
        return 'library';
    }
    for (const [prefix, menuId] of PALETTE_MENU_PREFIXES) {
        if (commandId.startsWith(prefix)) {
            return menuId;
        }
    }
    return 'settings';
};

const commandById = new Map(ALL_COMMAND_PALETTE_COMMANDS.map(command => [command.id, command]));

/** 菜单静置时摆出来的叶子：只有手挑的，顺序按 `PALETTE_MENU_PICKS` 的书写顺序。 */
const commandsByMenu = (): Map<PaletteMenuId, CommandPaletteCommand[]> => {
    const grouped = new Map<PaletteMenuId, CommandPaletteCommand[]>();
    for (const menu of menus) {
        grouped.set(menu.id, []);
    }
    for (const [commandId, menuId] of Object.entries(PALETTE_MENU_PICKS)) {
        const command = commandById.get(commandId);
        if (!command || !menuId) {
            continue;
        }
        grouped.get(menuId)?.push(command);
    }
    return grouped;
};

const groupedCommands = commandsByMenu();

export const PALETTE_MENU_IDS: readonly PaletteMenuId[] = menus.map(menu => menu.id);

export const PALETTE_MENUS: readonly PaletteMenu[] = menus.map(menu => ({
    kind: 'menu',
    id: menu.id,
    titleKey: menu.titleKey,
    items: (groupedCommands.get(menu.id) ?? []).map(command => ({
        kind: 'command',
        commandId: command.id,
    })),
}));

export const paletteMenuById = (id: PaletteMenuId): PaletteMenu | null => (
    PALETTE_MENUS.find(menu => menu.id === id) ?? null
);

/** 面板根层用不到全部叶子，但测试与「全部命令」复用这一份展开结果。 */
export const paletteMenuLeaves = (): string[] => PALETTE_MENUS.flatMap(menu => menu.items.map(item => item.commandId));

/** 某个菜单的「全家桶」：不挑不拣，按 `menuIdForCommand` 全归拢，供二级里打字时用。 */
export const commandIdsInMenu = (id: PaletteMenuId): string[] => (
    ALL_COMMAND_PALETTE_COMMANDS.filter(command => menuIdForCommand(command.id) === id).map(command => command.id)
);
