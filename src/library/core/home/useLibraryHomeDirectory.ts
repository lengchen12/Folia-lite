import type { LibraryHiddenScope } from '../directory/directory.contract';
import { resolveHomeDirectoryKey, resolveHomeHiddenScope } from './homeSources';
import { localHomeSectionOfRow } from './localHomeModel';

// src/library/core/home/useLibraryHomeDirectory.ts
// 首页当前列表是哪个目录：目录会话 key 与隐藏作用域（规则在 core/home/homeSources）。section 来自应用的本地导航
// 状态（activeRow）。首页只在这里算一次，交给列表视图。

export const useLibraryHomeDirectory = ({
    localRow,
}: {
    localRow: number;
}): { directoryKey: string; hiddenScope: LibraryHiddenScope } => ({
    directoryKey: resolveHomeDirectoryKey({ localSection: localHomeSectionOfRow(localRow).key }),
    hiddenScope: resolveHomeHiddenScope(),
});
