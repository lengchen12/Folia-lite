import { appDatabase } from '../appDatabase';
import { getStoredString, setStoredString } from '../../stores/storagePrimitives';
import { dayOf } from './historyDay';
import { backfillPlayHistory } from './historyBackfill';
import { pruneTombstones } from './songTombstones';

// src/services/history/historyMaintenance.ts
// The two things the play history does on its own, once a session.
//
// 1. Read the record this build replaces into `play_daily` and the `local_music` counters, once.
// 2. Sweep detail older than three years. The day-level roll-up is kept forever, which is what
//    makes the sweep safe: the yearly curve comes from `play_daily`, and only the hour-of-day and
//    weekday pictures need the rows being dropped.
//
// Both are best-effort. A profile whose storage refuses the write should still play music, so a
// failure here is logged and nothing else: the backfill writes its marker only after its
// transaction commits, so a failure is simply retried on the next start.

/** Detail older than this is swept. The day rows for the same period stay. */
export const PLAY_EVENT_RETENTION_DAYS = 3 * 365;

/** Holds the last listener's day the sweep ran on, so it runs once a day rather than every start. */
export const HISTORY_PRUNE_MARKER_KEY = 'folia_history_prune_day_v1';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Drops `play_events` rows that began before the retention window.
 *
 * The window is a plain span of days from now, not listener days: three years is a budget for how
 * much detail to keep, and a row landing on either side of a 04:00 boundary is the same age.
 */
export const prunePlayEvents = async (now: number = Date.now()): Promise<number> => {
    const oldestKept = now - PLAY_EVENT_RETENTION_DAYS * DAY_MS;
    const stale = await appDatabase.play_events.where('startedAt').below(oldestKept).primaryKeys();
    if (stale.length === 0) return 0;
    await appDatabase.play_events.bulkDelete(stale);
    return stale.length;
};

/**
 * Roughly how much one detail row costs on disk: the id, the song id, three numbers, the end
 * reason and the day. IndexedDB stores the same again for each index entry, so the real figure is
 * a multiple of this; the row is a rough promise ("a few MB"), not a measurement.
 */
export const PLAY_EVENT_BYTES = 240;

/** How many detail rows are on disk right now. */
export const countPlayEvents = async (): Promise<number> => appDatabase.play_events.count();

/**
 * Drops every detail row and keeps the day-level roll-up.
 *
 * This is the "make the history smaller without losing the yearly curve" button: the counts, the
 * completion rate and the top songs all come from `play_daily`, so only the hour-of-day and
 * weekday pictures lose their data. Returns how many rows went.
 */
export const clearPlayEvents = async (): Promise<number> => {
    const removed = await appDatabase.play_events.count();
    await appDatabase.play_events.clear();
    return removed;
};

/** Has the sweep run today already? */
export const isHistoryPrunedToday = (now: number = Date.now()): boolean => (
    getStoredString(HISTORY_PRUNE_MARKER_KEY, '') === String(dayOf(now))
);

const rememberPruneDay = (now: number): void => {
    try {
        setStoredString(HISTORY_PRUNE_MARKER_KEY, String(dayOf(now)));
    } catch {
        // Sweeping twice in a day costs a query and deletes nothing; not worth a failure.
    }
};

/**
 * Reads the legacy record if it has not been read, then sweeps stale detail once a day.
 *
 * Called from the library's start-up, after the catalog is ready: the backfill writes to
 * `local_music`, so it must not race the catalog rebuild that owns those rows.
 */
export const startHistoryMaintenance = async (now: number = Date.now()): Promise<void> => {
    try {
        await backfillPlayHistory();
    } catch (error) {
        console.error('[History] the legacy play record could not be read:', error);
    }

    if (isHistoryPrunedToday(now)) return;
    try {
        // Markers for deleted rows expire on the same schedule as the detail they describe.
        await pruneTombstones(now);
        const removed = await prunePlayEvents(now);
        rememberPruneDay(now);
        if (removed > 0) console.log(`[History] swept ${removed} play events older than ${PLAY_EVENT_RETENTION_DAYS} days`);
    } catch (error) {
        console.error('[History] the detail sweep could not run:', error);
    }
};
