import { useEffect, useRef, useState } from 'react';
import type { LibraryHomeResources } from '../core/home/homeModel.contract';
import type { HomeSurfaceProps } from '../../components/app/home/homeSurfaceTypes';
import { createLibraryHomeActions } from '../core/home/libraryHomeActions.service';
import { createLocalDirectoryTrees } from '../core/directory/localDirectoryTrees.service';
import { localDirectoryTreesDeps } from '../core/directory/localDirectoryTreesDeps.service';
import { invalidateLeftHomeTab, releaseLibraryHomeResources } from '../core/home/libraryHomeLifetime.service';
import { closeOpenLibraryDirectory } from '../core/directory/useLibraryDirectorySessionStore';
import { useHomeViewTabStore } from '../../stores/useHomeViewTabStore';
import { createLibraryHomePort } from './createLibraryHomePort';

// src/library/app/useLibraryHomeResources.ts
// 首页外壳持有的首页资源（与 useLibraryDirectoryBatchController 同一个做法）：一个首页一份，生命周期跟着首页，
// 不随渲染重建。数据什么时候作废由这里按「首页真的离开」决定（core/home/libraryHomeLifetime.service）：
// 首页整个藏起（active=false，切到播放页之后）或宿主卸载时让文件夹树作废，并关掉打开着的目录；
// 离开本地页签时让那个页签的数据作废。首页动作的端口经 ref 现读最新的 surface。
//
// 离线版没有在线数据，也没有 Navidrome：首页只有磁盘上的本地曲库。

export const useLibraryHomeResources = (
    surface: HomeSurfaceProps,
    {
        active = true,
    }: {
        /** 首页此刻在显示（Home 外壳在 isHomeFullyHidden 时为 false：首页的 surface 已经卸载）。 */
        active?: boolean;
    } = {},
): LibraryHomeResources => {
    // 渲染时赋值（不放 effect）：effect 之前的窗口里动作会读到上一次渲染的曲库与回调。
    const surfaceRef = useRef(surface);
    surfaceRef.current = surface;
    const [resources] = useState<LibraryHomeResources>(() => ({
        actions: createLibraryHomeActions(createLibraryHomePort(() => surfaceRef.current)),
        localDirectoryTrees: createLocalDirectoryTrees(localDirectoryTreesDeps),
    }));

    // 首页真的离开：藏起（surface 已在同一次提交里卸载，子组件的清理先于这里）与宿主卸载都算。
    // 回到首页时 surface 重新挂载、绑定重新认领与 ensure，于是重新读。
    useEffect(() => {
        if (!active) return undefined;
        return () => {
            releaseLibraryHomeResources(resources);
            closeOpenLibraryDirectory();
        };
    }, [active, resources]);

    // 页签切换不经任何 suite：直接看首页页签 store（订阅不触发渲染，Home 不因此重渲染）。
    useEffect(() => useHomeViewTabStore.subscribe((state, previous) => {
        invalidateLeftHomeTab(resources, previous.homeViewTab, state.homeViewTab);
    }), [resources]);

    return resources;
};
