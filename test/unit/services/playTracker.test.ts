import 'fake-indexeddb/auto';

import { beforeEach, describe, expect, it } from 'vitest';
import { appDatabase } from '@/services/appDatabase';
import type { LocalSong } from '@/types';
import {
    COMPLETED_SHARE,
    PLAY_THRESHOLD_MS,
    currentListen,
    localHistorySongIdOf,
    noteHeard,
    noteListenEnd,
    noteListenStart,
    noteSeek,
    resetListenForTests,
} from '@/services/history/playTracker';
import { dayOf } from '@/services/history/historyDay';

// test/unit/services/playTracker.test.ts
// One listen, three resolutions: the event, the day it belongs to, and the song's counters. The
// threshold decides whether anything is written at all, and the same rules must hold on both
// playback routes - which is why the tracker is only told how much sound there was, never asked.

const AT = new Date('2026-11-19T10:00:00+07:00').getTime();
const DURATION_MS = 200_000;

const song = (id: string): LocalSong => ({ id, name: `Song ${id}` } as unknown as LocalSong);

const resetDatabase = async () => {
    await appDatabase.delete();
    await appDatabase.open();
};

const seedSong = async (id: string) => {
    await appDatabase.local_music.put({ id, name: id } as unknown as LocalSong);
};

/** A listen of `seconds` of sound, ended at `reason`. */
const listenFor = (seconds: number, reason: Parameters<typeof noteListenEnd>[0], id = 'song-a') => {
    noteListenStart(song(id), DURATION_MS, AT);
    noteHeard(seconds);
    return noteListenEnd(reason, AT + seconds * 1000);
};

describe('what one listen writes', () => {
    beforeEach(async () => {
        resetListenForTests();
        await resetDatabase();
    });

    it('writes nothing for a song skipped inside the play threshold', async () => {
        await seedSong('song-a');

        await listenFor(PLAY_THRESHOLD_MS / 1000 - 1, 'skipped');

        expect(await appDatabase.play_events.count()).toBe(0);
        expect(await appDatabase.play_daily.count()).toBe(0);
        expect((await appDatabase.local_music.get('song-a'))?.playCount).toBeUndefined();
    });

    it('writes the event, the day and the counters for a listen past the threshold', async () => {
        await seedSong('song-a');

        const event = await listenFor(30, 'skipped');

        expect(event).toMatchObject({
            songId: 'song-a',
            startedAt: AT,
            heardMs: 30_000,
            durationMs: DURATION_MS,
            completed: 0,
            endReason: 'skipped',
            seekCount: 0,
            day: dayOf(AT),
        });
        expect(await appDatabase.play_events.count()).toBe(1);
        expect(await appDatabase.play_daily.get(`${dayOf(AT)}:song-a`)).toMatchObject({
            plays: 1, completed: 0, skipped: 1, heardMs: 30_000, legacy: 0,
        });
        expect(await appDatabase.local_music.get('song-a')).toMatchObject({
            playCount: 1, completedCount: 0, skipCount: 1, totalHeardMs: 30_000,
            firstPlayedAt: AT, lastPlayedAt: AT + 30_000,
        });
    });

    it('counts a song heard through as completed and not skipped', async () => {
        await seedSong('song-a');

        await listenFor(DURATION_MS / 1000 * COMPLETED_SHARE, 'replaced');

        expect(await appDatabase.play_daily.get(`${dayOf(AT)}:song-a`)).toMatchObject({
            plays: 1, completed: 1, skipped: 0,
        });
        expect(await appDatabase.local_music.get('song-a')).toMatchObject({
            playCount: 1, completedCount: 1, skipCount: 0,
        });
    });

    it('treats a song that reached its end as completed even when the share is short', async () => {
        await seedSong('song-a');

        // 60 of 200 seconds is below the share; the end is what says it was listened to.
        await listenFor(60, 'ended');

        expect((await appDatabase.play_events.toArray())[0]).toMatchObject({ completed: 1, endReason: 'ended' });
        expect((await appDatabase.local_music.get('song-a'))?.completedCount).toBe(1);
    });

    it('adds a second listen to the same day instead of writing another row for it', async () => {
        await seedSong('song-a');

        await listenFor(30, 'ended');
        noteListenStart(song('song-a'), DURATION_MS, AT + 60_000);
        noteHeard(40);
        await noteListenEnd('skipped', AT + 100_000);

        expect(await appDatabase.play_events.count()).toBe(2);
        expect(await appDatabase.play_daily.count()).toBe(1);
        expect(await appDatabase.play_daily.get(`${dayOf(AT)}:song-a`)).toMatchObject({
            plays: 2, completed: 1, skipped: 1, heardMs: 70_000,
        });
    });

    it('keeps the earliest start and the latest end on the song', async () => {
        await seedSong('song-a');

        await listenFor(30, 'ended');
        noteListenStart(song('song-a'), DURATION_MS, AT + 10 * 60_000);
        noteHeard(30);
        await noteListenEnd('ended', AT + 11 * 60_000);

        expect(await appDatabase.local_music.get('song-a')).toMatchObject({
            firstPlayedAt: AT,
            lastPlayedAt: AT + 11 * 60_000,
        });
    });

    it('counts seeks but does not add them to the heard time', async () => {
        await seedSong('song-a');
        noteListenStart(song('song-a'), DURATION_MS, AT);
        noteHeard(20);
        noteSeek();
        noteSeek();

        const event = await noteListenEnd('replaced', AT + 30_000);

        expect(event).toMatchObject({ heardMs: 20_000, seekCount: 2 });
    });

    it('writes the day row for a song the library no longer holds', async () => {
        const event = await listenFor(30, 'ended', 'gone-song');

        expect(event?.songId).toBe('gone-song');
        expect(await appDatabase.play_daily.get(`${dayOf(AT)}:gone-song`)).toMatchObject({ plays: 1 });
        expect(await appDatabase.local_music.get('gone-song')).toBeUndefined();
    });

    it('writes nothing the second time a listen is ended', async () => {
        await seedSong('song-a');

        await listenFor(30, 'ended');
        const again = await noteListenEnd('ended');

        expect(again).toBeNull();
        expect(await appDatabase.play_events.count()).toBe(1);
    });
});

describe('which song a listen belongs to', () => {
    it('reads the library id from a local reference, then from the song, then from its local data', () => {
        expect(localHistorySongIdOf({ localRef: { songId: 'a' } })).toBe('a');
        expect(localHistorySongIdOf({ localRef: {}, localData: { id: 'b' } })).toBe('b');
        expect(localHistorySongIdOf({ id: 42 })).toBe('42');
        expect(localHistorySongIdOf(null)).toBeNull();
        expect(localHistorySongIdOf({ name: 'no id' })).toBeNull();
    });

    it('continues the listen already counted when the same song starts again on another route', () => {
        resetListenForTests();
        noteListenStart(song('song-a'), 0, AT);
        noteHeard(20);
        noteListenStart(song('song-a'), DURATION_MS, AT);

        expect(currentListen()).toMatchObject({ songId: 'song-a', heardMs: 20_000, durationMs: DURATION_MS });
    });

    it('starts a new listen when the song changes', () => {
        resetListenForTests();
        noteListenStart(song('song-a'), DURATION_MS, AT);
        noteHeard(20);
        noteListenStart(song('song-b'), DURATION_MS, AT);

        expect(currentListen()).toMatchObject({ songId: 'song-b', heardMs: 0 });
    });
});
