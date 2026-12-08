import type { LucideIcon } from 'lucide-react';

// src/components/command-palette/menus/paletteMenuTypes.ts
// 面板的两级结构：根层是八个菜单加三颗槽位，二级是某个菜单里的命令叶子。
//
// 这里刻意只描述「结构」——叶子指向哪个命令用 id，菜单怎么分组写死在 `paletteMenus.ts`。
// 命令本身仍然活在注册表里（`commandRegistry.ts`），执行逻辑、快捷键、可用性判定一概不变：
// 菜单只是给同一个命令换了个入口，不复制一份。

/** 二级里的一条命令叶子。`labelKey` 只在菜单里想换个说法时用，默认取命令自己的标题。 */
export type PaletteMenuLeaf = {
    kind: 'command';
    commandId: string;
    labelKey?: string;
};

/** 一级的一个菜单。`items` 是它二级的全部叶子，顺序即显示顺序。 */
export type PaletteMenu = {
    kind: 'menu';
    id: PaletteMenuId;
    titleKey: string;
    icon?: LucideIcon;
    items: PaletteMenuLeaf[];
};

/** 八个菜单的 id，顺序也是根层显示的近似顺序（真正的顺序由 `PALETTE_MENUS` 决定）。 */
export type PaletteMenuId =
    | 'playback'
    | 'queue'
    | 'library'
    | 'lyrics'
    | 'audio'
    | 'appearance'
    | 'data'
    | 'settings';

/** 层级状态：根层，或进到某个菜单里。 */
export type PaletteLevel = { kind: 'root' } | { kind: 'menu'; id: PaletteMenuId };

/** 根层那一刻看到的东西。菜单是主体，槽位与最近是上面那两条捷径。 */
export type PaletteRootModel = {
    menus: PaletteMenu[];
    pinned: PaletteMenuLeaf[];
    recent: PaletteMenuLeaf | null;
};
