// src/stores/useSmartPlaylistSettingsStore.ts
// Which smart playlist the page opens on.
//
// The page has seven playlists and the pill switches between them for the session; this setting is
// the one it starts on, for the reader who only ever wants one of them. Split out of the view store
// because the choice outlives the page (it is a stored setting), while `discoverPlaylist` is where
// the page currently stands.

import { create } from 'zustand';
import { DEFAULT_SMART_PLAYLIST_ID, isSmartPlaylistId } from '../services/discover/smartPlaylists';
import type { SmartPlaylistId } from '../types/localDiscover';
import { getStoredBoolean, getStoredString, setStoredBoolean, setStoredString } from './storagePrimitives';

const STORAGE_KEY = 'smart_playlist_default';

/** 今日推荐's review costs a model call, so it is off until someone asks for it. */
const REVIEW_KEY = 'today_review_enabled';

/** 年度盘点的评语与那封信同样是一次模型调用，默认关，用户手动勾。 */
const YEAR_REVIEW_AI_KEY = 'year_review_ai_enabled';

const readStoredDefault = (): SmartPlaylistId => {
    const stored = getStoredString(STORAGE_KEY, DEFAULT_SMART_PLAYLIST_ID);
    return isSmartPlaylistId(stored) ? stored : DEFAULT_SMART_PLAYLIST_ID;
};

export type SmartPlaylistSettingsState = {
    smartPlaylistDefault: SmartPlaylistId;
    /** 今日推荐 writes a review of the day with the model, and its lot grows to hold it. */
    todayReviewEnabled: boolean;
    /** 年度盘点 generating a review asks the model for one sentence per page and one letter. */
    yearReviewAiEnabled: boolean;
    handleSetSmartPlaylistDefault: (playlist: SmartPlaylistId) => void;
    handleSetTodayReviewEnabled: (enabled: boolean) => void;
    handleSetYearReviewAiEnabled: (enabled: boolean) => void;
};

export const useSmartPlaylistSettingsStore = create<SmartPlaylistSettingsState>(set => ({
    smartPlaylistDefault: readStoredDefault(),
    todayReviewEnabled: getStoredBoolean(REVIEW_KEY, false),
    yearReviewAiEnabled: getStoredBoolean(YEAR_REVIEW_AI_KEY, false),
    handleSetSmartPlaylistDefault: (playlist) => {
        const next = isSmartPlaylistId(playlist) ? playlist : DEFAULT_SMART_PLAYLIST_ID;
        set({ smartPlaylistDefault: next });
        setStoredString(STORAGE_KEY, next);
    },
    handleSetTodayReviewEnabled: (enabled) => {
        set({ todayReviewEnabled: enabled });
        setStoredBoolean(REVIEW_KEY, enabled);
    },
    handleSetYearReviewAiEnabled: (enabled) => {
        set({ yearReviewAiEnabled: enabled });
        setStoredBoolean(YEAR_REVIEW_AI_KEY, enabled);
    },
}));

/**
 * The playlist the page opens on when whoever opened it did not name one.
 * Read outside React: the navigation paths (a long press on the playlists node, a command) hand a
 * request to App, which resolves the playlist before switching the view.
 */
export const defaultSmartPlaylist = () => useSmartPlaylistSettingsStore.getState().smartPlaylistDefault;

/**
 * The SmartPlaylistSettings half of the former settings snapshot, for the surfaces that
 * legitimately edit this whole domain at once. Ordinary consumers select one field instead.
 */
export const selectSmartPlaylistSettingsSnapshot = (state: SmartPlaylistSettingsState) => ({
    smartPlaylistDefault: state.smartPlaylistDefault,
    todayReviewEnabled: state.todayReviewEnabled,
    yearReviewAiEnabled: state.yearReviewAiEnabled,
    handleSetSmartPlaylistDefault: state.handleSetSmartPlaylistDefault,
    handleSetTodayReviewEnabled: state.handleSetTodayReviewEnabled,
    handleSetYearReviewAiEnabled: state.handleSetYearReviewAiEnabled,
});

/** Read outside React (the wall's review fetch): whether 今日推荐 asks the model for a review. */
export const todayReviewEnabled = () => useSmartPlaylistSettingsStore.getState().todayReviewEnabled;

/** Read outside React (年度盘点 whether to ask the model for the prose). */
export const yearReviewAiOn = () => useSmartPlaylistSettingsStore.getState().yearReviewAiEnabled;
