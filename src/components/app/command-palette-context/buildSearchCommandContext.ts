import type { CommandPaletteContext } from '../../command-palette/types';

// src/components/app/command-palette-context/buildSearchCommandContext.ts
// `search` 命名空间只剩一件事：把词交给首页的搜索态。执行查询曾住在这里（读搜索导航 store 的
// submitSearch），搜索收成首页的一个状态之后由宿主的导航层接手，命令窗口不再持有一份曲库快照。

export type SearchCommandContextDeps = {
    navigateToSearch: CommandPaletteContext['search']['navigateToSearch'];
};

export const buildSearchCommandContext = (
    deps: SearchCommandContextDeps,
): CommandPaletteContext['search'] => ({
    navigateToSearch: deps.navigateToSearch,
});
