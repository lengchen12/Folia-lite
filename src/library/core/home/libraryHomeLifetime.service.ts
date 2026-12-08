import type { LibraryHomeResources } from './homeModel.contract';

// src/library/core/home/libraryHomeLifetime.service.ts
// 首页资源的生命周期规则（宿主 library/app/useLibraryHomeResources 按它调）：数据的寿命跟着「首页真的离开」，
// 不跟某一套 suite 的首页组件。换 suite 时旧 surface 卸载、新 surface 挂载，资源还是同一份，绑定的 ensure 不会
// 再请求；离线版只剩本地文件夹树一种按页签读的数据，所以只有两个时刻让它作废：
// - 首页整个离开（切到播放页后首页藏起、宿主卸载）：回到首页时重新读。
// - 离开本地页签：下次进来重读（原先随页签卸载、进来时重读）。

/** 首页整个离开：让文件夹树在回来时重读。 */
export const releaseLibraryHomeResources = (resources: LibraryHomeResources): void => {
    resources.localDirectoryTrees.invalidate();
};

/** 一级页签从 previous 换到 next：离开的页签上按页签读的数据作废。 */
export const invalidateLeftHomeTab = (
    resources: LibraryHomeResources,
    previous: string,
    next: string,
): void => {
    if (previous === next) return;
    resources.localDirectoryTrees.invalidate();
};
