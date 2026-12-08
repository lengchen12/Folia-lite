// src/player/useModePress.ts
// One gesture for all three mode nodes, decided before anything is drawn or stopped:
//
//   nothing lit           -> first press just starts that mode
//   the same node again   -> inside the window it re-draws: a double click means "give me a new
//                            queue", no confirmation, autoplay as the setting says
//   another node is lit   -> first press asks "press again to replace <the lit one>", second press
//                            draws the new mode over it
//
// The surfaces only render the result; they never decide whether a press should act.

import { useCallback } from 'react';
import { MODE_PRESS_WINDOW_MS, useModePressStore } from '../stores/useModePressStore';
import {
    setPlayerState,
    setPlayQueue,
    setQueueSource,
    usePlaybackStore,
} from '../stores/usePlaybackStore';
import { makeSongCurrent } from '../components/app/playback/currentSong';
import { PlayerState } from '../types';
import type { QueueMode } from './useModePlay';
import { useModePlay, type ModePlayResult } from './useModePlay';

export type ModePressOutcome =
    /** A queue was drawn and is playing now. */
    | { kind: 'started'; mode: QueueMode; count: number; totalMs: number }
    /** First press: the same node must be pressed again inside the window. */
    | { kind: 'armed'; target: QueueMode; clearMode: QueueMode | null }
    /** Second press on a lit node with nothing to replace it: the queue is gone. */
    | { kind: 'cleared'; clearMode: QueueMode }
    /** Second press that cleared the old queue and started the new mode. */
    | { kind: 'cleared-and-started'; clearMode: QueueMode; mode: QueueMode; count: number; totalMs: number }
    | { kind: 'empty-library'; mode: QueueMode }
    | { kind: 'nothing-drawn'; mode: QueueMode };

const litMode = (): QueueMode | null => {
    const { queueSource, playQueue } = usePlaybackStore.getState();
    return queueSource !== null && playQueue.length > 0 ? queueSource : null;
};

const clearQueue = (): void => {
    setPlayQueue([]);
    setQueueSource(null);
    makeSongCurrent(null);
    setPlayerState(PlayerState.IDLE);
};

export type ModePressController = {
    pressMode: (mode: QueueMode) => Promise<ModePressOutcome>;
    /** The node the wall should keep lit, from the queue alone. */
    litMode: QueueMode | null;
};

export const useModePress = (): ModePressController => {
    const { startMode } = useModePlay();
    const pending = useModePressStore(state => state.pending);
    const setPending = useModePressStore(state => state.setPending);
    const last = useModePressStore(state => state.last);
    const setLast = useModePressStore(state => state.setLast);

    const pressMode = useCallback(async (mode: QueueMode): Promise<ModePressOutcome> => {
        const now = Date.now();
        // A double click is two presses on the same node inside the window: the second one is a
        // re-draw, not a confirmation, so the queue is replaced without asking anything.
        const redraw = last !== null && last.target === mode && now - last.at <= MODE_PRESS_WINDOW_MS;
        const confirmed = pending !== null
            && pending.target === mode
            && now - pending.at <= MODE_PRESS_WINDOW_MS;
        const clearMode = confirmed ? pending.clearMode : litMode();

        if (redraw || confirmed) {
            setPending(null);
            setLast({ target: mode, at: now });
            clearQueue();
            const started = await startMode(mode);
            return toOutcome(started, clearMode);
        }

        setLast({ target: mode, at: now });
        if (clearMode !== null) {
            setPending({ target: mode, clearMode, at: now });
            return { kind: 'armed', target: mode, clearMode };
        }

        const started = await startMode(mode);
        return toOutcome(started, null);
    }, [last, pending, setLast, setPending, startMode]);

    return { pressMode, litMode: litMode() };
};

const toOutcome = (result: ModePlayResult, clearMode: QueueMode | null): ModePressOutcome => {
    if (!result.started) return { kind: result.reason, mode: result.mode };
    if (clearMode !== null) {
        return { kind: 'cleared-and-started', clearMode, mode: result.mode, count: result.count, totalMs: result.totalMs };
    }
    return { kind: 'started', mode: result.mode, count: result.count, totalMs: result.totalMs };
};
