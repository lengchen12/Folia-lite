import { Blinds, Lightbulb, Palette } from 'lucide-react';
import type { CommandPaletteCommand } from '../types';
import { defineCommand } from '../commandFactories';
import { LIBRARY_WALL_LOOKS, type LibraryWallLook } from '../../../utils/libraryWallLook';
import { useLatticeSettingsStore } from '../../../stores/useLatticeSettingsStore';
import { isLibraryWallLookCommandAvailable } from './libraryWallLookCommands';

// src/components/command-palette/commands/wallCommands.ts
// 海报墙右下角那颗胶囊原来右半边（齿轮 → 工具面板）里没有别处入口的三样，搬成命令（settings 组，与 library-wall-* 系列同组）：
// - wall-look-cycle：墙面外观 Solid / Partial / Clear 循环（bravais 的 libraryWallLook），等价于面板里「墙面外观」那一行；
//   档位顺序与 nextWallLook（suites/bravais/bravaisLook.ts）一致，但那条在 suite 里，components 不能 import
//   （test/unit/library/layerBoundaries.test.ts），所以这里按 LIBRARY_WALL_LOOKS 自己算下一档。
// - wall-poster-tint-toggle：海报叠色开关（latticePosterTintEnabled）。
// - wall-lights-toggle：开灯 / 关灯（useLatticeSettingsStore.handleToggleLatticeLights），原来在工具面板的灯光行。
// 可用性与面板里一致：透光档位只在 bravais 生效时才有意义（与 library-wall-* 同一个谓词）；叠色与灯光两面墙都在用，不另加门槛。
// 文案：与其它命令文件一样，title / description 写英文字面量（只作 fallback），翻译住在
// locale 的 commandPalette.commands.<id>.title|description（commandText.ts 先取后者）。

/** 下一档透光（solid → partial → clear → solid），与 suites/bravais/bravaisLook.ts 的 nextWallLook 同一顺序。 */
const nextWallLook = (look: LibraryWallLook): LibraryWallLook => {
    const index = LIBRARY_WALL_LOOKS.indexOf(look);
    return LIBRARY_WALL_LOOKS[(index + 1) % LIBRARY_WALL_LOOKS.length];
};

export const wallCommands: CommandPaletteCommand[] = [
    defineCommand({
        id: 'wall-look-cycle',
        group: 'settings',
        title: 'Cycle the wall look',
        description: 'Step the poster wall through solid, partial and clear',
        icon: Blinds,
        keywords: ['wall look', 'wall transparency', 'solid', 'partial', 'clear', 'bravais', '墙面外观', '透光', '实色', '部分透明', '全透明'],
        isAvailable: isLibraryWallLookCommandAvailable,
        execute: (_input, context) => {
            context.settings.setLibraryWallLook(nextWallLook(context.settings.libraryWallLook()));
            return true;
        },
    }),
    defineCommand({
        id: 'wall-poster-tint-toggle',
        group: 'settings',
        title: 'Poster tint',
        description: "Tint the poster wall's covers with their own colours",
        icon: Palette,
        keywords: ['tint', 'poster colour', 'wall', '叠色', '海报', '封面叠色'],
        execute: (_input, context) => {
            context.settings.setLatticePosterTintEnabled(!context.settings.latticePosterTintEnabled);
            return true;
        },
    }),
    defineCommand({
        id: 'wall-lights-toggle',
        group: 'settings',
        title: 'Wall lights',
        description: "Turn the poster wall's lights on or off",
        icon: Lightbulb,
        keywords: ['lights', 'dim', 'wall', '开灯', '关灯', '灯光'],
        execute: () => {
            const { latticeLightsOn, handleToggleLatticeLights } = useLatticeSettingsStore.getState();
            handleToggleLatticeLights(!latticeLightsOn);
            return true;
        },
    }),
];
