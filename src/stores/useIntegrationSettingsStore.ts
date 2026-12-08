// src/stores/useIntegrationSettingsStore.ts
// External programs this build can hand a file to. Only MusicTag for now: an open-source tagger
// the user installs themselves, so its path is picked by hand in the settings — nothing is probed
// from the environment, and an empty path simply means "not configured".

import { create } from 'zustand';
import { getStoredString, setStoredString } from './storagePrimitives';

export const MUSIC_TAG_PATH_KEY = 'music_tag_path';

type IntegrationSettingsState = {
    /** Absolute path of the MusicTag executable, or '' when the user has not picked one. */
    musicTagPath: string;
    setMusicTagPath: (path: string | null) => void;
};

const readMusicTagPath = (): string => getStoredString(MUSIC_TAG_PATH_KEY, '').trim();

export const useIntegrationSettingsStore = create<IntegrationSettingsState>(set => ({
    musicTagPath: readMusicTagPath(),
    setMusicTagPath: (path) => {
        const next = (path ?? '').trim();
        setStoredString(MUSIC_TAG_PATH_KEY, next);
        set({ musicTagPath: next });
    },
}));

/** Non-React readers (the workspace toolbar asks before it opens anything). */
export const musicTagPath = (): string => useIntegrationSettingsStore.getState().musicTagPath;
