import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

import { appDatabase } from '../../../src/services/appDatabase';
import { loadRecentListens, loadReplayedSongs } from '../../../src/services/history/recentListens';
import type { PlayDaily } from '../../../src/types/localHistory';

// test/unit/services/recentListens.test.ts
// The two lists the explore wall stands up, now that they come from the history tables (M3-02e).
// The real database is used: the ordering is Dexie's, so mocking it would test the mock.

const song = (id: string, extra: { playCount?: number; lastPlayedAt?: number } = {}) => ({
    id,
    name: `Song ${id}`,
    playCount: extra.playCount ?? 0,
    ...extra,
} as never);

const daily = (day: number, songId: string): PlayDaily => ({ id: `${day}:${songId}`, day, songId, plays: 1, completed: 0, skipped: 1, heardMs: 1_000, legacy: 0 });

describe('recentListens', () => {
    beforeEach(async () => {
        appDatabase.close();
        await appDatabase.delete();
        await appDatabase.open();
    });

    it('lists each song once, the newest day first', async () => {
        await appDatabase.local_music.bulkPut([song('a'), song('b'), song('c')] as never);
        await appDatabase.play_daily.bulkPut([
            daily(100, 'a'),
            daily(200, 'b'),
            daily(150, 'a'),
        ]);

        const rows = await loadRecentListens();

        expect(rows.map(row => row.id)).toEqual(['b', 'a']);
    });

    it('keeps the newest day of a song that was played on several days', async () => {
        await appDatabase.local_music.put(song('a') as never);
        await appDatabase.play_daily.bulkPut([daily(10, 'a'), daily(90, 'a'), daily(40, 'a')]);

        const rows = await loadRecentListens();

        expect(rows.map(row => row.id)).toEqual(['a']);
    });

    it('skips a song that has left the library without shortening the list', async () => {
        await appDatabase.local_music.bulkPut([song('a'), song('c')] as never);
        await appDatabase.play_daily.bulkPut([daily(300, 'gone'), daily(200, 'a'), daily(100, 'c')]);

        const rows = await loadRecentListens();

        expect(rows.map(row => row.id)).toEqual(['a', 'c']);
    });

    it('honours the limit and answers nothing for an empty history', async () => {
        await appDatabase.local_music.bulkPut([song('a'), song('b')] as never);
        await appDatabase.play_daily.bulkPut([daily(200, 'a'), daily(100, 'b')]);

        await expect(loadRecentListens(1)).resolves.toHaveLength(1);
        await expect(loadRecentListens(0)).resolves.toHaveLength(0);

        await appDatabase.play_daily.clear();
        await expect(loadRecentListens()).resolves.toEqual([]);
    });

    it('lists the replay list by plays, then by when it was heard last', async () => {
        await appDatabase.local_music.bulkPut([
            song('once', { playCount: 1, lastPlayedAt: 900 }),
            song('often', { playCount: 7, lastPlayedAt: 100 }),
            song('twice-old', { playCount: 2, lastPlayedAt: 200 }),
            song('twice-new', { playCount: 2, lastPlayedAt: 800 }),
        ] as never);

        const rows = await loadReplayedSongs();

        expect(rows.map(row => row.id)).toEqual(['often', 'twice-new', 'twice-old']);
    });

    it('breaks a full tie by song id and respects the limit', async () => {
        await appDatabase.local_music.bulkPut([
            song('d', { playCount: 3, lastPlayedAt: 50 }),
            song('b', { playCount: 3, lastPlayedAt: 50 }),
        ] as never);

        await expect(loadReplayedSongs()).resolves.toMatchObject([{ id: 'b' }, { id: 'd' }]);
        await expect(loadReplayedSongs(1)).resolves.toMatchObject([{ id: 'b' }]);
    });
});
