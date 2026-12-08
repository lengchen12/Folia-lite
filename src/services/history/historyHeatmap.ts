import type { PlayDaily } from '../../types/localHistory';
import { DAY_BEGINS_HOUR } from './historyDay';

// src/services/history/historyHeatmap.ts
// 年度收听热力图的取数与分档：一年 365 天，一天一个格子，一周一列（周一起）。
//
// 口径三件事，全都在这里钉死，组件只管画：
// 1) 格子按**真实日期**排，不是「12 列 × 7 行」的示意矩阵：列是一周，行是星期几，
//    所以每列的第一格永远是周一，跨月、跨年、闰年都由日期自己长出来；
// 2) 强度不按播放次数线性映射（一天听 200 次会把它压成全同色），而是用**非零日的收听时长分位数**
//    切四档，这样每个人的一年都能把五级色阶用满；
// 3) 悬停要显示播放次数，所以格子里同时留 `plays` 与 `heardMs`，分档只用后者。
//
// 天号沿用 `historyDay.ts` 的「本地日」：一天从凌晨 4 点开始，跨零点的夜晚算同一个夜晚。

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * 热力图铺几列（一周一列）。36 周 = 252 天，是「一眼能看完、又足够长」的那一档：
 * 53 列在 1440 宽的海报里塞不进 22px 的格子，最后一列会被挤到滚动区外面。
 */
export const HEATMAP_WEEKS = 36;

/** 五级色阶：0 = 没听，1..4 = 由浅到深。 */
export type HistoryHeatLevel = 0 | 1 | 2 | 3 | 4;

export type HistoryHeatCell = {
    /** 听众日号（见 `historyDay.ts`）；也是格子的 key。 */
    day: number;
    plays: number;
    heardMs: number;
    level: HistoryHeatLevel;
};

export type HistoryHeatmap = {
    /** 第一格，永远是周一。 */
    startDay: number;
    /** 今天（调用方给的那个天号）；它之后补到周日的几格不算收听。 */
    endDay: number;
    /** 列数（周数）：恒为 `HEATMAP_WEEKS`，最后一列一定包含今天。 */
    weeks: number;
    cells: HistoryHeatCell[];
    /** 这一天里最响的那格，悬停文案换算分钟时用不到，留给以后的缩放/图例。 */
    maxPlays: number;
    maxHeardMs: number;
};

/**
 * 天号 → 日期。`dayOf` 把「本地墙上时间」压成天号，所以反推时也按墙上时间还原：
 * `day * DAY + 4h` 当成 UTC 读出来的年月日，就是那一天的日历日期。
 * 只用 `getUTC*` 读，别用本地方法——否则时区又会叠一次。
 */
export const heatmapDayToDate = (day: number): Date => new Date(day * DAY_MS + DAY_BEGINS_HOUR * HOUR_MS);

/** 周一为 0 的星期索引。天号 0 是 1970-01-01（周四）。 */
export const heatmapWeekdayIndex = (day: number): number => (((day + 3) % 7) + 7) % 7;

/** 非零日的分位数阈值（最近秩法）；一天都没听时返回全 0，所有格子落在 level 0。 */
const quantileThresholds = (values: readonly number[]): [number, number, number] => {
    const sorted = values.filter(value => value > 0).sort((left, right) => left - right);
    if (sorted.length === 0) return [0, 0, 0];
    const pick = (share: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1))];
    return [pick(0.25), pick(0.5), pick(0.75)];
};

const levelOf = (heardMs: number, plays: number, thresholds: readonly [number, number, number]): HistoryHeatLevel => {
    if (heardMs <= 0 && plays <= 0) return 0;
    const [p25, p50, p75] = thresholds;
    if (heardMs > p75) return 4;
    if (heardMs > p50) return 3;
    if (heardMs > p25) return 2;
    return 1;
};

/**
 * 折出最近 `HEATMAP_WEEKS` 周的热力图。
 *
 * 终点顺延到本周的周日、起点再由终点往回数满整周：两头都对齐到整周，
 * 「行 = 星期几」才成立，`weeks` 也才是整数。
 * 补出来的那几天（今天之后的）不算收听，格子留空。
 */
export const buildListeningHeatmap = (
    daily: readonly PlayDaily[],
    endDay: number,
    weeks: number = HEATMAP_WEEKS,
): HistoryHeatmap => {
    // 先定最后一列（含今天那一周，顺延到周日），再往回数满整周：列数因此恒为 weeks，
    // 且**最后一列一定装着本周**——起点往回推、终点顺延的老算法会多长出一列，
    // 在窄海报里正好把最新的一周挤出可视区。
    const gridEnd = endDay + (6 - heatmapWeekdayIndex(endDay));
    const startDay = gridEnd - (Math.max(1, Math.floor(weeks)) * 7 - 1);

    const perDay = new Map<number, { plays: number; heardMs: number }>();
    for (const row of daily) {
        if (row.day < startDay || row.day > endDay) continue;
        const cell = perDay.get(row.day) ?? { plays: 0, heardMs: 0 };
        cell.plays += row.plays;
        cell.heardMs += row.heardMs;
        perDay.set(row.day, cell);
    }

    const thresholds = quantileThresholds([...perDay.values()].map(cell => cell.heardMs));

    const cells: HistoryHeatCell[] = [];
    let maxPlays = 0;
    let maxHeardMs = 0;
    for (let day = startDay; day <= gridEnd; day += 1) {
        const cell = perDay.get(day);
        const plays = cell?.plays ?? 0;
        const heardMs = cell?.heardMs ?? 0;
        maxPlays = Math.max(maxPlays, plays);
        maxHeardMs = Math.max(maxHeardMs, heardMs);
        cells.push({ day, plays, heardMs, level: levelOf(heardMs, plays, thresholds) });
    }

    return {
        startDay,
        endDay,
        weeks: (gridEnd - startDay + 1) / 7,
        cells,
        maxPlays,
        maxHeardMs,
    };
};
