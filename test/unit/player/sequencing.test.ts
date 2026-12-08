import { describe, expect, it } from 'vitest';
import {
    clampIndex,
    currentIndex,
    cursorAt,
    identityOrder,
    positionOf,
    reorderForQueue,
    reshuffleAround,
    shuffledOrder,
    stepBackward,
    stepForward,
} from '@/player/sequencing';

// deterministically "shuffled" sequences: a random source that walks a fixed list
const sequenceRandom = (values: number[]) => {
    let at = 0;
    return () => {
        const value = values[at % values.length];
        at += 1;
        return value;
    };
};

describe('identityOrder', () => {
    it('counts up to the length', () => {
        expect(identityOrder(4)).toEqual([0, 1, 2, 3]);
    });

    it('is empty for a queue with no songs', () => {
        expect(identityOrder(0)).toEqual([]);
        expect(identityOrder(-3)).toEqual([]);
    });
});

describe('shuffledOrder', () => {
    it('keeps the playing song first and contains every index once', () => {
        const order = shuffledOrder(5, 3, sequenceRandom([0.2, 0.9, 0.4, 0.1]));
        expect(order[0]).toBe(3);
        expect([...order].sort()).toEqual([0, 1, 2, 3, 4]);
    });

    it('is a permutation for every start', () => {
        for (let start = 0; start < 4; start += 1) {
            const order = shuffledOrder(4, start, sequenceRandom([0.7, 0.3, 0.5]));
            expect([...order].sort()).toEqual([0, 1, 2, 3]);
        }
    });

    it('is empty when there is nothing to play', () => {
        expect(shuffledOrder(0, 0)).toEqual([]);
    });
});

describe('clampIndex', () => {
    it('keeps a real index and pulls in the edges', () => {
        expect(clampIndex(2, 5)).toBe(2);
        expect(clampIndex(-1, 5)).toBe(0);
        expect(clampIndex(9, 5)).toBe(4);
        expect(clampIndex(2.7, 5)).toBe(2);
    });

    it('answers -1 for an empty queue', () => {
        expect(clampIndex(0, 0)).toBe(-1);
    });

    it('falls back to the first slot for a number that is not one', () => {
        expect(clampIndex(Number.NaN, 5)).toBe(0);
    });
});

describe('cursorAt', () => {
    it('puts the cursor on the song the listener picked', () => {
        const cursor = cursorAt([4, 2, 0, 3, 1], 0);
        expect(cursor.position).toBe(2);
        expect(currentIndex(cursor)).toBe(0);
    });

    it('starts at the front when the order does not contain the index', () => {
        expect(cursorAt([1, 2], 7).position).toBe(0);
    });
});

describe('stepForward', () => {
    const cursor = cursorAt(identityOrder(3), 0);

    it('moves along the order', () => {
        const next = stepForward(cursor, 'off');
        expect(next.ended).toBe(false);
        expect(currentIndex(next.cursor)).toBe(1);
    });

    it('stops at the end without a loop', () => {
        const last = { order: [0, 1, 2], position: 2 };
        const next = stepForward(last, 'off');
        expect(next.ended).toBe(true);
        expect(currentIndex(next.cursor)).toBe(2);
    });

    it('wraps with loop all', () => {
        const last = { order: [0, 1, 2], position: 2 };
        expect(currentIndex(stepForward(last, 'all').cursor)).toBe(0);
    });

    it('repeats the slot with loop one', () => {
        expect(currentIndex(stepForward(cursor, 'one').cursor)).toBe(0);
    });

    it('ends for an empty queue', () => {
        expect(stepForward({ order: [], position: 0 }, 'all').ended).toBe(true);
    });

    it('walks a shuffled order, not the queue', () => {
        const next = stepForward(cursorAt([2, 0, 1], 2), 'off');
        expect(currentIndex(next.cursor)).toBe(0);
    });
});

describe('stepBackward', () => {
    it('goes back along the order', () => {
        const back = stepBackward({ order: [0, 1, 2], position: 2 }, 'off');
        expect(currentIndex(back.cursor)).toBe(1);
    });

    it('stops at the front without a loop', () => {
        expect(stepBackward({ order: [0, 1, 2], position: 0 }, 'off').ended).toBe(true);
    });

    it('wraps to the tail with loop all', () => {
        expect(currentIndex(stepBackward({ order: [0, 1, 2], position: 0 }, 'all').cursor)).toBe(2);
    });

    it('repeats with loop one', () => {
        expect(currentIndex(stepBackward({ order: [0, 1, 2], position: 1 }, 'one').cursor)).toBe(1);
    });
});

describe('reorderForQueue', () => {
    it('drops indexes the queue no longer has, in sequential order', () => {
        const cursor = reorderForQueue(cursorAt(identityOrder(5), 3), 3, 2, false);
        expect(cursor.order).toEqual([0, 1, 2]);
        expect(currentIndex(cursor)).toBe(2);
    });

    it('appends songs added at the end', () => {
        const cursor = reorderForQueue(cursorAt(identityOrder(2), 1), 4, 1, false);
        expect(cursor.order).toEqual([0, 1, 2, 3]);
        expect(currentIndex(cursor)).toBe(1);
    });

    it('keeps a shuffled order and its extras', () => {
        const cursor = reorderForQueue({ order: [2, 0, 1], position: 1 }, 4, 0, true);
        expect(cursor.order.slice(0, 3)).toEqual([2, 0, 1]);
        expect(cursor.order).toContain(3);
        expect(currentIndex(cursor)).toBe(0);
    });

    it('points at nothing for an emptied queue', () => {
        const cursor = reorderForQueue(cursorAt(identityOrder(2), 0), 0, null, false);
        expect(cursor.order).toEqual([]);
        expect(currentIndex(cursor)).toBeNull();
    });

    it('reorders a 20k queue without going quadratic', () => {
        // Regression guard, not a benchmark: the missing-index pass used to call `kept.includes`
        // once per song (31 ms at 10k). The ceiling is loose so a busy machine does not fail it.
        const big = cursorAt(identityOrder(20000), 19999);
        const started = performance.now();
        const cursor = reorderForQueue(big, 20000, 19999, true);
        expect(performance.now() - started).toBeLessThan(10);
        expect(cursor.order).toHaveLength(20000);
        expect(currentIndex(cursor)).toBe(19999);
    });
});

describe('reshuffleAround', () => {
    it('starts the new order with the playing song', () => {
        const cursor = reshuffleAround(4, 2, sequenceRandom([0.1, 0.6, 0.3]));
        expect(cursor.position).toBe(0);
        expect(currentIndex(cursor)).toBe(2);
    });

    it('starts from the first song when nothing is playing', () => {
        const cursor = reshuffleAround(3, null, sequenceRandom([0.5]));
        expect(currentIndex(cursor)).toBe(0);
    });
});

describe('positionOf', () => {
    it('answers -1 for an index outside the order', () => {
        expect(positionOf([1, 2], 0)).toBe(-1);
    });
});
