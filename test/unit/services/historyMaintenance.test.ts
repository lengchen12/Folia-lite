import 'fake-indexeddb/auto';

import { beforeEach, describe, expect, it } from 'vitest';
import { appDatabase } from '@/services/appDatabase';
import type { PlayEvent } from '@/types/localHistory';
import {
    HISTORY_PRUNE_MARKER_KEY,
    PLAY_EVENT_RETENTION_DAYS,
    clearPlayEvents,
    countPlayEvents,
    isHistoryPrunedToday,
    prunePlayEvents,
    startHistoryMaintenance,
} from '@/services/history/historyMaintenance';

// test/unit/services/historyMaintenance.test.ts
// Detail is kept three years and the day-level roll-up forever, so the sweep can only take rows
// old enough that nothing but the hour-of-day picture still needs them.

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);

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

const writeEvent = async (id: string, startedAt: number) => {
    const event: PlayEvent = {
        id,
        songId: 'song-a',
        startedAt,
        endedAt: startedAt + 1000,
        heardMs: 1000,
        durationMs: 1000,
        completed: 1,
        endReason: 'ended',
        seekCount: 0,
        day: 19_000,
    };
    await appDatabase.play_events.put(event);
};

const resetDatabase = async () => {
    localStorage.clear();
    await appDatabase.delete();
    await appDatabase.open();
};

describe('the detail sweep', () => {
    beforeEach(() => {
        (globalThis as { localStorage?: Storage }).localStorage = makeStorage();
        return resetDatabase();
    });

    it('drops rows older than the retention window and keeps the rest', async () => {
        const olderThanWindow = NOW - (PLAY_EVENT_RETENTION_DAYS + 1) * DAY_MS;
        const insideWindow = NOW - (PLAY_EVENT_RETENTION_DAYS - 1) * DAY_MS;
        await writeEvent('old', olderThanWindow);
        await writeEvent('fresh', insideWindow);

        expect(await prunePlayEvents(NOW)).toBe(1);

        expect(await appDatabase.play_events.get('old')).toBeUndefined();
        expect(await appDatabase.play_events.get('fresh')).toBeTruthy();
    });

    it('keeps a row that is exactly on the boundary', async () => {
        await writeEvent('boundary', NOW - PLAY_EVENT_RETENTION_DAYS * DAY_MS);

        expect(await prunePlayEvents(NOW)).toBe(0);
        expect(await appDatabase.play_events.get('boundary')).toBeTruthy();
    });

    it('sweeps once a day, not once a start', async () => {
        await writeEvent('old', NOW - (PLAY_EVENT_RETENTION_DAYS + 1) * DAY_MS);

        await startHistoryMaintenance(NOW);
        expect(isHistoryPrunedToday(NOW)).toBe(true);
        expect(await appDatabase.play_events.count()).toBe(0);

        // A row that appears after the sweep and is stale is left for tomorrow.
        await writeEvent('late', NOW - (PLAY_EVENT_RETENTION_DAYS + 2) * DAY_MS);
        await startHistoryMaintenance(NOW);
        expect(await appDatabase.play_events.get('late')).toBeTruthy();

        // Tomorrow's run takes it.
        await startHistoryMaintenance(NOW + DAY_MS);
        expect(await appDatabase.play_events.get('late')).toBeUndefined();
    });

    it('sweeps even when the legacy record has nothing to give', async () => {
        await writeEvent('old', NOW - (PLAY_EVENT_RETENTION_DAYS + 1) * DAY_MS);

        await startHistoryMaintenance(NOW);

        expect(await appDatabase.play_events.count()).toBe(0);
        expect(isHistoryPrunedToday(NOW)).toBe(true);
    });

    it('counts the detail that is still there, and clears it on request', async () => {
        await writeEvent('a', NOW);
        await writeEvent('b', NOW);

        expect(await countPlayEvents()).toBe(2);
        expect(await clearPlayEvents()).toBe(2);
        expect(await countPlayEvents()).toBe(0);
        expect(await clearPlayEvents()).toBe(0);
    });

    it('keeps the day rows when the detail goes', async () => {
        await writeEvent('a', NOW);
        await appDatabase.play_daily.put({
            id: '19000:song-a',
            day: 19_000,
            songId: 'song-a',
            plays: 3,
            completed: 2,
            skipped: 1,
            heardMs: 500_000,
            legacy: 0,
        });

        await clearPlayEvents();

        expect(await appDatabase.play_daily.get('19000:song-a')).toBeTruthy();
    });

    it('records the sweep day so the next start reads it', async () => {
        await startHistoryMaintenance(NOW);

        expect(localStorage.getItem(HISTORY_PRUNE_MARKER_KEY)).toBeTruthy();
        expect(isHistoryPrunedToday(NOW + DAY_MS)).toBe(false);
    });
});
