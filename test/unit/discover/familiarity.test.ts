import { describe, expect, it } from 'vitest';

import type { LocalSong } from '../../../src/types';
import type { PlayDaily } from '../../../src/types/localHistory';
import {
    DISCOVER_FAMILIAR_ALBUM_MIN_TRACKS,
    DISCOVER_FAMILIAR_PAST_MIN_PLAYS,
    DISCOVER_FAMILIAR_PAST_QUIET_MS,
    DISCOVER_FAMILIAR_RECENT_MIN_PLAYS,
    DISCOVER_FAMILIAR_RECENT_WINDOW_MS,
    DISCOVER_STRANGER_ALBUM_MAX_PLAYS,
    DISCOVER_STRANGER_ALBUM_MIN_TRACKS,
    DISCOVER_STRANGER_NEW_WINDOW_MS,
    DISCOVER_STRANGER_STALE_MS,
    familiarAlbumOf,
    familiarArtistDeepCutsOf,
    familiarPastOf,
    familiarRecentOf,
    lovedSongsOf,
    familiarityOf,
    strangerAlbumOf,
    strangerNeverPlayedOf,
    strangerNewOf,
    strangerStaleOf,
    strangenessOf,
} from '../../../src/services/discover/familiarity';
import { DISCOVER_SECTION_LIMIT } from '../../../src/services/discover/limits';
import { dayOf } from '../../../src/services/history/historyDay';

// test/unit/discover/familiarity.test.ts
// 熟悉 / 陌生 (M3-06b): the score's shape, where each block's edges are, and that a block never
// repeats a song and never exceeds its cap. Every case pins a boundary to the day, because the
// blocks are windows and an off-by-one there is the whole bug.

const NOW = new Date(2026, 0, 15, 12, 0, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

const song = (id: string, overrides: Partial<LocalSong> = {}): LocalSong => ({
    id,
    fileName: `${id}.flac`,
    filePath: `Lib/${id}.flac`,
    folderName: 'Lib',
    title: id,
    titleOrigin: 'import',
    importedMetadata: { title: id, titleSource: 'embedded', artistNames: ['Artist A'] },
    duration: 240_000,
    fileSize: 1,
    mimeType: 'audio/flac',
    addedAt: NOW - 365 * DAY,
    ...overrides,
});

const day = (songId: string, daysAgo: number, plays: number): PlayDaily => ({
    id: `${songId}:${daysAgo}`,
    day: dayOf(NOW - daysAgo * DAY),
    songId,
    plays,
    completed: 0,
    skipped: 0,
    heardMs: plays * 240_000,
    legacy: 0,
});

describe('familiarityOf', () => {
    it('is zero for a song nothing is known about', () => {
        expect(familiarityOf({}, NOW)).toBe(0);
        expect(familiarityOf({ playCount: 0, completedCount: 0, totalHeardMs: 0, lastPlayedAt: 0 }, NOW)).toBe(0);
    });

    it('stops growing at twenty plays', () => {
        const at20 = familiarityOf({ playCount: 20 }, NOW);
        const at200 = familiarityOf({ playCount: 200 }, NOW);
        expect(at20).toBeCloseTo(40, 6);
        expect(at200).toBeCloseTo(at20, 6);
    });

    it('pays for finishing a song and for time heard', () => {
        const tenPlays = familiarityOf({ playCount: 10, completedCount: 0 }, NOW);
        const allFinished = familiarityOf({ playCount: 10, completedCount: 10 }, NOW);
        expect(allFinished - tenPlays).toBeCloseTo(25, 6);

        const anHour = familiarityOf({ totalHeardMs: HOUR }, NOW);
        expect(anHour).toBeCloseTo(20, 6);
    });

    it('spends its recency share over a month of silence', () => {
        const fresh = familiarityOf({ lastPlayedAt: NOW }, NOW);
        const monthOld = familiarityOf({ lastPlayedAt: NOW - 30 * DAY }, NOW);
        expect(fresh).toBeCloseTo(15, 6);
        expect(monthOld).toBeCloseTo(15 / Math.E, 4);
    });

    it('stays inside 0..100 and ignores nonsense counters', () => {
        expect(familiarityOf({ playCount: 1e9, completedCount: 1e9, totalHeardMs: 1e12, lastPlayedAt: NOW }, NOW)).toBe(100);
        expect(familiarityOf({ playCount: -5, totalHeardMs: Number.NaN, lastPlayedAt: -1 }, NOW)).toBe(0);
        expect(familiarityOf({ lastPlayedAt: NOW + 10 * DAY }, NOW)).toBeCloseTo(15, 6);
    });

    it('has a stranger score that is its mirror', () => {
        const stats = { playCount: 7, completedCount: 3, totalHeardMs: 2 * HOUR, lastPlayedAt: NOW - 3 * DAY };
        expect(strangenessOf(stats, NOW)).toBeCloseTo(100 - familiarityOf(stats, NOW), 6);
    });
});

describe('familiarRecentOf (最近常听)', () => {
    it('counts the day rows inside the window, and the counters when there are none', () => {
        const songs = [
            song('from-days', { playCount: 0 }),
            song('from-counters', { playCount: 3, lastPlayedAt: NOW - 5 * DAY }),
            song('too-old', { playCount: 9, lastPlayedAt: NOW - 90 * DAY }),
        ];
        const daily = [day('from-days', 3, DISCOVER_FAMILIAR_RECENT_MIN_PLAYS)];

        expect(familiarRecentOf({ songs, daily, now: NOW }).map(entry => entry.id)).toEqual(['from-counters', 'from-days']);
    });

    it('keeps the window edge and drops the day before it', () => {
        const edgeDays = Math.round(DISCOVER_FAMILIAR_RECENT_WINDOW_MS / DAY);
        const songs = [
            song('edge', { playCount: 4, lastPlayedAt: NOW - DISCOVER_FAMILIAR_RECENT_WINDOW_MS }),
            song('inside', { playCount: 0 }),
            song('outside', { playCount: 0 }),
        ];
        const daily = [day('inside', edgeDays - 1, 2), day('outside', edgeDays + 1, 2)];

        expect(familiarRecentOf({ songs, daily, now: NOW }).map(entry => entry.id)).toEqual(['edge', 'inside']);
    });

    it('needs two plays, and caps the block at its limit', () => {
        const songs = Array.from({ length: DISCOVER_SECTION_LIMIT + 4 }, (_, index) => (
            song(`song-${index}`, { playCount: 2 + index, lastPlayedAt: NOW })
        ));
        songs.push(song('once', { playCount: 1, lastPlayedAt: NOW }));

        const recent = familiarRecentOf({ songs, daily: [], now: NOW });
        expect(recent).toHaveLength(DISCOVER_SECTION_LIMIT);
        expect(recent[0]?.id).toBe(`song-${DISCOVER_SECTION_LIMIT + 3}`);
        expect(recent.some(entry => entry.id === 'once')).toBe(false);
    });
});

describe('familiarPastOf (以前常听)', () => {
    it('wants five plays and three months of silence', () => {
        const songs = [
            song('quiet', { playCount: DISCOVER_FAMILIAR_PAST_MIN_PLAYS, lastPlayedAt: NOW - DISCOVER_FAMILIAR_PAST_QUIET_MS }),
            song('recent', { playCount: 9, lastPlayedAt: NOW - 10 * DAY }),
            song('few-plays', { playCount: DISCOVER_FAMILIAR_PAST_MIN_PLAYS - 1, lastPlayedAt: NOW - 400 * DAY }),
            song('edge-older', { playCount: 6, lastPlayedAt: NOW - DISCOVER_FAMILIAR_PAST_QUIET_MS - 1 }),
        ];

        expect(familiarPastOf({ songs, now: NOW }).map(entry => entry.id)).toEqual(['edge-older', 'quiet']);
    });

    it('keeps a backfilled row that only knows a day count and some listening time', () => {
        const songs = [
            song('legacy', { playCount: 6, totalHeardMs: 20 * 60_000 }),
            song('legacy-quiet', { playCount: 6, totalHeardMs: 60_000 }),
        ];

        expect(familiarPastOf({ songs, now: NOW }).map(entry => entry.id)).toEqual(['legacy']);
    });
});

const albumSongs = (album: string, plays: readonly number[], extra: Partial<LocalSong> = {}): LocalSong[] => (
    plays.map((count, index) => song(`${album}-${index}`, {
        albumContextKey: `Lib/${album}`,
        importedMetadata: {
            title: `${album}-${index}`,
            titleSource: 'embedded',
            artistNames: ['Artist A'],
            albumName: album,
        },
        trackNumber: index + 1,
        playCount: count,
        lastPlayedAt: count > 0 ? NOW - 10 * DAY : 0,
        ...extra,
    }))
);

describe('familiarAlbumOf (把这张补全)', () => {
    it('picks an album that is mostly heard with something left', () => {
        const songs = [
            ...albumSongs('Mostly', [1, 1, 1, 0]),
            ...albumSongs('Half', [1, 1, 0, 0]),
            ...albumSongs('Short', [1, 0]),
        ];

        const pick = familiarAlbumOf({ songs, now: NOW, seed: 1 });
        expect(pick?.name).toBe('Mostly');
        expect(pick?.songs.map(entry => entry.id)).toEqual(['Mostly-3']);
    });

    it('returns nothing when every album is fully heard or too short', () => {
        const songs = [...albumSongs('Done', [1, 1, 1, 1]), ...albumSongs('Short', [1, 0])];
        expect(familiarAlbumOf({ songs, now: NOW, seed: 1 })).toBeNull();
        expect(DISCOVER_FAMILIAR_ALBUM_MIN_TRACKS).toBe(4);
    });
});

describe('familiarArtistDeepCutsOf (熟悉歌手的生歌)', () => {
    it('takes the least played song of an artist with at least two songs', () => {
        const songs = [
            song('known-hit', { playCount: 40, totalHeardMs: 3 * HOUR }),
            song('known-deep', { playCount: 1, totalHeardMs: 60_000 }),
            song('lonely', { playCount: 5, totalHeardMs: 5 * HOUR }),
        ];

        expect(familiarArtistDeepCutsOf({ songs, now: NOW }).map(entry => entry.id)).toEqual(['known-deep']);
    });

    it('prefers the more recently imported file when play counts tie', () => {
        const songs = [
            song('old-file', { playCount: 2, addedAt: NOW - 100 * DAY }),
            song('new-file', { playCount: 2, addedAt: NOW - DAY }),
        ];

        expect(familiarArtistDeepCutsOf({ songs, now: NOW }).map(entry => entry.id)).toEqual(['new-file']);
    });
});

describe('stranger blocks', () => {
    it('从没播过 keeps only unplayed songs, newest import first, minus the muted ones', () => {
        const songs = [
            song('fresh', { playCount: 0, addedAt: NOW - DAY }),
            song('old', { playCount: 0, addedAt: NOW - 300 * DAY }),
            song('played', { playCount: 1 }),
            song('muted', { playCount: 0, addedAt: NOW }),
        ];

        const never = strangerNeverPlayedOf({ songs, now: NOW, mutedIds: new Set(['muted']) });
        expect(never.map(entry => entry.id)).toEqual(['fresh', 'old']);
    });

    it('很久没听 wants at least one play and half a year of silence', () => {
        const songs = [
            song('stale', { playCount: 3, lastPlayedAt: NOW - DISCOVER_STRANGER_STALE_MS }),
            song('stale-longer', { playCount: 1, lastPlayedAt: NOW - DISCOVER_STRANGER_STALE_MS - 30 * DAY }),
            song('fresh', { playCount: 3, lastPlayedAt: NOW - 30 * DAY }),
            song('never', { playCount: 0 }),
        ];

        expect(strangerStaleOf({ songs, now: NOW }).map(entry => entry.id)).toEqual(['stale-longer', 'stale']);
    });

    it('整张没碰过 takes an album with at most one play across it', () => {
        const songs = [
            ...albumSongs('Untouched', [0, 0, 0, 0]),
            ...albumSongs('Once', [1, 0, 0, 0]),
            ...albumSongs('Twice', [1, 1, 0, 0]),
            ...albumSongs('Short', [0, 0]),
        ];

        const pick = strangerAlbumOf({ songs, now: NOW, seed: 3 });
        expect(pick?.songs).toHaveLength(DISCOVER_STRANGER_ALBUM_MIN_TRACKS);
        expect(['Untouched', 'Once']).toContain(pick?.name);
        expect(DISCOVER_STRANGER_ALBUM_MAX_PLAYS).toBe(1);
    });

    it('新入库未播 needs a recent import and no plays', () => {
        const songs = [
            song('new-unplayed', { addedAt: NOW - DISCOVER_STRANGER_NEW_WINDOW_MS, playCount: 0 }),
            song('too-old', { addedAt: NOW - DISCOVER_STRANGER_NEW_WINDOW_MS - 1, playCount: 0 }),
            song('played', { addedAt: NOW - DAY, playCount: 2 }),
            song('muted', { addedAt: NOW - DAY, playCount: 0 }),
        ];

        expect(strangerNewOf({ songs, now: NOW, mutedIds: new Set(['muted']) }).map(entry => entry.id)).toEqual(['new-unplayed']);
    });
});

describe('lovedSongsOf (最喜爱的)', () => {
    it('orders by the taste weight and leaves a zero weight out', () => {
        const songs = [song('low', { playCount: 2 }), song('high', { playCount: 2 }), song('none')];
        const weights = (songId: string) => (songId === 'high' ? 0.8 : songId === 'low' ? 0.3 : 0);

        expect(lovedSongsOf({ songs, now: NOW, weights }).map(entry => entry.id)).toEqual(['high', 'low']);
    });

    it('falls back to how familiar a song is when the model has no row for it', () => {
        const songs = [
            song('known', { playCount: 12, completedCount: 10, totalHeardMs: 3 * HOUR, lastPlayedAt: NOW - DAY }),
            song('unknown'),
        ];

        expect(lovedSongsOf({ songs, now: NOW, weights: () => null }).map(entry => entry.id)).toEqual(['known']);
    });
});
