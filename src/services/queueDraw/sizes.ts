// src/services/queueDraw/sizes.ts
// The lengths a queue can be drawn at. Shared by every mode that draws: "random" today, "familiar"
// and "stranger" once the play history can rank the library. The stored value is the key, not the
// minute count, so the labels can be reworded without touching what is already saved.

export type QueueDrawSize = '1' | '5' | '10' | '20' | '40';

export type QueueDrawTier = {
    /** How many songs the queue aims for before the duration is taken into account. */
    songs: number;
    /** The duration the song count is meant to fill. Only a target: see drawQueue. */
    minutes: number;
    /** Growing stops here. One song stays one song, however short it is. */
    maxSongs: number;
};

export const QUEUE_DRAW_TIERS: Record<QueueDrawSize, QueueDrawTier> = {
    '1': { songs: 1, minutes: 3, maxSongs: 1 },
    '5': { songs: 5, minutes: 15, maxSongs: 10 },
    '10': { songs: 10, minutes: 30, maxSongs: 20 },
    '20': { songs: 20, minutes: 60, maxSongs: 40 },
    '40': { songs: 40, minutes: 120, maxSongs: 80 },
};

/** Shown in order in the settings row. */
export const QUEUE_DRAW_SIZES: readonly QueueDrawSize[] = ['1', '5', '10', '20', '40'];

export const DEFAULT_QUEUE_DRAW_SIZE: QueueDrawSize = '1';

export const isQueueDrawSize = (value: unknown): value is QueueDrawSize => (
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(QUEUE_DRAW_TIERS, value)
);
