// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { CommandPaletteContext } from '@/components/command-palette/types';

// test/unit/settings/libraryGridOnlySettings.test.ts
// 设置里只对一种资料库界面起作用的项，在别的界面下不出现：首页卡片样式、记住首页卡片位置、「网格卡片」整组、
// 海报墙按钮的滑动去向只在网格生效时出现；正在播放卡片的「在首页显示」在 bravais（墙）下不出现（卡片在墙上常在）。
// 这里钉住设置搜索与对应命令的可用性，页面本身与它们读同一个谓词。

const echo = (key: string) => key;

afterEach(async () => {
    const { useLibrarySuiteStore } = await import('@/library/core/suite/useLibrarySuiteStore');
    useLibrarySuiteStore.setState({ suite: 'grid' });
});

const useSuite = async (suite: 'grid' | 'bravais') => {
    const { useLibrarySuiteStore } = await import('@/library/core/suite/useLibrarySuiteStore');
    useLibrarySuiteStore.setState({ suite });
};

const searchTargets = async () => {
    const { SETTINGS_PAGE_OPTIONS } = await import('@/components/modal/settings/pages');
    const { buildSettingsNavGroups } = await import('@/components/modal/settings/navigation/settingsNavModel');
    const { buildSettingsSearchEntries } = await import('@/components/modal/settings/navigation/settingsNavSearch');
    return new Set(buildSettingsSearchEntries(
        buildSettingsNavGroups(echo, { isElectron: false }),
        SETTINGS_PAGE_OPTIONS,
        echo,
        { isElectron: false },
    ).map(entry => entry.targetId));
};

const GRID_ONLY_TARGETS = ['rememberHomeCardPosition', 'gridViewFullBleedCover', 'gridSlideTarget'];

describe('settings that only one library UI reads', () => {
    it('offers no grid-only setting now that bravais is the only library UI', async () => {
        // 存储里可能是旧值（grid），但生效的只有 bravais：只对网格起作用的项一条都不出现。
        // 两种存储值各跑一遍。别用 for 循环或 helper：useSuite 是 hook，只能直接写在测试体里。
        await useSuite('grid');
        let targets = await searchTargets();
        for (const target of GRID_ONLY_TARGETS) expect(targets.has(target), `grid: ${target}`).toBe(false);
        // 每个界面都读的项还在：筛选界面上的 S 键。
        // （2026-11-26：首页「探索」页签连同它的开关一起退场，智能歌单挂在歌单节点上。）
        expect(targets.has('gridPaletteHotkey'), 'grid').toBe(true);

        await useSuite('bravais');
        targets = await searchTargets();
        for (const target of GRID_ONLY_TARGETS) expect(targets.has(target), `bravais: ${target}`).toBe(false);
        expect(targets.has('gridPaletteHotkey'), 'bravais').toBe(true);
    // 首次导入整套设置页在这台机器上要 6 秒；全量跑时更慢，给足超时。
    }, 120000);

    it('offer their commands only while the grid is the effective suite', async () => {
        const { settingsCommands } = await import('@/components/command-palette/commands/settingsCommands');
        const ids = [
            'home-card-position-toggle',
            'settings-grid-action-button',
            'settings-gridview-cards',
        ];
        // 2026-11-19 命令面板 C 档：这类「翻一下设置」的开关命令从 28 条收到 8 条，
        // 网格整幅封面 / 方卡两个开关在设置页照旧，只是不再各占一条命令。
        const retired = ['settings-toggle-gridview-full-bleed-cover', 'settings-toggle-gridview-square-cards'];
        expect(retired.some(id => settingsCommands.some(command => command.id === id))).toBe(false);
        const commands = ids.map(id => settingsCommands.find(command => command.id === id)!);
        expect(commands.every(Boolean)).toBe(true);
        const contextFor = (isGridLibraryActive: boolean) => ({
            settings: { isGridLibraryActive: () => isGridLibraryActive, canUseGridViewSquareCards: () => true },
        }) as unknown as CommandPaletteContext;

        for (const command of commands) {
            expect(command.isAvailable?.(contextFor(true)), command.id).toBe(true);
            expect(command.isAvailable?.(contextFor(false)), command.id).toBe(false);
        }
    }, 30000);
});
