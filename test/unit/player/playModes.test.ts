import { describe, expect, it } from 'vitest';

import {
    DEFAULT_PLAY_MODE,
    PLAY_MODES,
    cursorAt,
    identityOrder,
    isPlayMode,
    isShuffleMode,
    loopOfPlayMode,
    nextPlayMode,
    reorderForQueue,
    reshuffleAround,
    stepForwardManual,
    stepForwardMode,
    type PlayMode,
} from '@/player/sequencing';

const cursorAtEnd = () => cursorAt(identityOrder(3), 2);
const cursorAtStart = () => cursorAt(identityOrder(3), 0);

describe('play modes', () => {
    it('walks the list and wraps around at the end in list-loop', () => {
        const result = stepForwardMode(cursorAtEnd(), 'list-loop');

        expect(result.ended).toBe(false);
        expect(result.cursor.position).toBe(0);
        expect(result.cursor.order).toEqual([0, 1, 2]);
    });

    it('stops at the end in list-play without moving the cursor', () => {
        const cursor = cursorAtEnd();
        const result = stepForwardMode(cursor, 'list-play');

        expect(result.ended).toBe(true);
        expect(result.cursor).toEqual(cursor);
    });

    it('repeats the same song in one-loop and never ends', () => {
        const cursor = cursorAtEnd();
        const result = stepForwardMode(cursor, 'one-loop');

        expect(result.ended).toBe(false);
        expect(result.cursor).toEqual(cursor);
    });

    it('ends the queue on the current song in one-play', () => {
        const cursor = cursorAtEnd();
        const result = stepForwardMode(cursor, 'one-play');

        expect(result.ended).toBe(true);
        expect(result.cursor).toEqual(cursor);
    });

    it('wraps the shuffled order at the end in shuffle', () => {
        const shuffled = reshuffleAround(4, 2, () => 0.5);
        const atEnd = { order: shuffled.order, position: shuffled.order.length - 1 };
        const result = stepForwardMode(atEnd, 'shuffle');

        expect(result.ended).toBe(false);
        expect(result.cursor.position).toBe(0);
        expect(result.cursor.order).toEqual(shuffled.order);
    });

    it('lets a manual next press leave a single-song mode', () => {
        const result = stepForwardManual(cursorAtStart(), 'one-play');

        expect(result.ended).toBe(false);
        expect(result.cursor.position).toBe(1);
    });

    it('maps each mode onto the loop semantics the rest of the app understands', () => {
        const table: Array<[PlayMode, 'off' | 'all' | 'one']> = [
            ['list-loop', 'all'],
            ['list-play', 'off'],
            ['shuffle', 'all'],
            ['one-loop', 'one'],
            ['one-play', 'off'],
        ];

        table.forEach(([mode, loop]) => expect(loopOfPlayMode(mode)).toBe(loop));
    });

    it('cycles through all five modes and comes back to the first', () => {
        let mode = DEFAULT_PLAY_MODE;
        const seen: PlayMode[] = [mode];
        for (let step = 0; step < PLAY_MODES.length - 1; step += 1) {
            mode = nextPlayMode(mode);
            seen.push(mode);
        }

        expect(seen).toEqual([...PLAY_MODES]);
        expect(nextPlayMode(mode)).toBe(DEFAULT_PLAY_MODE);
        expect(DEFAULT_PLAY_MODE).toBe('list-loop');
    });

    it('rejects values that are not a mode', () => {
        expect(isPlayMode('list-loop')).toBe(true);
        expect(isPlayMode('shuffle')).toBe(true);
        expect(isPlayMode('all')).toBe(false);
        expect(isPlayMode(undefined)).toBe(false);
        expect(isPlayMode('one')).toBe(false);
        expect(isShuffleMode('shuffle')).toBe(true);
        expect(isShuffleMode('list-loop')).toBe(false);
    });

    it('keeps the playing song first when shuffle is switched on mid-play', () => {
        const cursor = reshuffleAround(5, 3, () => 0.42);

        expect(cursor.position).toBe(0);
        expect(cursor.order[0]).toBe(3);
        expect([...cursor.order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
    });

    it('aims the cursor at the song, not at the index it used to have', () => {
        // 拖歌之后同一个下标指向的是另一首歌（M2-33 ③）。游标必须按「新数组里的位置」重建，
        // 否则下一首会走错地方——听众看到的就是「我拖了歌，它却放了别的」。
        const before = cursorAt(identityOrder(4), 1);
        const queueAfterDrag = ['d', 'a', 'b', 'c'];
        const playingIndexAfterDrag = queueAfterDrag.indexOf('b');
        const staleIndex = 1;

        const aimed = reorderForQueue(before, queueAfterDrag.length, playingIndexAfterDrag, false);
        const stale = reorderForQueue(before, queueAfterDrag.length, staleIndex, false);

        expect(queueAfterDrag[aimed.position]).toBe('b');
        expect(queueAfterDrag[stale.position]).toBe('a');
    });

    it('leaves the queue order alone when the mode changes', () => {
        PLAY_MODES.forEach(mode => {
            const result = stepForwardMode(cursorAtEnd(), mode);

            expect([...result.cursor.order].sort((a, b) => a - b)).toEqual([0, 1, 2]);
        });
    });
});
