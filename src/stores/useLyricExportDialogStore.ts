import { useSyncExternalStore } from 'react';

// src/stores/useLyricExportDialogStore.ts
// Whether the batch lyric export window is up. It used to be a command palette surface, which meant
// the palette owned its lifetime; now the window is a dialog of its own, so the state lives here and
// every entry point - the palette command, the panel's lyric file window, the storage page - raises
// the same one instead of each mounting a copy.

let isOpen = false;
const listeners = new Set<() => void>();

const emit = () => {
    for (const listener of listeners) listener();
};

export const openLyricExportDialog = () => {
    if (isOpen) return;
    isOpen = true;
    emit();
};

export const closeLyricExportDialog = () => {
    if (!isOpen) return;
    isOpen = false;
    emit();
};

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

const getSnapshot = () => isOpen;
const getServerSnapshot = () => false;

export const useLyricExportDialogOpen = (): boolean => (
    useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
);

/** For tests: the state survives a module reload otherwise. */
export const resetLyricExportDialogForTests = () => {
    isOpen = false;
    emit();
};
