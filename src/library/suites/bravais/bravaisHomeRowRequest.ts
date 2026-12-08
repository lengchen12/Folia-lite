// src/library/suites/bravais/bravaisHomeRowRequest.ts
// 从别处（中间栏的「看板」、命令面板、将来的历史入口）把首页本地区切到某一行。
//
// 为什么不是 store：行号的真身是首页 surface 的宿主状态（`localMusicState.activeRow`），
// 只有挂载中的首页才能改它；而入口可能在播放页、首页根本没挂载。所以这里只放一个「待办」+ 订阅：
// 首页挂载时先消费待办，挂载期间则直接收到通知。

import { setHomeSectionHandler } from '../../app/homeSectionRequest';

export type BravaisHomeRowRequest = 0 | 1 | 2 | 3 | 4;

let pending: BravaisHomeRowRequest | null = null;
const listeners = new Set<(row: BravaisHomeRowRequest) => void>();

export const requestBravaisHomeRow = (row: BravaisHomeRowRequest): void => {
    pending = row;
    for (const listener of listeners) listener(row);
};

/** 首页挂载时取一次待办：取走就清掉，免得以后每次进首页都被拽到同一行。 */
export const takeBravaisHomeRowRequest = (): BravaisHomeRowRequest | null => {
    const row = pending;
    pending = null;
    return row;
};

export const subscribeBravaisHomeRowRequest = (listener: (row: BravaisHomeRowRequest) => void): (() => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

// 中立投递口（hooks / 设置页 / 启动落地）只说「切到某一行」，具体怎么切由这一套首页负责。
setHomeSectionHandler(row => {
    requestBravaisHomeRow(row);
});
