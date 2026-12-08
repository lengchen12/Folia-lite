import { create } from 'zustand';
import { DEFAULT_HISTORY_WINDOW_DAYS, HISTORY_WINDOW_DAYS_OPTIONS, type HistoryWindowDays } from '../services/history/historyWindow';
import { getStoredString, setStoredString } from './storagePrimitives';

// src/stores/useHistoryBoardSettingsStore.ts
// 看板墙的统计窗口。只存一个数字（天），四档由 `HISTORY_WINDOW_DAYS_OPTIONS` 定义。
//
// 键名发布后不能改：`history_window_days` 已在 dev/dedicatus/storageKeys.mjs 登记。

export const HISTORY_WINDOW_DAYS_STORAGE_KEY = 'history_window_days';

const DEFAULT_DAYS: HistoryWindowDays = DEFAULT_HISTORY_WINDOW_DAYS;

type HistoryBoardSettingsState = {
    days: HistoryWindowDays;
    setDays: (days: HistoryWindowDays) => void;
};

const readDays = (): HistoryWindowDays => {
    const parsed = Number(getStoredString(HISTORY_WINDOW_DAYS_STORAGE_KEY, ''));
    return (HISTORY_WINDOW_DAYS_OPTIONS as readonly number[]).includes(parsed)
        ? (parsed as HistoryWindowDays)
        : DEFAULT_DAYS;
};

export const useHistoryBoardSettingsStore = create<HistoryBoardSettingsState>((set) => ({
    days: readDays(),
    setDays: (days) => {
        set({ days });
        setStoredString(HISTORY_WINDOW_DAYS_STORAGE_KEY, String(days));
    },
}));
