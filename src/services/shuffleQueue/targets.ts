// src/services/shuffleQueue/targets.ts
// The "random" button's share of the drawing module: it only decides which tier is used and hands
// the library over. Familiar and stranger will do the same with their own pools.

export type {
    QueueDrawSize as ShuffleQueueSize,
    QueueDrawTier as ShuffleQueueTarget,
} from '../queueDraw/sizes';

import {
    DEFAULT_QUEUE_DRAW_SIZE,
    QUEUE_DRAW_SIZES,
    QUEUE_DRAW_TIERS,
    isQueueDrawSize,
    type QueueDrawSize,
} from '../queueDraw/sizes';
import { drawQueue, type QueueDrawResult } from '../queueDraw/draw';
import type { SongResult } from '../../types';

export const SHUFFLE_QUEUE_TARGETS: Record<QueueDrawSize, { songs: number; minutes: number }> = {
    '1': { songs: QUEUE_DRAW_TIERS['1'].songs, minutes: QUEUE_DRAW_TIERS['1'].minutes },
    '5': { songs: QUEUE_DRAW_TIERS['5'].songs, minutes: QUEUE_DRAW_TIERS['5'].minutes },
    '10': { songs: QUEUE_DRAW_TIERS['10'].songs, minutes: QUEUE_DRAW_TIERS['10'].minutes },
    '20': { songs: QUEUE_DRAW_TIERS['20'].songs, minutes: QUEUE_DRAW_TIERS['20'].minutes },
    '40': { songs: QUEUE_DRAW_TIERS['40'].songs, minutes: QUEUE_DRAW_TIERS['40'].minutes },
};

export const SHUFFLE_QUEUE_SIZES = QUEUE_DRAW_SIZES;
export const DEFAULT_SHUFFLE_QUEUE_SIZE = DEFAULT_QUEUE_DRAW_SIZE;
export const isShuffleQueueSize = isQueueDrawSize;

export type ShufflePickInput = {
    pool: readonly SongResult[];
    size: QueueDrawSize;
    random?: () => number;
};

export type ShufflePickResult = QueueDrawResult<SongResult>;

/** The random button's draw: the whole local library, at the tier the settings picked. */
export const pickShuffleQueue = ({ pool, size, random }: ShufflePickInput): ShufflePickResult | null => (
    drawQueue({ pool, target: QUEUE_DRAW_TIERS[size], random })
);
