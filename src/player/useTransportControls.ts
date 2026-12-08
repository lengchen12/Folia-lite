// src/player/useTransportControls.ts
// What a play/pause, previous and next button needs, without being handed the player. The functions
// reach the single controller through playerCommands, so a surface that sits in another window or
// another suite still drives the same transport.

import { useCallback, useMemo } from 'react';
import { goToNextSong, goToPreviousSong, togglePlayback } from './playerCommands';

export type TransportControls = {
    next: () => void;
    previous: () => void;
    togglePlay: () => void;
};

export const useTransportControls = (): TransportControls => {
    const next = useCallback(() => {
        goToNextSong();
    }, []);

    const previous = useCallback(() => {
        goToPreviousSong();
    }, []);

    const togglePlay = useCallback(() => {
        togglePlayback();
    }, []);

    return useMemo(() => ({ next, previous, togglePlay }), [next, previous, togglePlay]);
};
