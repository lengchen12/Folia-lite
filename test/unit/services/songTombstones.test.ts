import 'fake-indexeddb/auto';

import { beforeEach, describe, expect, it } from 'vitest';
import { appDatabase } from '@/services/appDatabase';
import type { LocalSong } from '@/types';
import type { SongTombstone } from '@/types/localHistory';
import {
    carryTombstoneStats,
    claimTombstone,
    claimTombstoneByFingerprint,
    claimTombstoneByPath,
    rememberDeletedSong,
    rememberDeletedSongById,
} from '@/services/history/songTombstones';

// test/unit/services/songTombstones.test.ts
// A deleted row leaves a marker; a file that comes back takes it. The rules worth holding on to are
// the refusals: a row without an identity key is remembered by nobody, a key (or a path) with two
// markers is ambiguous so nobody claims it, and a marker is spent once. A row that was never played
// is remembered too — its id and its arrival date are what the playlists and the clock need.
//
// Markers are permanent now: no test asserts an age or a count would drop one.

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

    it('remembers an unplayed row too, with its id, path and arrival date', async () => {
        expect(await rememberDeletedSong(song({
            playCount: 0,
            completedCount: 0,
            skipCount: 0,
            totalHeardMs: 0,
            firstPlayedAt: undefined,
            lastPlayedAt: undefined,
            addedAt: 1_700_000_000_000,
            filePath: 'Library/Album/01 - Song.flac',
        }), NOW)).toBe(true);
        const markers = await appDatabase.local_music_tombstones.toArray();
        expect(markers).toHaveLength(1);
        expect(markers[0]).toMatchObject({
            id: 'local_old',
            identityKey: 'song|artist|album|120',
            filePath: 'Library/Album/01 - Song.flac',
            addedAt: 1_700_000_000_000,
            deletedAt: NOW,
        });
        expect('playCount' in markers[0]).toBe(true);
        expect(markers[0].playCount ?? 0).toBe(0);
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

    it('restores the date the song first arrived', async () => {
        await rememberDeletedSong(song({ addedAt: 1_700_000_000_000 }), NOW);
        const marker = await claimTombstone('song|artist|album|120', NOW);
        const returning: Partial<LocalSong> = { id: 'local_new', addedAt: 1_790_000_000_000 } as Partial<LocalSong>;
        carryTombstoneStats(returning as LocalSong, marker!);
        expect(returning.addedAt).toBe(1_700_000_000_000);
    });

    it('leaves the arrival date alone when the marker has none', () => {
        const marker = { id: 'local_old', identityKey: 'k', deletedAt: NOW } as SongTombstone;
        const returning: Partial<LocalSong> = { id: 'local_new', addedAt: 1_790_000_000_000 } as Partial<LocalSong>;
        carryTombstoneStats(returning as LocalSong, marker);
        expect(returning.addedAt).toBe(1_790_000_000_000);
    });
});

describe('claimTombstoneByPath', () => {
    it('claims the marker filed under the same path when the key and the bytes both changed', async () => {
        await rememberDeletedSong(song({ filePath: 'Library/Album/01 - Song.flac' }), NOW);
        const marker = await claimTombstoneByPath('Library/Album/01 - Song.flac', NOW + 1);
        expect(marker?.id).toBe('local_old');
        expect(await appDatabase.local_music_tombstones.count()).toBe(0);
    });

    it('refuses a path two markers share, an unknown path and an empty one', async () => {
        await rememberDeletedSong(song({ id: 'local_a', filePath: 'Library/Album/01 - Song.flac' }), NOW);
        await rememberDeletedSong(song({ id: 'local_b', filePath: 'Library/Album/01 - Song.flac' }), NOW);
        expect(await claimTombstoneByPath('Library/Album/01 - Song.flac', NOW)).toBeNull();
        expect(await claimTombstoneByPath('Library/Other.flac', NOW)).toBeNull();
        expect(await claimTombstoneByPath(null, NOW)).toBeNull();
        expect(await claimTombstoneByPath(undefined, NOW)).toBeNull();
        expect(await appDatabase.local_music_tombstones.count()).toBe(2);
    });

    it('does not claim a marker that was written after the scan started', async () => {
        await rememberDeletedSong(song({ filePath: 'Library/Album/01 - Song.flac' }), NOW);
        expect(await claimTombstoneByPath('Library/Album/01 - Song.flac', NOW - 1)).toBeNull();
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
