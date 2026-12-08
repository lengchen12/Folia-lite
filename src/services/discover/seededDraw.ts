// src/services/discover/seededDraw.ts
// The discovery page draws from a seed instead of `Math.random()`: the same day, the same
// 「换一批」counter and the same library must produce the same batch, so going Back to the wall (or
// re-entering it) never reshuffles what the user was looking at. Everything here is pure; the
// reproducibility promise is covered by `test/unit/discover/seededDraw.test.ts`.

import { shuffleTake } from '../queueDraw/shuffle';

const SEED_SEPARATOR = '\u0001';
/**
 * 32-bit FNV-1a over the joined inputs.
 *
 * Parts are separated by a control character so `['ab', 'c']` and `['a', 'bc']` do not collide.
 */
export const hashSeed = (parts: readonly (string | number)[]): number => {
    const text = parts.map(part => String(part)).join(SEED_SEPARATOR);
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
};

/** mulberry32: tiny, fast, deterministic. The same seed gives the same call sequence. */
export const seededRandom = (seed: number): (() => number) => {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 0x100000000;
    };
};

/**
 * Draw `count` items in seeded order.
 *
 * The shuffle itself lives in `services/queueDraw/shuffle` so the queue draw and this batch cannot
 * drift apart; all this layer adds is a deterministic random source. A discovery batch is 30 songs
 * out of a library that can hold tens of thousands, and the prefix of the seeded sequence is exactly
 * what the whole list in seeded order gives.
 */
export const drawSeeded = <T>(items: readonly T[], count: number, seed: number): T[] => (
    shuffleTake(items, count, seededRandom(seed))
);

/** The whole input in seeded order; does not mutate. */
export const seededShuffle = <T>(items: readonly T[], seed: number): T[] => (
    shuffleTake(items, items.length, seededRandom(seed))
);

/**
 * The local calendar day (`YYYY-MM-DD`) of `now`.
 *
 * Deliberately the local day, not UTC: "今天这一批" should change when the user's clock says the
 * day changed, the same way the rest of the app reads listening days.
 */
export const dayKeyOf = (now: number): string => {
    const date = new Date(now);
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
};
