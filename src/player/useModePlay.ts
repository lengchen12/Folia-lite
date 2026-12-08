// src/player/useModePlay.ts
// A stable handle for the three mode nodes. The drawing itself lives in startQueue, because launch
// generation needs it without a render.

import { useCallback } from 'react';
import type { MachineQueueMode } from '../types/playback';
import { startMachineQueue, type ModePlayResult } from './startQueue';

export type QueueMode = MachineQueueMode;
export type { ModePlayResult };

export type ModePlayController = {
    startMode: (mode: QueueMode) => Promise<ModePlayResult>;
};

export const useModePlay = (): ModePlayController => {
    const startMode = useCallback((mode: QueueMode) => startMachineQueue(mode), []);
    return { startMode };
};
