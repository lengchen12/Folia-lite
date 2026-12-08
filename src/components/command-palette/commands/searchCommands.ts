import { Search } from 'lucide-react';
import type { CommandPaletteCommand, CommandPaletteContext } from '../types';

// src/components/command-palette/commands/searchCommands.ts
// 搜索组：把词交给首页的搜索态。查询、压历史、开结果墙都在宿主那边，命令窗口只发一次意图。
// 曲库只剩本地一个来源，所以「当前来源」与「本地」说的是同一件事，两条命令给的范围也就一样。

const buildSearchPreview = (input: string, context: CommandPaletteContext): string | null => {
    const trimmedInput = input.trim();
    if (!trimmedInput) {
        return null;
    }

    return context.shared.t('commandPalette.previewSearch', 'Search {{source}} songs: {{query}}')
        .replace('{{source}}', context.shared.t('commandPalette.sourceLocal', 'local library'))
        .replace('{{query}}', trimmedInput);
};

const runSearch = (query: string, context: CommandPaletteContext): boolean => {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
        return false;
    }

    // 只给词与范围：模式由命令决定（这一组要的是歌），排序与呈现方式沿用墙上正开着的那份。
    context.search.navigateToSearch({ query: trimmedQuery, mode: 'track' });
    return true;
};

const createSearchCommand = (
    id: string,
    title: string,
    description: string,
    keywords: string[],
    options: Pick<CommandPaletteCommand, 'executeShortcut'> = {},
): CommandPaletteCommand => ({
    id,
    group: 'search',
    title,
    description,
    keywords,
    ...options,
    // Only the current-source variant is offered in-app; the rest stay reachable for tests
    // and for callers that match without a context.
    isAvailable: context => !context || id === 'search-current',
    icon: Search,
    placeholder: () => `${keywords[0]} ${description}`,
    requiresInput: true,
    getPreview: (input, context) => buildSearchPreview(input, context),
    execute: (input, context) => runSearch(input, context),
});

export const searchCommands: CommandPaletteCommand[] = [
    createSearchCommand('search-current', 'Search songs', 'Search songs in the current source', ['search', 'find', 'song', '搜索', '搜歌'], { executeShortcut: 'f' }),
    createSearchCommand('search-local', 'Search local songs', 'Search local library', ['local', 'local search', 'search local', '本地', '本地音乐']),
];
