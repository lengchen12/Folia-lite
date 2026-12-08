import { describe, expect, it, vi } from 'vitest';

import type { LocalSong } from '../../../src/types';

// test/unit/player/modePools.test.ts
// Which records the three machine modes draw from. Since the queues and the smart-playlist page were
// put on one scoring, the pool reads the counters **on the row** (`playCount`, `completedCount`,
// `totalHeardMs`, `lastPlayedAt`) instead of re-reading `local_music`, so these cases need no database.
// The rest of `startQueue` (playback, stores, drawing) is stubbed: this file is only about the pool.

vi.mock('@/components/app/playback/currentSong', () => ({ makeSongCurrent: vi.fn() }));
vi.mock('@/services/db', () => ({ getLocalSongs: vi.fn(async () => []) }));
vi.mock('@/services/playbackAdapters', () => ({ buildLocalQueue: vi.fn(() => []) }));
vi.mock('@/stores/useAudioSettingsStore', () => ({
    useAudioSettingsStore: {
        getState: () => ({ shuffleQueueSize: '1', autoPlayGeneratedQueue: false }),
    },
}));
vi.mock('@/stores/usePlaybackStore', () => ({ setPlayQueue: vi.fn(), setQueueSource: vi.fn() }));
vi.mock('@/player/playerCommands', () => ({ playSongNow: vi.fn() }));

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const NOW = Date.now();

type Stats = {
    plays?: number;
    completed?: number;
    heardMs?: number;
    lastPlayedAt?: number;
    addedAt?: number;
};

/** Only the fields the pool and the score read; a library record is far larger than this. */
const song = (id: string, stats: Stats = {}): LocalSong => ({
    id,
    name: id,
    duration: 200_000,
    playCount: stats.plays ?? 0,
    completedCount: stats.completed ?? 0,
    totalHeardMs: stats.heardMs ?? 0,
    lastPlayedAt: stats.lastPlayedAt ?? 0,
    addedAt: stats.addedAt ?? NOW - 90 * DAY,
} as unknown as LocalSong);

/** Comfortably above `FAMILIAR_QUEUE_MIN_SCORE`: twelve plays, most of them finished, played yesterday. */
const wellPlayed = (id: string, overrides: Stats = {}): LocalSong => song(id, {
    plays: 12,
    completed: 10,
    heardMs: 3 * HOUR,
    lastPlayedAt: NOW - DAY,
    ...overrides,
});

const library = (): LocalSong[] => [song('a'), song('b'), song('c'), song('d')];

describe('poolForMode', () => {
    it('draws the whole library for shuffle', async () => {
        const { poolForMode } = await import('../../../src/player/startQueue');

        await expect(poolForMode('shuffle', library())).resolves.toHaveLength(4);
    });

    it('keeps only the songs the shared score calls familiar', async () => {
        const { poolForMode } = await import('../../../src/player/startQueue');
        const songs = [
            ...Array.from({ length: 10 }, (_, index) => wellPlayed(`heard-${index}`)),
            song('once', { plays: 1, lastPlayedAt: NOW - DAY }),
            song('never'),
        ];

        const pool = await poolForMode('familiar', songs, 2);

        // Enough songs clear the line, so nothing is topped up.
        expect(pool).toHaveLength(10);
        expect(pool.map(entry => entry.id)).not.toContain('once');
        expect(pool.map(entry => entry.id)).not.toContain('never');
    });

    it('orders familiar by the score, then by when it was last played', async () => {
        const { poolForMode } = await import('../../../src/player/startQueue');
        const songs = [
            wellPlayed('older', { lastPlayedAt: NOW - 10 * DAY }),
            wellPlayed('newer'),
            wellPlayed('most', { plays: 20, completed: 18 }),
        ];

        const pool = await poolForMode('familiar', songs);

        expect(pool.map(entry => entry.id)).toEqual(['most', 'newer', 'older']);
    });

    it('caps the familiar pool at eight draws worth of songs', async () => {
        const { poolForMode } = await import('../../../src/player/startQueue');
        const wide = Array.from({ length: 60 }, (_, index) => wellPlayed(`s${String(index).padStart(2, '0')}`));

        const pool = await poolForMode('familiar', wide, 5);

        expect(pool).toHaveLength(40);
    });

    it('keeps songs under the familiar line out, even when the queue would be short', async () => {
        const { poolForMode } = await import('../../../src/player/startQueue');
        const songs = [
            wellPlayed('heard'),
            song('twice', { plays: 2, lastPlayedAt: NOW - DAY }),
            song('later', { plays: 1, lastPlayedAt: NOW - 2 * DAY }),
        ];

        const pool = await poolForMode('familiar', songs, 5);

        // 只有 'heard' 过线；'twice'/'later' 是播过但没到线的，不再拿来补位（补位就是它过去像随机的原因）。
        expect(pool.map(entry => entry.id)).toEqual(['heard']);
    });

    it('leaves the songs played recently out of stranger', async () => {
        const { poolForMode } = await import('../../../src/player/startQueue');
        const songs = [
            song('never'),
            song('recent', { plays: 2, lastPlayedAt: NOW - 10 * DAY }),
            song('stale', { plays: 6, lastPlayedAt: NOW - 200 * DAY }),
        ];

        const pool = await poolForMode('stranger', songs);

        expect(pool.map(entry => entry.id)).toEqual(['never', 'stale']);
    });

    it('orders stranger by the least played, then by the oldest listen', async () => {
        const { poolForMode } = await import('../../../src/player/startQueue');
        const songs = [
            song('stale-late', { plays: 3, lastPlayedAt: NOW - 200 * DAY }),
            song('never-late', { addedAt: NOW - 5 * DAY }),
            song('never-early', { addedAt: NOW - 400 * DAY }),
            song('stale-early', { plays: 1, lastPlayedAt: NOW - 300 * DAY }),
        ];

        const pool = await poolForMode('stranger', songs);

        // Never played first (by id as the last tie-break), then the least played.
        expect(pool.map(entry => entry.id)).toEqual(['never-early', 'never-late', 'stale-early', 'stale-late']);
    });

    it('looks at when a song was added for the never-played ones', async () => {
        const { poolForMode } = await import('../../../src/player/startQueue');
        const songs = [
            song('old-arrival', { addedAt: NOW - 400 * DAY }),
            song('new-arrival', { addedAt: NOW - DAY }),
        ];

        const pool = await poolForMode('stranger', songs);

        // Both are never played; the tie-break is the id, not the arrival date.
        expect(pool.map(entry => entry.id)).toEqual(['new-arrival', 'old-arrival']);
    });

    it('offers the whole library to both modes before anything has been played', async () => {
        const { poolForMode } = await import('../../../src/player/startQueue');

        const familiar = await poolForMode('familiar', library());
        expect(familiar.map(entry => entry.id)).toEqual(['a', 'b', 'c', 'd']);

        const stranger = await poolForMode('stranger', library());
        expect(stranger.map(entry => entry.id)).toEqual(['a', 'b', 'c', 'd']);
    });

    it('falls back to the whole library when every song was played recently', async () => {
        const { poolForMode } = await import('../../../src/player/startQueue');
        const songs = ['a', 'b', 'c', 'd'].map(id => song(id, { plays: 1, lastPlayedAt: NOW - DAY }));

        await expect(poolForMode('stranger', songs)).resolves.toHaveLength(4);
    });
});
