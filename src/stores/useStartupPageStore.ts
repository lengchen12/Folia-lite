// src/stores/useStartupPageStore.ts
// Which wall the app opens on.
//
// The middle bar already knows how to reach every one of these surfaces; this setting only says
// which one a fresh launch should land on instead of the home wall. Read once at boot by
// `useStartupPageLanding`, then never again — switching surfaces by hand must not write back here.

import { create } from 'zustand';
import { getStoredString, setStoredString } from './storagePrimitives';

const STORAGE_KEY = 'startup_page';

export type StartupPage = 'folders' | 'albums' | 'artists' | 'playlists' | 'history' | 'explore' | 'queue';

export const STARTUP_PAGES: readonly StartupPage[] = [
    'folders',
    'albums',
    'artists',
    'playlists',
    'history',
    'explore',
    'queue',
];

export const DEFAULT_STARTUP_PAGE: StartupPage = 'folders';

const isStartupPage = (value: string): value is StartupPage => (STARTUP_PAGES as readonly string[]).includes(value);

const readStoredStartupPage = (): StartupPage => {
    const stored = getStoredString(STORAGE_KEY, DEFAULT_STARTUP_PAGE);
    return isStartupPage(stored) ? stored : DEFAULT_STARTUP_PAGE;
};

export type StartupPageState = {
    startupPage: StartupPage;
    handleSetStartupPage: (page: StartupPage) => void;
};

export const useStartupPageStore = create<StartupPageState>(set => ({
    startupPage: readStoredStartupPage(),
    handleSetStartupPage: (page) => {
        const next = isStartupPage(page) ? page : DEFAULT_STARTUP_PAGE;
        set({ startupPage: next });
        setStoredString(STORAGE_KEY, next);
    },
}));

/** Read outside React, the way the landing hook does at boot. */
export const startupPageOf = () => useStartupPageStore.getState().startupPage;

/** The StartupPage half of the settings snapshot, for surfaces that edit the whole domain. */
export const selectStartupPageSnapshot = (state: StartupPageState) => ({
    startupPage: state.startupPage,
    handleSetStartupPage: state.handleSetStartupPage,
});
