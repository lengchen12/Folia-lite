// src/stores/useHomeLayoutSettingsStore.ts
// Home surface layout: which grid style the home page uses.
//
// Split out of useSettingsUiStore.

import { create } from 'zustand';
import { getStoredBoolean, setStoredBoolean } from './storagePrimitives';

export type HomeLayoutSettingsState = {
    rememberHomeCardPosition: boolean;
    handleToggleRememberHomeCardPosition: (remember: boolean) => void;
};

export const useHomeLayoutSettingsStore = create<HomeLayoutSettingsState>((set, get) => ({
    rememberHomeCardPosition: getStoredBoolean('remember_home_card_position', true),
    handleToggleRememberHomeCardPosition: (remember) => {
        set({ rememberHomeCardPosition: remember });
        setStoredBoolean('remember_home_card_position', remember);
    },
}));

/**
 * The HomeLayoutSettings half of the former settings snapshot, for the surfaces that
 * legitimately edit this whole domain at once. Ordinary consumers select one field instead.
 */
export const selectHomeLayoutSettingsSnapshot = (state: HomeLayoutSettingsState) => ({
    rememberHomeCardPosition: state.rememberHomeCardPosition,
    handleToggleRememberHomeCardPosition: state.handleToggleRememberHomeCardPosition,
});
