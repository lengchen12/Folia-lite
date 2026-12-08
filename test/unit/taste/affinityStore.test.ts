import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { appDatabase } from '@/services/appDatabase';
import {
    applyLongPressDislike,
    peekLastManualVote,
    recordManualEvidence,
    resetAffinitySeedMarkerForTests,
    resetManualVoteHistoryForTests,
    undoLastManualVote,
    resetAffinitySessionForTests,
    resetSongAffinity,
    seedAffinityFromLibrary,
    updateAffinityForEvent,
} from '@/services/taste/affinityStore';
import { useAffinitySettingsStore } from '@/stores/useAffinitySettingsStore';
import type { LocalSong } from '@/types';
import type { PlayEvent } from '@/types/localHistory';

const resetDatabase = async (): Promise<void> => {
    await appDatabase.delete();
    await appDatabase.open();
    resetAffinitySessionForTests();
    resetAffinitySeedMarkerForTests();
    resetManualVoteHistoryForTests();
};

const event = (overrides: Partial<PlayEvent> = {}): PlayEvent => ({
    id: `e-${Math.random().toString(16).slice(2)}`,
    songId: 'song-1',
    startedAt: Date.now(),
    endedAt: Date.now() + 180_000,
    heardMs: 180_000,
    durationMs: 180_000,
    completed: 1,
    endReason: 'ended',
    seekCount: 0,
    day: 20_000,
    ...overrides,
});

const libraryRow = (id: string, playCount: number, completedCount: number): LocalSong =>
    ({ id, playCount, completedCount } as unknown as LocalSong);

beforeEach(async () => {
    await resetDatabase();
    useAffinitySettingsStore.setState({ enabled: true });
});

describe('writing affinity from a listen', () => {
    it('a finished song lands above neutral', async () => {
        await updateAffinityForEvent(event());
        const stored = await appDatabase.song_affinity.get('song-1');
        expect(stored).toBeDefined();
        expect(stored?.recent).toBeGreaterThan(50);
    });

    it('a two-second skip lands below neutral', async () => {
        await updateAffinityForEvent(event({ completed: 0, heardMs: 2_000, endReason: 'skipped' }));
        const stored = await appDatabase.song_affinity.get('song-1');
        expect(stored?.recent).toBeLessThan(50);
    });

    it('writes nothing while the switch is off', async () => {
        useAffinitySettingsStore.setState({ enabled: false });
        await updateAffinityForEvent(event());
        expect(await appDatabase.song_affinity.count()).toBe(0);
    });
});

describe('manual evidence', () => {
    it('a favourite adds twenty', async () => {
        await recordManualEvidence('song-1', 'favorite-on');
        const stored = await appDatabase.song_affinity.get('song-1');
        expect(stored?.recent).toBe(70);
    });

    it('an unfavourite takes twenty back', async () => {
        await recordManualEvidence('song-1', 'favorite-on');
        await recordManualEvidence('song-1', 'favorite-off');
        const stored = await appDatabase.song_affinity.get('song-1');
        expect(stored?.recent).toBe(50);
    });

    it('reset goes back to neutral', async () => {
        await recordManualEvidence('song-1', 'favorite-on');
        await resetSongAffinity('song-1');
        const stored = await appDatabase.song_affinity.get('song-1');
        expect(stored?.recent).toBe(50);
        expect(stored?.history).toBe(50);
    });
});

describe('seeding from what is already known', () => {
    it('seeds songs played at least three times, once', async () => {
        await appDatabase.local_music.bulkPut([
            libraryRow('heavy', 10, 9),
            libraryRow('light', 2, 2),
        ]);
        const seeded = await seedAffinityFromLibrary();
        expect(seeded).toBe(1);
        const stored = await appDatabase.song_affinity.get('heavy');
        expect(stored?.recent).toBeGreaterThan(50);
        expect(await appDatabase.song_affinity.get('light')).toBeUndefined();
    });

    it('does not seed twice', async () => {
        await appDatabase.local_music.bulkPut([libraryRow('heavy', 10, 9)]);
        expect(await seedAffinityFromLibrary()).toBe(1);
        expect(await seedAffinityFromLibrary()).toBe(0);
    });
});

describe('manual votes', () => {
    it('counts a like and reports the remaining quota', async () => {
        const outcome = await recordManualEvidence('song-1', 'manual-like');
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) return;
        expect(outcome.direction).toBe('like');
        expect(outcome.row.recent).toBeGreaterThan(50);
        expect(outcome.quotaLeft).toBe(9);
        const stored = await appDatabase.song_affinity.get('song-1');
        expect(stored?.recent).toBe(outcome.row.recent);
    });

    it('refuses the eleventh like of the day', async () => {
        for (let index = 0; index < 10; index += 1) {
            const outcome = await recordManualEvidence('song-1', 'manual-like');
            expect(outcome.ok).toBe(true);
        }
        const extra = await recordManualEvidence('song-1', 'manual-like');
        expect(extra.ok).toBe(false);
        if (extra.ok) return;
        expect(extra.reason).toBe('quota');
    });

    it('does nothing while taste memory is off', async () => {
        useAffinitySettingsStore.setState({ enabled: false });
        const outcome = await recordManualEvidence('song-1', 'manual-like');
        expect(outcome.ok).toBe(false);
        if (outcome.ok) return;
        expect(outcome.reason).toBe('disabled');
        expect(await appDatabase.song_affinity.get('song-1')).toBeUndefined();
    });

    it('takes the vote back, row and all', async () => {
        await recordManualEvidence('song-1', 'manual-like');
        const afterVote = await appDatabase.song_affinity.get('song-1');
        expect(afterVote?.recent).toBeGreaterThan(50);
        expect(peekLastManualVote()?.songId).toBe('song-1');

        const restored = await undoLastManualVote();
        expect(restored?.recent).toBe(50);
        const stored = await appDatabase.song_affinity.get('song-1');
        expect(stored?.recent).toBe(50);
        expect(stored?.manualUpCount ?? 0).toBe(0);
        expect(peekLastManualVote()).toBeNull();
    });

    it('mutes a song for thirty days on a long press, and undoes that too', async () => {
        const outcome = await applyLongPressDislike('song-1');
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) return;
        expect(outcome.row.recent).toBe(20);
        expect(outcome.row.mutedUntil).toBeGreaterThan(Date.now() + 29 * 86_400_000);

        await undoLastManualVote();
        const stored = await appDatabase.song_affinity.get('song-1');
        expect(stored?.recent).toBe(50);
        expect(stored?.mutedUntil).toBeUndefined();
    });
});
