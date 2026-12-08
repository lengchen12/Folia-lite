// src/player/sequencing.ts
//
// Which song comes next, as pure arithmetic over a queue length and a play order.
//
// The order is an explicit list of queue indices, because shuffle must be able to answer "what was
// the previous song" — picking a random index at each step cannot. Sequential playback uses the
// identity order, so one code path serves both.

export type LoopMode = 'off' | 'all' | 'one';

/**
 * How the queue moves on: the five ways listeners expect a player to behave. The order the queue
 * is shown in never changes — shuffle only changes the order it is walked in.
 *
 * list-loop   列表循环: next in order, wrapping to the first song at the end
 * list-play   列表播放: next in order, stopping at the end
 * shuffle     随机循环: next in a shuffled order, wrapping at the end
 * one-loop    单曲循环: the same song again
 * one-play    单曲播放: stop when the song ends
 */
export type PlayMode = 'list-loop' | 'list-play' | 'shuffle' | 'one-loop' | 'one-play';

export const PLAY_MODES: readonly PlayMode[] = ['list-loop', 'list-play', 'shuffle', 'one-loop', 'one-play'];

export const DEFAULT_PLAY_MODE: PlayMode = 'list-loop';

export const isPlayMode = (value: unknown): value is PlayMode => (
    value === 'list-loop' || value === 'list-play' || value === 'shuffle'
    || value === 'one-loop' || value === 'one-play'
);

/** The next mode a repeat button steps to. */
export const nextPlayMode = (mode: PlayMode): PlayMode => (
    PLAY_MODES[(PLAY_MODES.indexOf(mode) + 1) % PLAY_MODES.length]
);

/** Whether the queue is walked in a shuffled order. */
export const isShuffleMode = (mode: PlayMode): boolean => mode === 'shuffle';

/** The loop semantics a mode has for everything that only understands off/all/one. */
export const loopOfPlayMode = (mode: PlayMode): LoopMode => {
    if (mode === 'list-play' || mode === 'one-play') return 'off';
    if (mode === 'one-loop') return 'one';
    return 'all';
};

/** Where playback stands: an order to walk and how far along it we are. */
export type PlayCursor = {
    order: number[];
    position: number;
};

export const identityOrder = (count: number): number[] => (
    Array.from({ length: Math.max(0, count) }, (_unused, index) => index)
);

/**
 * A shuffled order that starts at `start`. Fisher-Yates over every index but the start, then the
 * start at the front, so turning shuffle on keeps the current song playing.
 */
export const shuffledOrder = (
    count: number,
    start: number,
    random: () => number = Math.random,
): number[] => {
    if (count <= 0) return [];
    const safeStart = clampIndex(start, count);
    const rest = identityOrder(count).filter(index => index !== safeStart);
    for (let i = rest.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        const swap = rest[i];
        rest[i] = rest[j];
        rest[j] = swap;
    }
    return [safeStart, ...rest];
};

export const clampIndex = (index: number, count: number): number => {
    if (count <= 0) return -1;
    if (!Number.isFinite(index)) return 0;
    if (index < 0) return 0;
    if (index >= count) return count - 1;
    return Math.floor(index);
};

/** Where an index sits inside an order. -1 when the order does not contain it. */
export const positionOf = (order: number[], index: number): number => order.indexOf(index);

/** A cursor that plays `index` first in the given order. */
export const cursorAt = (order: number[], index: number): PlayCursor => ({
    order,
    position: Math.max(0, positionOf(order, index)),
});

export type StepResult = { cursor: PlayCursor; ended: boolean };

/**
 * The next slot. `ended` means the queue ran out and loop did not cover it: callers stop, they do
 * not wrap. With `loop === 'one'` the same slot comes back, which is what a repeat-one press of
 * "next" should do in a queue the listener built.
 */
export const stepForward = (cursor: PlayCursor, loop: LoopMode): StepResult => {
    const { order, position } = cursor;
    if (order.length === 0) return { cursor, ended: true };
    if (loop === 'one') return { cursor, ended: false };
    if (position + 1 < order.length) {
        return { cursor: { order, position: position + 1 }, ended: false };
    }
    if (loop === 'all') return { cursor: { order, position: 0 }, ended: false };
    return { cursor, ended: true };
};

/** The previous slot. `loop === 'one'` repeats, as above. Running off the front stops. */
export const stepBackward = (cursor: PlayCursor, loop: LoopMode): StepResult => {
    const { order, position } = cursor;
    if (order.length === 0) return { cursor, ended: true };
    if (loop === 'one') return { cursor, ended: false };
    if (position - 1 >= 0) {
        return { cursor: { order, position: position - 1 }, ended: false };
    }
    if (loop === 'all') return { cursor: { order, position: order.length - 1 }, ended: false };
    return { cursor, ended: true };
};

/**
 * The slot a finished song moves to. Single-song modes do not walk the order: one repeats, the
 * other stops where it is.
 */
export const stepForwardMode = (cursor: PlayCursor, mode: PlayMode): StepResult => {
    if (mode === 'one-play') return { cursor, ended: true };
    if (mode === 'one-loop') return { cursor, ended: false };
    return stepForward(cursor, loopOfPlayMode(mode));
};

/** A manual next press always walks the order, even in a single-song mode. */
export const stepForwardManual = (cursor: PlayCursor, mode: PlayMode): StepResult => (
    stepForward(cursor, mode === 'one-loop' || mode === 'one-play' ? 'off' : loopOfPlayMode(mode))
);

/** A manual previous press always walks the order, even in a single-song mode. */
export const stepBackwardManual = (cursor: PlayCursor, mode: PlayMode): StepResult => (
    stepBackward(cursor, mode === 'one-loop' || mode === 'one-play' ? 'off' : loopOfPlayMode(mode))
);

/** The queue index a cursor points at, or null when it points nowhere. */
export const currentIndex = (cursor: PlayCursor): number | null => (
    cursor.position >= 0 && cursor.position < cursor.order.length
        ? cursor.order[cursor.position]
        : null
);

/**
 * Rebuild the order after the queue itself changed length (a song was removed, added, or moved).
 * Keeping the playing song where it is matters more than keeping the rest in place.
 */
export const reorderForQueue = (
    previous: PlayCursor,
    nextCount: number,
    playing: number | null,
    shuffled: boolean,
): PlayCursor => {
    if (nextCount <= 0) return { order: [], position: 0 };
    if (!shuffled) {
        const order = identityOrder(nextCount);
        return { order, position: Math.max(0, playing === null ? 0 : clampIndex(playing, nextCount)) };
    }
    const kept = previous.order.filter(index => index < nextCount);
    // `kept` can be the whole queue on a 10k-song reorder; `includes` in the filter made this
    // quadratic (31 ms at 10k). A set keeps the same order for a linear pass.
    const keptSet = new Set(kept);
    const missing = identityOrder(nextCount).filter(index => !keptSet.has(index));
    const order = [...kept, ...missing];
    if (playing === null) return { order, position: 0 };
    const at = positionOf(order, clampIndex(playing, nextCount));
    return { order, position: Math.max(0, at) };
};

/** A fresh shuffled order that keeps `playing` first. Used when shuffle is turned on mid-play. */
export const reshuffleAround = (count: number, playing: number | null, random = Math.random): PlayCursor => {
    const start = playing === null ? 0 : clampIndex(playing, count);
    const order = shuffledOrder(count, start, random);
    return { order, position: 0 };
};
