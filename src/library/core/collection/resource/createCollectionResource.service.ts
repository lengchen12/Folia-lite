import type { MediaId } from '../../../../types/onlineMusic';
import type { LibraryCollectionDescriptor } from '../collection.contract';
import type { CollectionResource } from '../../shared/resource.contract';
import { collectionKey } from '../collectionIdentity';
import { createStaticCollectionResource } from './staticCollectionResource.service';

// src/library/core/collection/resource/createCollectionResource.service.ts
// 资源的默认装配：离线版只剩本地一个来源。单测直接构造各资源并注入依赖，不经过这里。

/**
 * 资源的身份：集合身份之外不再区分数据的作用域——本地集合不按账号隔离，曲库本来就在这台机器上。
 */
export const resolveCollectionResourceKey = (
    descriptor: LibraryCollectionDescriptor,
    _currentUserId?: MediaId | null,
): string => collectionKey(descriptor);

/** 按来源创建资源；本地集合的曲目由调用方算好，用 createStaticCollectionResource。 */
export const createCollectionResource = (key: string, _descriptor: LibraryCollectionDescriptor): CollectionResource => (
    createStaticCollectionResource(key, [])
);
