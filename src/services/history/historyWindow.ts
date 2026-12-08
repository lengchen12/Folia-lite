// src/services/history/historyWindow.ts
// 统计窗口的四档与换算。按天算，不做年月日判断：1 月 = 30 天，1 年 = 365 天。
//
// 放在 services 而不是 suites 里，是因为设置页的开关（stores）也要用它，
// 而 stores 不允许反向依赖 suites（`test/unit/library/layerBoundaries.test.ts` 守着这条）。

export const HISTORY_WINDOW_DAYS_OPTIONS = [7, 30, 90, 365] as const;
export type HistoryWindowDays = (typeof HISTORY_WINDOW_DAYS_OPTIONS)[number];
export const DEFAULT_HISTORY_WINDOW_DAYS: HistoryWindowDays = 90;

export const isHistoryWindowDays = (value: unknown): value is HistoryWindowDays =>
    typeof value === 'number' && (HISTORY_WINDOW_DAYS_OPTIONS as readonly number[]).includes(value);

/** 窗口起点（按天算）：含今天在内往前推 `days` 天。 */
export const historyWindowStartDay = (todayDay: number, days: number): number =>
    todayDay - Math.max(1, Math.floor(days));

