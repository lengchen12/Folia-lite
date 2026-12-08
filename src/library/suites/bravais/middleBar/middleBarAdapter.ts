// src/library/suites/bravais/middleBar/middleBarAdapter.ts
//
// 把「外面有的东西」拼成组件要的 props。唯一有逻辑的一步是问候/一言的取用，
// 其余都是原样搬运——这么薄的层是为了让组件能脱离 seam 单独渲染（预览、测试都用得上）。
//
// 刻意不接收整个 `layer`：那会把 seam 的模型焊死在这里，以后换墙面就得改两处。

import { resolveDailyLine } from './dailyLines';
import { DEFAULT_LABELS } from './middleBarTypes';
import type { DailyLine } from './dailyLines';
import type { HeroChrome, MiddleBarActions, MiddleBarLabels, MiddleBarNavItem, MiddleBarNavKey, MiddleBarProps } from './middleBarTypes';

export type MiddleBarInput = {
    /** 当前曲目封面；没有就传 null，组件会退回纯色玻璃。 */
    coverUrl: string | null;
    /** 由 useDailyLine() 给；不传就现取一次（只适合静态预览）。 */
    daily?: DailyLine;
    /** 注入时间只为测试；正常运行不传。 */
    now?: Date;
    nav: readonly MiddleBarNavItem[];
    activeNav: MiddleBarNavKey | null;
    playing: boolean;
    queueEmpty?: boolean;
    /** 文案表；落地时换成 t(...) 的结果。 */
    labels?: MiddleBarLabels;
    /** 睡眠定时器挡位（分钟）；不传按「没开」渲染。 */
    timerMinutes?: number | null;
    seamClear?: boolean;
    seamStyle?: string;
    seamBlur?: boolean;
    seamOpacity?: number;
    seamBlurPx?: number;
    actions: MiddleBarActions;
};

export function buildMiddleBarProps(input: MiddleBarInput): MiddleBarProps {
    const daily = input.daily ?? resolveDailyLine(input.now);
    const hero: HeroChrome = {
        coverUrl: input.coverUrl,
        greeting: daily.greeting,
        quote: daily.quote,
    };

    return {
        hero,
        nav: input.nav,
        activeNav: input.activeNav,
        playing: input.playing,
        queueEmpty: input.queueEmpty ?? false,
        labels: input.labels ?? DEFAULT_LABELS,
        timerMinutes: input.timerMinutes ?? null,
        seamClear: input.seamClear ?? true,
        seamStyle: input.seamStyle ?? 'paper',
        seamBlur: input.seamBlur ?? false,
        seamOpacity: input.seamOpacity ?? 58,
        seamBlurPx: input.seamBlurPx ?? 18,
        actions: input.actions,
    };
}

/** 主导航四项的默认标签；顺序就是设计稿的顺序（歌单在最后、最靠右）。 */
export const DEFAULT_NAV: readonly MiddleBarNavItem[] = [
    { key: 'folders', label: '目录' },
    { key: 'artists', label: '歌手' },
    { key: 'albums', label: '专辑' },
    { key: 'playlists', label: '歌单' },
    { key: 'dashboard', label: '看板' },
    { key: 'queue', label: '队列' },
];
