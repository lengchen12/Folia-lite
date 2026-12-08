import type { TFunction } from 'i18next';
import type { LibraryHomeActionsSnapshot, LibraryHomeLocalAvailability, LibraryHomeMessage, LibraryHomeScanProgress, LibraryHomeTab, LibraryHomeTabView } from './homeModel.contract';
import type { LibraryHiddenScope } from '../directory/directory.contract';
import { directoryKey } from '../directory/directorySession';

// src/library/core/home/homeSources.ts
// 首页的来源与页签（纯规则）：一级页签的列表、顺序与不可用原因，目录会话 key，本地导入的「忙」与扫描百分比。
// 离线版只剩一个来源：磁盘上的本地曲库。文案只给 i18n key（LibraryHomeMessage），由绑定翻译。

/** 翻译一条首页文案；翻译为空时用 fallback。 */
export const translateHomeMessage = (t: TFunction, message: LibraryHomeMessage): string => (
    (message.values ? t(message.key, message.values) : t(message.key)) || message.fallback || ''
);

/** 本地曲库为什么不可用（可用时为 undefined）。 */
export const resolveLocalUnavailableReason = (availability: LibraryHomeLocalAvailability): LibraryHomeMessage | undefined => {
    if (availability.supported) return undefined;
    return { key: availability.reason === 'insecure-http' ? 'localMusic.insecureHttpDisabled' : 'localMusic.importNotSupported' };
};



/**
 * 在列表里按 delta 找下一个可用项（绕回）；全都不可用时返回 -1。首页的 Tab / F6 循环用。
 * current 不在列表里（-1）时，往后从第一个找起，往前从最后一个找起。
 */
export const cycleIndex = <T,>(items: readonly T[], current: number, delta: 1 | -1, enabled: (item: T) => boolean): number => {
    const start = current >= 0 ? current : delta === 1 ? -1 : items.length;
    for (let step = 1; step <= items.length; step += 1) {
        const index = (((start + delta * step) % items.length) + items.length) % items.length;
        if (enabled(items[index])) return index;
    }
    return -1;
};

/** 翻译页签（label 与不可用原因）。 */
export const translateHomeTabs = (tabs: readonly LibraryHomeTab[], t: TFunction): LibraryHomeTabView[] => tabs.map(tab => ({
    key: tab.key,
    label: translateHomeMessage(t, tab.label),
    ...(tab.disabledReason ? { disabledReason: translateHomeMessage(t, tab.disabledReason) } : {}),
}));

/** 三个本地导入动作（导入文件夹、刷新、导入歌单文件）此刻是否都该禁用：任何一个在进行，或扫描在进行。 */
export const isHomeImportBusy = (snapshot: LibraryHomeActionsSnapshot): boolean => (
    snapshot.importingFolder
    || snapshot.importingPlaylist
    || snapshot.refreshingFolders
    || Boolean(snapshot.scan?.active)
);

/** 扫描进度的百分比（0–100，取整）。 */
export const homeScanPercent = (scan: LibraryHomeScanProgress | null): number => (
    scan?.totalSongs
        ? Math.min(100, Math.round((scan.completedSongs / scan.totalSongs) * 100))
        : 0
);

/** 首页当前列表的目录会话 key：按本地 section 分开。 */
export const resolveHomeDirectoryKey = ({
    localSection,
}: {
    localSection: string;
}): string => directoryKey({ source: 'local', section: localSection });

/** 首页当前列表的隐藏作用域：离线版只有本地这一个。 */
export const resolveHomeHiddenScope = (): LibraryHiddenScope => 'local';
/** 一级页签：只剩本地；不可用时带原因（「智能歌单」不占页签，它挂在歌单节点与中间栏上）。 */
export const resolveHomeTabs = ({
    localAvailability,
}: {
    localAvailability: LibraryHomeLocalAvailability;
}): LibraryHomeTab[] => [
    { key: 'local' as const, label: { key: 'localMusic.folder' }, disabledReason: resolveLocalUnavailableReason(localAvailability) },
];
