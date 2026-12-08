import { useEffect, useSyncExternalStore } from 'react';
import {
    artistInfoGeneration,
    loadArtistInfoIndex,
    subscribeArtistInfo,
} from '../services/artistInfo';

// src/services/useArtistInfo.ts
// 组件读歌手简介/照片时用：挂载时把索引读进内存，索引换代（保存/加图/删图/换页）后重渲染。
// 代次是普通数字，所以 useSyncExternalStore 的快照比较不需要额外缓存。

export const useArtistInfoVersion = (): number => {
    useEffect(() => {
        void loadArtistInfoIndex();
    }, []);
    return useSyncExternalStore(subscribeArtistInfo, artistInfoGeneration, artistInfoGeneration);
};
