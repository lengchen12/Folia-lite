import { appDatabase } from '../appDatabase';
import { getStoredJson, getStoredString, setStoredString } from '../../stores/storagePrimitives';
import type { PlayDaily } from '../../types/localHistory';

// src/services/history/historyBackfill.ts
// What the play history can learn from the record it replaces.
//
// Before M3-02a a play was kept as one row per song in localStorage (`folia_recent_plays`, see
// `src/components/app/history/recentPlays.ts`): when it was last played, and how many times it was
// listened to on each of the last thirty days. That record cannot be turned back into listens -
// there is no hour, no length, no way to tell a play through from a skip - so this reads it once
// into `play_daily` (marked `legacy`) and into the six counters on `local_music`. `play_events`
// stays empty: inventing one row per counted day would put a false hour in every picture drawn
// from the detail, and those pictures are the reason the detail is kept at all.
//
// The record itself is left untouched: the explore page and the familiar / stranger queues still
// read it until M3-02c switches them over.

/** Set to `'1'` once the legacy record has been read, so it is not counted twice or read every start. */
export const HISTORY_BACKFILL_MARKER_KEY = 'folia_history_backfill_v1';

/** The record the pre-history build wrote. Read here, never written. */
const LEGACY_PLAYS_KEY = 'folia_recent_plays';

type LegacyDayCount = [day: number, listenings: number];

interface LegacyPlay {
    song?: {
        localRef?: { songId?: string };
        localData?: { id?: string };
    };
    at?: number;
    days?: LegacyDayCount[];
}

export interface HistoryBackfillSummary {
    /** Songs the record knew about, whether or not the library still has them. */
    songs: number;
    /** Day rows written or raised. */
    days: number;
    /** Listenings carried over, as the record counted them. */
    plays: number;
    /** The record had already been read, and nothing was done. */
    skipped: boolean;
}

const EMPTY: HistoryBackfillSummary = { songs: 0, days: 0, plays: 0, skipped: false };

const isDayCount = (value: unknown): value is LegacyDayCount => (
    Array.isArray(value) && value.length === 2
    && Number.isSafeInteger(value[0]) && Number.isSafeInteger(value[1]) && (value[1] as number) > 0
);

/** The library id of a song as the old record wrote it: the reference is all that outlives a run. */
const legacySongId = (play: LegacyPlay): string | null => {
    const fromRef = play.song?.localRef?.songId;
    if (typeof fromRef === 'string' && fromRef.length > 0) return fromRef;
    const fromData = play.song?.localData?.id;
    return typeof fromData === 'string' && fromData.length > 0 ? fromData : null;
};

/** The plays of every scope of the old record, flattened: one library means one scope. */
const legacyPlays = (): LegacyPlay[] => {
    const stored: unknown = getStoredJson(LEGACY_PLAYS_KEY, null);
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return [];
    const plays: LegacyPlay[] = [];
    for (const entries of Object.values(stored as Record<string, unknown>)) {
        if (!Array.isArray(entries)) continue;
        for (const entry of entries) {
            if (typeof entry === 'object' && entry !== null) plays.push(entry as LegacyPlay);
        }
    }
    return plays;
};

/** Has the old record been read already? */
export const isPlayHistoryBackfilled = (): boolean => getStoredString(HISTORY_BACKFILL_MARKER_KEY, '') === '1';

/**
 * Reads the legacy play record into `play_daily` and the `local_music` counters, once per profile.
 *
 * A day row is raised, not overwritten: days that already hold real listens keep them and their
 * `legacy` mark, so a backfill landing on top of a play recorded after the upgrade cannot lower a
 * count. Songs the library no longer has still get their day rows - the counts happened - but
 * there is no `local_music` row to add them to.
 */
export const backfillPlayHistory = async (): Promise<HistoryBackfillSummary> => {
    if (isPlayHistoryBackfilled()) return { ...EMPTY, skipped: true };
    const plays = legacyPlays();
    const summary: HistoryBackfillSummary = { ...EMPTY };
    const bySong = new Map<string, { total: number; lastAt: number }>();

    await appDatabase.transaction('rw', appDatabase.play_daily, appDatabase.local_music, async () => {
        for (const play of plays) {
            const songId = legacySongId(play);
            const days = Array.isArray(play.days) ? play.days.filter(isDayCount) : [];
            if (songId === null || days.length === 0) continue;
            summary.songs += 1;
            let counted = 0;
            for (const [day, listenings] of days) {
                const id = `${day}:${songId}`;
                const existing = await appDatabase.play_daily.get(id);
                // A row this backfill already made for that day is not raised again: the marker
                // below is what normally stops a second run, and this keeps a run that failed
                // before the marker was written from counting the same listenings twice.
                if (existing?.legacy === 1) continue;
                const row: PlayDaily = existing
                    ? { ...existing, plays: existing.plays + listenings }
                    : { id, day, songId, plays: listenings, completed: 0, skipped: 0, heardMs: 0, legacy: 1 };
                await appDatabase.play_daily.put(row);
                summary.days += 1;
                counted += listenings;
            }
            summary.plays += counted;
            const at = Number.isFinite(play.at) ? (play.at as number) : 0;
            const known = bySong.get(songId);
            bySong.set(songId, { total: (known?.total ?? 0) + counted, lastAt: Math.max(known?.lastAt ?? 0, at) });
        }

        for (const [songId, { total, lastAt }] of bySong) {
            const song = await appDatabase.local_music.get(songId);
            if (!song) continue;
            await appDatabase.local_music.update(songId, {
                playCount: (song.playCount ?? 0) + total,
                // The record only knew the last play. A first play is not invented from it.
                lastPlayedAt: Math.max(song.lastPlayedAt ?? 0, lastAt),
            });
        }
    });

    // A profile that cannot store still has its day rows. The marker only spares the next start
    // the read, so failing to write it is not a reason to lose what was just carried over; the
    // legacy check above keeps a second read from counting the same listenings again.
    try {
        setStoredString(HISTORY_BACKFILL_MARKER_KEY, '1');
    } catch {
        /* read again next start; nothing is counted twice */
    }
    return summary;
};
