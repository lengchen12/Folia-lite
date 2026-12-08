// src/stores/useAffinitySettingsStore.ts
// 喜爱度引擎的开关与参数。S2 只写不读 —— 这一版没有任何界面读它，也没有队列用它，
// 所以就算全开，听感也和昨天完全一样。设置页 UI 要到 S5 才做。
//
// 键名一律 `folia_affinity_*`，并且都登记在 dev/dedicatus/storageKeys.mjs 里。

import { create } from 'zustand';
import type { AffinityOptions } from '../types/taste';
import { getStoredBoolean, getStoredString, setStoredBoolean, setStoredString } from './storagePrimitives';
import { DEFAULT_AFFINITY_OPTIONS } from '../services/taste/affinityModel';

export const AFFINITY_ENABLED_KEY = 'folia_affinity_enabled';
export const AFFINITY_HALF_LIFE_KEY = 'folia_affinity_half_life_days';
export const AFFINITY_HISTORY_DRIFT_KEY = 'folia_affinity_history_drift';
export const AFFINITY_EXPLORATION_KEY = 'folia_affinity_exploration';
export const AFFINITY_TASTE_BASIS_KEY = 'folia_affinity_taste_basis';
export const AFFINITY_QUEUE_ENABLED_KEY = 'folia_affinity_queue_enabled';

const readNumber = (key: string, fallback: number): number => {
    const raw = Number.parseFloat(getStoredString(key, String(fallback)));
    return Number.isFinite(raw) ? raw : fallback;
};

interface AffinitySettingsState {
    /** 总开关。关掉 = 一条证据都不写。 */
    enabled: boolean;
    halfLifeDays: number;
    historyDailyDrift: number;
    exploration: number;
    tasteBasis: number;
    /** 队列开关：默认关。关着时照旧按播放次数抽，听感与今天一致。 */
    queueEnabled: boolean;
    handleToggleEnabled: (enabled: boolean) => void;
    handleToggleQueueEnabled: (enabled: boolean) => void;
    handleSetHalfLifeDays: (days: number) => void;
    handleSetHistoryDailyDrift: (drift: number) => void;
    handleSetExploration: (share: number) => void;
    handleSetTasteBasis: (basis: number) => void;
}

export const useAffinitySettingsStore = create<AffinitySettingsState>((set) => ({
    enabled: getStoredBoolean(AFFINITY_ENABLED_KEY, true),
    halfLifeDays: readNumber(AFFINITY_HALF_LIFE_KEY, DEFAULT_AFFINITY_OPTIONS.halfLifeDays),
    historyDailyDrift: readNumber(AFFINITY_HISTORY_DRIFT_KEY, DEFAULT_AFFINITY_OPTIONS.historyDailyDrift),
    exploration: readNumber(AFFINITY_EXPLORATION_KEY, 0.15),
    tasteBasis: readNumber(AFFINITY_TASTE_BASIS_KEY, 50),
    queueEnabled: getStoredBoolean(AFFINITY_QUEUE_ENABLED_KEY, false),
    handleToggleEnabled: (enabled) => {
        setStoredBoolean(AFFINITY_ENABLED_KEY, enabled);
        set({ enabled });
    },
    handleSetHalfLifeDays: (days) => {
        setStoredString(AFFINITY_HALF_LIFE_KEY, String(days));
        set({ halfLifeDays: days });
    },
    handleSetHistoryDailyDrift: (drift) => {
        setStoredString(AFFINITY_HISTORY_DRIFT_KEY, String(drift));
        set({ historyDailyDrift: drift });
    },
    handleSetExploration: (share) => {
        setStoredString(AFFINITY_EXPLORATION_KEY, String(share));
        set({ exploration: share });
    },
    handleSetTasteBasis: (basis) => {
        setStoredString(AFFINITY_TASTE_BASIS_KEY, String(basis));
        set({ tasteBasis: basis });
    },
    handleToggleQueueEnabled: (enabled) => {
        setStoredBoolean(AFFINITY_QUEUE_ENABLED_KEY, enabled);
        set({ queueEnabled: enabled });
    },
}));

/** 给非 React 的调用方（affinityStore、将来的队列抽样）读一份合并后的参数。 */
export const readAffinityOptions = (): AffinityOptions => {
    const state = useAffinitySettingsStore.getState();
    return {
        halfLifeDays: state.halfLifeDays,
        historyDailyDrift: state.historyDailyDrift,
        dailyCap: DEFAULT_AFFINITY_OPTIONS.dailyCap,
        sessionPosCap: DEFAULT_AFFINITY_OPTIONS.sessionPosCap,
        sessionNegCap: DEFAULT_AFFINITY_OPTIONS.sessionNegCap,
        promoteFloor: DEFAULT_AFFINITY_OPTIONS.promoteFloor,
    };
};

export const affinityEnabled = (): boolean => useAffinitySettingsStore.getState().enabled;

/** 队列要不要按喜爱度抽。总开关关掉时一律 false。 */
export const affinityQueueEnabled = (): boolean => {
    const state = useAffinitySettingsStore.getState();
    return state.enabled && state.queueEnabled;
};
