// src/library/app/homeSectionRequest.ts
// 「请首页切到某一行」的中立投递口。
//
// 首页的行号是 suite 的宿主状态（`localMusicState.activeRow`），所以只有挂载中的首页能改它；
// 而发起方可能是播放页、设置页或启动落地，那时首页根本没挂载。这里只放一个待办 + 一个处理器槽：
// suite 一加载就把自己的 handler 注册进来，发起方（hooks / settings）只跟这一层说话，
// 不必知道是哪套 suite（D207：宿主与外壳不直接 import 某套 suite）。
//
// 行为：
// - 没有 handler 时把请求存成待办（只留最后一次），handler 注册时立刻消费；
// - 有 handler 时直接调用，等价于「首页正在挂着，现在就切」。

export type HomeSectionRow = 0 | 1 | 2 | 3 | 4;

type HomeSectionHandler = (row: HomeSectionRow) => void;

let handler: HomeSectionHandler | null = null;
let pending: HomeSectionRow | null = null;

/** suite 挂上自己的「切行」实现；传 null 表示卸载。 */
export const setHomeSectionHandler = (next: HomeSectionHandler | null): void => {
    handler = next;
    if (next && pending !== null) {
        const row = pending;
        pending = null;
        next(row);
    }
};

/** 请首页切到某一行。首页还没挂载也没关系，注册时会补上。 */
export const requestHomeSection = (row: HomeSectionRow): void => {
    if (handler) {
        handler(row);
        return;
    }
    pending = row;
};

/** 首页挂载时取一次待办（若它选择自己消费而不是走 handler）。 */
export const takePendingHomeSection = (): HomeSectionRow | null => {
    const row = pending;
    pending = null;
    return row;
};
