import 'fake-indexeddb/auto';

import { beforeEach, describe, expect, it } from 'vitest';
import { appDatabase } from '@/services/appDatabase';
import type { LocalSong } from '@/types';
import {
    HISTORY_BACKFILL_MARKER_KEY,
    backfillPlayHistory,
    isPlayHistoryBackfilled,
} from '@/services/history/historyBackfill';

// test/unit/services/historyBackfill.test.ts
// The record before M3-02a only knew a day and how many times a song was listened to on it. The
// backfill carries those day counts into `play_daily` and the `local_music` counters, and it must
// not invent listens: `play_events` stays empty, because a counted day has no hour.

const LEGACY_KEY = 'folia_recent_plays';

const makeStorage = (): Storage => {
    const map = new Map<string, string>();
    const storage = {
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => { map.set(key, value); },
        removeItem: (key: string) => { map.delete(key); },
        clear: () => { map.clear(); },
        key: (index: number) => Array.from(map.keys())[index] ?? null,
        get length() { return map.size; },
    };
    return storage as Storage;
};

const legacySong = (id: string) => ({ localRef: { songId: id } });

const writeLegacy = (plays: unknown) => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ '#local:': plays }));
};

const seedSong = async (id: string, stats: Record<string, number> = {}) => {
    await appDatabase.local_music.put({ id, name: id, ...stats } as unknown as LocalSong);
};

const resetDatabase = async () => {
    localStorage.clear();
    await appDatabase.delete();
    await appDatabase.open();
};

describe('the legacy play record', () => {
    beforeEach(() => {
        (globalThis as { localStorage?: Storage }).localStorage = makeStorage();
        return resetDatabase();
    });

    it('carries day counts into play_daily, marked legacy', async () => {
        await seedSong('song-a');
        writeLegacy([{ song: legacySong('song-a'), at: 1_700_000_000_000, days: [[19_000, 3], [19_001, 2]] }]);

        const summary = await backfillPlayHistory();

        expect(summary).toMatchObject({ songs: 1, days: 2, plays: 5, skipped: false });
        expect(await appDatabase.play_daily.get('19000:song-a')).toMatchObject({
            day: 19_000, songId: 'song-a', plays: 3, completed: 0, skipped: 0, heardMs: 0, legacy: 1,
        });
        expect(await appDatabase.play_daily.get('19001:song-a')).toMatchObject({ plays: 2, legacy: 1 });
    });

    it('adds the counted plays to the song counters and leaves the first play unknown', async () => {
        await seedSong('song-a', { playCount: 7, lastPlayedAt: 1_600_000_000_000 });
        writeLegacy([{ song: legacySong('song-a'), at: 1_700_000_000_000, days: [[19_000, 3]] }]);

        await backfillPlayHistory();

        const song = await appDatabase.local_music.get('song-a');
        expect(song?.playCount).toBe(10);
        expect(song?.lastPlayedAt).toBe(1_700_000_000_000);
        // A counted day says nothing about when the first play was, so nothing is written there.
        expect(song?.firstPlayedAt).toBeUndefined();
    });

    it('keeps the listens that already have their own day row', async () => {
        await seedSong('song-a');
        await appDatabase.play_daily.put({
            id: '19000:song-a', day: 19_000, songId: 'song-a',
            plays: 4, completed: 2, skipped: 1, heardMs: 500, legacy: 0,
        });
        writeLegacy([{ song: legacySong('song-a'), at: 1_700_000_000_000, days: [[19_000, 3]] }]);

        await backfillPlayHistory();

        // Raised, not overwritten: the day keeps its real listens and its real mark.
        expect(await appDatabase.play_daily.get('19000:song-a')).toMatchObject({ plays: 7, completed: 2, legacy: 0 });
    });

    it('never writes a play event', async () => {
        await seedSong('song-a');
        writeLegacy([{ song: legacySong('song-a'), at: 1_700_000_000_000, days: [[19_000, 3]] }]);

        await backfillPlayHistory();

        expect(await appDatabase.play_events.count()).toBe(0);
    });

    it('keeps day rows for a song the library no longer has', async () => {
        writeLegacy([{ song: legacySong('gone'), at: 1_700_000_000_000, days: [[19_000, 2]] }]);

        await backfillPlayHistory();

        expect(await appDatabase.play_daily.get('19000:gone')).toMatchObject({ plays: 2, legacy: 1 });
        expect(await appDatabase.local_music.get('gone')).toBeUndefined();
    });

    it('reads the record once per profile', async () => {
        await seedSong('song-a');
        writeLegacy([{ song: legacySong('song-a'), at: 1_700_000_000_000, days: [[19_000, 3]] }]);

        await backfillPlayHistory();
        const second = await backfillPlayHistory();

        expect(second.skipped).toBe(true);
        expect(isPlayHistoryBackfilled()).toBe(true);
        // Not counted twice.
        expect(await appDatabase.play_daily.get('19000:song-a')).toMatchObject({ plays: 3 });
    });

    it('does not count the same day twice when the marker never made it to disk', async () => {
        await seedSong('song-a');
        writeLegacy([{ song: legacySong('song-a'), at: 1_700_000_000_000, days: [[19_000, 3]] }]);

        await backfillPlayHistory();
        localStorage.removeItem(HISTORY_BACKFILL_MARKER_KEY);
        await backfillPlayHistory();

        expect(await appDatabase.play_daily.get('19000:song-a')).toMatchObject({ plays: 3 });
    });

    it('ignores a record it cannot read', async () => {
        localStorage.setItem(LEGACY_KEY, 'not json');
        expect(await backfillPlayHistory()).toMatchObject({ songs: 0, days: 0, plays: 0 });

        localStorage.setItem(LEGACY_KEY, JSON.stringify(['nope']));
        expect(await backfillPlayHistory()).toMatchObject({ songs: 0, days: 0, plays: 0 });
    });

    it('ignores day counts that are not whole positive numbers', async () => {
        await seedSong('song-a');
        writeLegacy([{ song: legacySong('song-a'), at: 1, days: [[19_000, 0], ['19_001', 2], [19_002, 1.5], [19_003, 4]] }]);

        const summary = await backfillPlayHistory();

        expect(summary.days).toBe(1);
        expect(await appDatabase.play_daily.get('19003:song-a')).toMatchObject({ plays: 4 });
    });
});
