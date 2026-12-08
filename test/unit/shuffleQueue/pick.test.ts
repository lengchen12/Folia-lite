import { describe, expect, it } from 'vitest';
import type { SongResult } from '../../../src/types';
import { SHUFFLE_QUEUE_TARGETS, pickShuffleQueue } from '../../../src/services/shuffleQueue';

type LocalSongResult = SongResult & { isLocal: true; localRef: { songId: string } };

const song = (n: number, minutes = 3): LocalSongResult => ({
    id: -n,
    name: `Song ${n}`,
    artists: [{ id: 0, name: 'Artist' }],
    album: { id: 0, name: 'Album' },
    durationMs: minutes * 60_000,
    isLocal: true,
    localRef: { songId: `s${n}` },
    sourceRef: { kind: 'local', mediaId: `s${n}` },
});

const library = (count: number, minutes = 3): LocalSongResult[] => (
    Array.from({ length: count }, (_, index) => song(index + 1, minutes))
);

/** A deterministic stand-in for Math.random, so an order can be asserted, not just its properties. */
const seeded = (seed: number) => {
    let state = seed;
    return () => {
        state = (state * 1664525 + 1013904223) % 0x100000000;
        return state / 0x100000000;
    };
};

const keys = (songs: readonly SongResult[]) => songs.map(entry => String(entry.id));

describe('pickShuffleQueue', () => {
    it('takes the target count when the library is long enough', () => {
        const picked = pickShuffleQueue({ pool: library(30), size: '10', random: seeded(7) });

        expect(picked).not.toBeNull();
        expect(picked!.songs).toHaveLength(10);
        expect(picked!.targetCount).toBe(10);
        expect(picked!.repeated).toBe(false);
        expect(picked!.totalMs).toBe(10 * 3 * 60_000);
    });

    it('never hands out the same song twice when the library is big enough', () => {
        const picked = pickShuffleQueue({ pool: library(30), size: '20', random: seeded(3) });

        expect(new Set(keys(picked!.songs)).size).toBe(20);
    });

    it('grows the queue when short songs leave it well under the target duration', () => {
        // 10 songs of one minute is 10 minutes against a 30 minute target: the count climbs.
        const picked = pickShuffleQueue({ pool: library(40, 1), size: '10', random: seeded(11) });

        expect(picked!.songs.length).toBeGreaterThan(10);
        expect(picked!.songs.length).toBeLessThanOrEqual(20);
    });

    it('stops growing at twice the target count', () => {
        const picked = pickShuffleQueue({ pool: library(60, 0.5), size: '5', random: seeded(5) });

        expect(picked!.songs.length).toBe(10);
    });

    it('drops songs when long songs overshoot the target duration', () => {
        // 10 songs of ten minutes is 100 minutes against a 30 minute target.
        const picked = pickShuffleQueue({ pool: library(20, 10), size: '10', random: seeded(2) });

        expect(picked!.songs.length).toBeLessThan(10);
        expect(picked!.songs.length).toBeGreaterThanOrEqual(6);
    });

    it('keeps the number it was asked for when the duration lands inside the band', () => {
        // 3.5 minute songs: 10 of them is 35 minutes, inside the band around 30 (36 is the roof).
        const picked = pickShuffleQueue({ pool: library(30, 3.5), size: '10', random: seeded(9) });

        expect(picked!.songs).toHaveLength(10);
    });

    it('deals again from a small library, without the same song twice in a row', () => {
        const picked = pickShuffleQueue({ pool: library(3), size: '10', random: seeded(4) });

        expect(picked!.songs).toHaveLength(10);
        expect(picked!.repeated).toBe(true);

        const dealt = keys(picked!.songs);
        for (let i = 1; i < dealt.length; i += 1) {
            expect(dealt[i]).not.toBe(dealt[i - 1]);
        }
    });

    it('never opens a round with the song the previous round closed on', () => {
        // Two songs, ten slots: five rounds. Each seam is the only place a repeat could look fixed.
        const picked = pickShuffleQueue({ pool: library(2), size: '10', random: seeded(17) });
        const dealt = keys(picked!.songs);

        for (let i = 1; i < dealt.length; i += 1) {
            expect(dealt[i]).not.toBe(dealt[i - 1]);
        }
    });

    it('repeats one song when the library holds one song', () => {
        const picked = pickShuffleQueue({ pool: library(1), size: '5', random: seeded(1) });

        expect(picked!.songs).toHaveLength(5);
        expect(new Set(keys(picked!.songs)).size).toBe(1);
        expect(picked!.repeated).toBe(true);
    });

    it('returns null for an empty library', () => {
        expect(pickShuffleQueue({ pool: [], size: '10' })).toBeNull();
    });

    it('counts a song with no duration as three minutes', () => {
        const pool = library(10).map((entry, index) => (
            index === 0 ? { ...entry, durationMs: 0 } : entry
        ));
        const picked = pickShuffleQueue({ pool, size: '10', random: seeded(6) });

        expect(picked!.totalMs).toBe(9 * 3 * 60_000 + 3 * 60_000);
    });

    it('is deterministic for a given random source', () => {
        const first = pickShuffleQueue({ pool: library(30), size: '10', random: seeded(42) });
        const second = pickShuffleQueue({ pool: library(30), size: '10', random: seeded(42) });

        expect(keys(first!.songs)).toEqual(keys(second!.songs));
    });

    it('shuffles: two seeds do not produce the same order', () => {
        const first = pickShuffleQueue({ pool: library(30), size: '10', random: seeded(1) });
        const second = pickShuffleQueue({ pool: library(30), size: '10', random: seeded(2) });

        expect(keys(first!.songs)).not.toEqual(keys(second!.songs));
    });

    it('has a target for every length the settings offer', () => {
        expect(SHUFFLE_QUEUE_TARGETS['5']).toEqual({ songs: 5, minutes: 15 });
        expect(SHUFFLE_QUEUE_TARGETS['10']).toEqual({ songs: 10, minutes: 30 });
        expect(SHUFFLE_QUEUE_TARGETS['20']).toEqual({ songs: 20, minutes: 60 });
        expect(SHUFFLE_QUEUE_TARGETS['40']).toEqual({ songs: 40, minutes: 120 });
    });
});
