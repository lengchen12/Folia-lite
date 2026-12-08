// src/services/queueDraw/shuffle.ts
// One way to take a random subset of a pool. Both the queue draw and the discovery batch go
// through here: pulling from the remaining pool costs one splice per song, while a full
// Fisher–Yates shuffle would copy and swap the whole library for a batch of thirty.
//
// The pool order is what makes a draw reproducible: given the same `random`, the same input
// yields the same output, which is how the seeded path promises "same day, same batch".

/**
 * `count` items of `items` in a uniformly random order. Never mutates the input, never repeats an
 * item, and hands back the whole input (shuffled) when `count` exceeds its length.
 */
export const shuffleTake = <T>(items: readonly T[], count: number, random: () => number): T[] => {
    if (count <= 0) return [];
    const pool = items.slice();
    const drawn: T[] = [];
    const wanted = Math.min(count, pool.length);
    while (drawn.length < wanted) {
        const index = Math.floor(random() * pool.length);
        const [picked] = pool.splice(index, 1);
        if (picked !== undefined) drawn.push(picked);
    }
    return drawn;
};

/** The whole input in random order; the same primitive with `count` set to its length. */
export const shuffleAll = <T>(items: readonly T[], random: () => number): T[] => (
    shuffleTake(items, items.length, random)
);
