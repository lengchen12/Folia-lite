// src/stores/useModePressStore.ts
// The "press twice to really do it" gesture, shared by every layout of the middle bar (the vertical
// panel, the horizontal bar, the spine). It lives here rather than in a component because switching
// layout must not throw the half-pressed state away.

import { create } from 'zustand';
import type { QueueMode } from '../player/useModePlay';

export type PendingModePress = {
    /** The node that was pressed and is waiting for its confirmation. */
    target: QueueMode;
    /** What the second press will clear; null when nothing is playing. */
    clearMode: QueueMode | null;
    /** When the first press happened (ms). */
    at: number;
};

export type ModePressState = {
    pending: PendingModePress | null;
    setPending: (pending: PendingModePress | null) => void;
    /** The last press on any node, whether it started something or only armed a confirmation. */
    last: { target: QueueMode; at: number } | null;
    setLast: (last: { target: QueueMode; at: number } | null) => void;
};

export const useModePressStore = create<ModePressState>((set) => ({
    pending: null,
    setPending: (pending) => set({ pending }),
    last: null,
    setLast: (last) => set({ last }),
}));

/** How long a half-pressed node waits for the second press. */
export const MODE_PRESS_WINDOW_MS = 2000;
