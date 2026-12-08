// src/library/core/search/search.contract.ts
// 搜索这组功能的词汇（M2-08 D 才进 core，因为首页契约要用它）：范围、排序、呈现方式，以及「一次搜索」
// 的地址形态。只放类型——默认值、守卫与查询本身留在 src/library/search（纯变换那一层）。
//
// 为什么是地址形态：搜索收成首页的一个状态之后，`#search/<词>?mode=&sort=&view=` 是这份状态唯一的真相，
// 首页契约把它当输入交给 suite，suite 不必知道地址长什么样。

/** 搜什么：全部（歌 + 专辑 + 艺术家）、只要歌、只要专辑、只要艺术家。 */
export type SearchMode = 'all' | 'track' | 'album' | 'artist' | 'fileName';

/** 怎么排：默认（按命中评分）、歌名、艺术家、专辑、加入时间（从新到旧）。 */
export type SearchSort = 'default' | 'title' | 'artist' | 'album' | 'year' | 'yearAsc' | 'addedAt';

/** 结果的呈现方式：图片墙（bravais 有限墙）或列表（缝侧栏的行）。 */
export type SearchView = 'wall' | 'list';

/** 一次搜索的完整状态：词 + 三个范围字段 + 「也搜歌词」。地址能写全，所以没有「缺省」这一说。 */
export type SearchRoute = {
    query: string;
    mode: SearchMode;
    sort: SearchSort;
    view: SearchView;
    /**
     * 也搜歌词（M3-07）。只在「全部 / 单曲」范围下有意义，缺省等于关。
     * 写成可选而不是必填：老地址、老调用点没有这一位，读出来按关处理，不必挨个补字面量。
     */
    lyrics?: boolean;
};
