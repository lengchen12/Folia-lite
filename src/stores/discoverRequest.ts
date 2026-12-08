// src/stores/discoverRequest.ts
//
// 模式节点上的长按（或右键 / Shift+Enter）要打开「随机探索」页。
// 入口长在中间控制栏里，那里没有导航 hook，也不该为这一个动作把整条 props 链加宽；
// 所以这里只放一个「待办 + 订阅」：控制栏投递，始终挂载的 App 取走并导航。
//
// 与 bravaisHomeRowRequest 同一套思路（模块级待办，不引 React 状态）。

import type { SmartPlaylistId } from '../types/localDiscover';

/**
 * 一次打开请求。
 * - `playlist` 有值：打开并切到这一份（模式节点长按走这条）。
 * - `playlist` 为 null：只打开，沿用上次那一份（首页「歌单」节点长按走这条）。
 */
export type DiscoverOpenRequest = { playlist: SmartPlaylistId | null };

let pending: DiscoverOpenRequest | null = null;
const listeners = new Set<(request: DiscoverOpenRequest) => void>();

const emit = (request: DiscoverOpenRequest): void => {
    pending = request;
    for (const listener of listeners) listener(request);
};

export const requestDiscoverOpen = (playlist: SmartPlaylistId): void => {
    emit({ playlist });
};

export const requestSmartPlaylistsOpen = (): void => {
    emit({ playlist: null });
};

/** App 取一次待办：取走就清掉，免得以后每次挂载都被拖到同一个模式。 */
export const takePendingDiscoverOpen = (): DiscoverOpenRequest | null => {
    const request = pending;
    pending = null;
    return request;
};

export const subscribeDiscoverOpen = (listener: (request: DiscoverOpenRequest) => void): (() => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};
