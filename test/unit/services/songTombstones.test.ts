import 'fake-indexeddb/auto';

import { beforeEach, describe, expect, it } from 'vitest';
import { appDatabase } from '@/services/appDatabase';
import type { LocalSong } from '@/types';
import {
    TOMBSTONE_LIMIT,
    TOMBSTONE_RETENTION_DAYS,
    carryTombstoneStats,
    claimTombstone,
    claimTombstoneByFingerprint,
    pruneTombstones,
    rememberDeletedSong,
    rememberDeletedSongById,
} from '@/services/history/songTombstones';

// test/unit/services/songTombstones.test.ts
// A deleted row leaves a marker; a file that comes back takes it. The rules worth holding on to are
// the refusals: nothing to restore means nothing to remember, a key with two markers is ambiguous so
// nobody claims it, and a marker is spent once.

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-11-19T10:00:00+07:00').getTime();

const song = (overrides: Partial<LocalSong> = {}): LocalSong => ({
    id: 'local_old',
    identityKey: 'song|artist|album|120',
    playCount: 7,
    completedCount: 5,
    skipCount: 2,
    totalHeardMs: 1_600_000,
    firstPlayedAt: 1_000,
    lastPlayedAt: 2_000,
    ...overrides,
} as unknown as LocalSong);

const resetDatabase = async () => {
    await appDatabase.delete();
    await appDatabase.open();
};

beforeEach(async () => {
    await resetDatabase();
});

describe('rememberDeletedSong', () => {
    it('writes a marker with the id and the counters', async () => {
        expect(await rememberDeletedSong(song(), NOW)).toBe(true);
        const markers = await appDatabase.local_music_tombstones.toArray();
        expect(markers).toHaveLength(1);
        expect(markers[0]).toMatchObject({
            id: 'local_old',
            identityKey: 'song|artist|album|120',
            deletedAt: NOW,
            playCount: 7,
            completedCount: 5,
            skipCount: 2,
            totalHeardMs: 1_600_000,
            firstPlayedAt: 1_000,
            lastPlayedAt: 2_000,
        });
    });

    it('remembers nothing without an identity key', async () => {
        expect(await rememberDeletedSong(song({ identityKey: undefined }), NOW)).toBe(false);
        expect(await appDatabase.local_music_tombstones.count()).toBe(0);
    });

    it('remembers nothing when the row was never listened to', async () => {
        expect(await rememberDeletedSong(song({
            playCount: 0,
            completedCount: 0,
            skipCount: 0,
            totalHeardMs: 0,
            firstPlayedAt: undefined,
            lastPlayedAt: undefined,
        }), NOW)).toBe(false);
        expect(await appDatabase.local_music_tombstones.count()).toBe(0);
    });

    it('looks the row up by id for the delete paths', async () => {
        await appDatabase.local_music.put(song());
        expect(await rememberDeletedSongById('local_old', NOW)).toBe(true);
        expect(await appDatabase.local_music_tombstones.count()).toBe(1);
        expect(await rememberDeletedSongById('local_missing', NOW)).toBe(false);
    });
});

describe('claimTombstone', () => {
    it('hands the marker over once', async () => {
        await rememberDeletedSong(song(), NOW);
        const marker = await claimTombstone('song|artist|album|120', NOW + 1);
        expect(marker?.id).toBe('local_old');
        expect(await claimTombstone('song|artist|album|120', NOW + 2)).toBeNull();
    });

    it('refuses a key that two markers claim', async () => {
        await rememberDeletedSong(song({ id: 'local_a' }), NOW);
        await rememberDeletedSong(song({ id: 'local_b' }), NOW);
        expect(await claimTombstone('song|artist|album|120', NOW)).toBeNull();
        expect(await appDatabase.local_music_tombstones.count()).toBe(2);
    });

    it('has nothing for an unknown or absent key', async () => {
        expect(await claimTombstone('nobody', NOW)).toBeNull();
        expect(await claimTombstone(null, NOW)).toBeNull();
        expect(await claimTombstone(undefined, NOW)).toBeNull();
    });
});

describe('carryTombstoneStats', () => {
    it('restores the counters the marker kept', async () => {
        await rememberDeletedSong(song(), NOW);
        const marker = await claimTombstone('song|artist|album|120', NOW);
        const returning: LocalSong = song({ id: 'local_new' } as Partial<LocalSong>);
        const fresh: Partial<LocalSong> = { id: 'local_new' } as Partial<LocalSong>;
        carryTombstoneStats(fresh as LocalSong, marker!);
        expect(fresh.playCount).toBe(7);
        expect(fresh.completedCount).toBe(5);
        expect(fresh.lastPlayedAt).toBe(2_000);
        // The marker says nothing about the title or the file, so nothing is invented there.
        expect(returning.title).toBeUndefined();
    });

    it('leaves absent counters absent', async () => {
        await rememberDeletedSong(song({ completedCount: undefined, skipCount: undefined }), NOW);
        const marker = await claimTombstone('song|artist|album|120', NOW);
        const returning: Partial<LocalSong> = {} as Partial<LocalSong>;
        carryTombstoneStats(returning as LocalSong, marker!);
        expect(returning.playCount).toBe(7);
        expect('completedCount' in returning).toBe(false);
        expect('skipCount' in returning).toBe(false);
    });
});

describe('pruneTombstones', () => {
    it('drops markers that waited out their stay', async () => {
        await appDatabase.local_music_tombstones.put({
            id: 'old',
            identityKey: 'a',
            deletedAt: NOW - (TOMBSTONE_RETENTION_DAYS + 1) * DAY_MS,
        });
        await appDatabase.local_music_tombstones.put({
            id: 'fresh',
            identityKey: 'b',
            deletedAt: NOW - 1 * DAY_MS,
        });
        expect(await pruneTombstones(NOW)).toBe(1);
        expect(await appDatabase.local_music_tombstones.count()).toBe(1);
        expect(await appDatabase.local_music_tombstones.get('fresh')).toBeTruthy();
    });

    it('keeps the table under its ceiling, oldest first', async () => {
        const bulk = Array.from({ length: TOMBSTONE_LIMIT + 3 }, (_value, index) => ({
            id: `m${index}`,
            identityKey: `k${index}`,
            deletedAt: NOW - index * 1000,
        }));
        await appDatabase.local_music_tombstones.bulkPut(bulk);
        expect(await pruneTombstones(NOW)).toBe(3);
        expect(await appDatabase.local_music_tombstones.count()).toBe(TOMBSTONE_LIMIT);
        expect(await appDatabase.local_music_tombstones.get('m0')).toBeTruthy();
        expect(await appDatabase.local_music_tombstones.get(`m${TOMBSTONE_LIMIT + 2}`)).toBeUndefined();
    });
});

describe('claimTombstoneByFingerprint', () => {
    it('remembers the byte size and the length, so a retag can still find the marker', async () => {
        await rememberDeletedSong(song({ fileSize: 41_102_271, duration: 240_000 } as Partial<LocalSong>), NOW);
        const markers = await appDatabase.local_music_tombstones.toArray();
        expect(markers[0]).toMatchObject({ fileSize: 41_102_271, durationMs: 240_000 });
    });

    it('claims the marker when the key changed but the bytes did not', async () => {
        await rememberDeletedSong(song({ fileSize: 41_102_271, duration: 240_000 } as Partial<LocalSong>), NOW);
        // The file came back with new tags: its key no longer matches, its size and length do.
        const marker = await claimTombstoneByFingerprint({ size: 41_102_271, durationMs: 240_150 }, NOW + 1);
        expect(marker?.id).toBe('local_old');
        expect(marker?.playCount).toBe(7);
        expect(await appDatabase.local_music_tombstones.count()).toBe(0);
    });

    it('refuses the length beyond the tolerance and any other size', async () => {
        await rememberDeletedSong(song({ fileSize: 1_000, duration: 240_000 } as Partial<LocalSong>), NOW);
        expect(await claimTombstoneByFingerprint({ size: 1_000, durationMs: 240_201 }, NOW)).toBeNull();
        expect(await claimTombstoneByFingerprint({ size: 1_001, durationMs: 240_000 }, NOW)).toBeNull();
        expect(await appDatabase.local_music_tombstones.count()).toBe(1);
    });

    it('refuses a marker that carries no fingerprint', async () => {
        await rememberDeletedSong(song(), NOW);
        expect(await claimTombstoneByFingerprint({ size: undefined as never, durationMs: 240_000 }, NOW)).toBeNull();
        expect(await claimTombstoneByFingerprint({ size: 5, durationMs: 5 }, NOW)).toBeNull();
        expect(await appDatabase.local_music_tombstones.count()).toBe(1);
    });

    it('refuses when two markers are the same size and length', async () => {
        await rememberDeletedSong(song({ id: 'local_a', fileSize: 1_000, duration: 240_000 } as Partial<LocalSong>), NOW);
        await rememberDeletedSong(song({ id: 'local_b', fileSize: 1_000, duration: 240_100 } as Partial<LocalSong>), NOW);
        expect(await claimTombstoneByFingerprint({ size: 1_000, durationMs: 240_000 }, NOW)).toBeNull();
        expect(await appDatabase.local_music_tombstones.count()).toBe(2);
    });

    it('spends the marker once', async () => {
        await rememberDeletedSong(song({ fileSize: 1_000, duration: 240_000 } as Partial<LocalSong>), NOW);
        expect(await claimTombstoneByFingerprint({ size: 1_000, durationMs: 240_000 }, NOW)).toBeTruthy();
        expect(await claimTombstoneByFingerprint({ size: 1_000, durationMs: 240_000 }, NOW)).toBeNull();
    });
});
