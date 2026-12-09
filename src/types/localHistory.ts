// src/types/localHistory.ts
// The play history's own records (M3-02a). Two tables, on purpose:
//
// - `play_events` is one listen, with when it began and ended and how much of it really sounded.
//   It is the only source of the hour-of-day and weekday pictures, and it is the only thing the
//   three-year retention sweeps.
// - `play_daily` is how many times a song was listened to on one listener's day. It is kept
//   forever, so it outlives the detail it was counted from: a year after the fact the day-level
//   curve is still true, while the hour it happened at is gone.
//
// `local_music` carries six counters beside these so ranking is an index read. They are sums of
// what the two tables hold and are written in the same transaction as them.

/** Why a listen ended. `ended` is the song running out; the rest are the ways a song is cut short. */
export type PlayEndReason = 'ended' | 'skipped' | 'replaced' | 'error' | 'quit';

/** One listen: a row of `play_events`. Kept three years. */
export interface PlayEvent {
    /** `${startedAt.toString(36)}-${rand}` */
    id: string;
    /** `local_music.id` */
    songId: string;
    /** When the song began sounding, in ms. */
    startedAt: number;
    /** When the listen was closed, in ms. */
    endedAt: number;
    /** How long the song actually sounded: pause and dragging the position do not count. */
    heardMs: number;
    /** The length the song was believed to have at the time, so a percentage can be recomputed later. */
    durationMs: number;
    /** `heardMs >= durationMs * 0.95` when the listen was closed. */ 
    completed: 0 | 1;
    endReason: PlayEndReason;
    /** How many times the position was dragged during this listen. Positions themselves are not kept. */
    seekCount: number;
    /** The listener's day the listen began on (see `src/services/history/historyDay.ts`). */
    day: number;
    /** The listening session this row belonged to (30 minutes of quiet starts a new one). */
    sessionId?: string;
    /** Where the song came from, when the caller knows. S4 fills this in. */
    playSource?: 'explore' | 'familiar' | 'manual' | 'queue';
    /** How early the listen was cut, for the taste engine. `none` when it was not a skip. */
    skipKind?: 'none' | 'mid' | 'quick';
}

/** A day of listenings of one song: a row of `play_daily`. Kept forever. */
export interface PlayDaily {
    /** `${day}:${songId}` */
    id: string;
    day: number;
    songId: string;
    plays: number;
    completed: number;
    skipped: number;
    heardMs: number;
    /** 1 when the row was written from a record that only knew a day count (before M3-02a). */
    legacy: 0 | 1;
}

/**
 * The six counters `local_music` carries. They are the sum of the day rows for that song: a copy,
 * not a second account, which is why they are written in the same transaction as what they sum.
 */
export interface LocalSongPlayStats {
    /** How many listens began. Absent means 0. */
    playCount?: number;
    /** How many of them ran to their end (`completed`). */
    completedCount?: number;
    /** How many were cut short before that. */
    skipCount?: number;
    /** How long the song has sounded in total, in ms. */
    totalHeardMs?: number;
    /** When the song was first listened to, in ms. Absent for a song only known from a day count. */
    firstPlayedAt?: number;
    /** When the song was last listened to, in ms. */
    lastPlayedAt?: number;
}

/**
 * What a row leaves behind when its file goes away, so a file that comes back can claim it.
 * Kept out of `local_music` so the library never shows a ghost row; `id` is the old row's id,
 * which is what a returning file inherits.
 */
export interface SongTombstone extends LocalSongPlayStats {
    /** The id the deleted row had — inheriting it is the whole point of the marker. */
    id: string;
    /** `identityKeyOfSong` of the row when it left; what a returning file is matched on. */
    identityKey: string;
    /** Byte size when it left; with `durationMs` this survives a retag that changed the key. */
    fileSize?: number;
    /** Length in ms when it left. */
    durationMs?: number;
    /** The path it left under; the last chance to recognise a file whose tags were rewritten too. */
    filePath?: string;
    /** When the row first appeared, so a file that comes back keeps its "arrived" date. */
    addedAt?: number;
    /**
     * The first few hundred characters of the lyrics, stripped of timestamps and punctuation. Only
     * used to rank suggestions: a title and an artist are not enough to tell a studio cut from a
     * live take, and the words are the cheapest signal that survives both.
     */
    lyricsSample?: string;
    deletedAt: number;
}

export const isPlayEndReason = (value: unknown): value is PlayEndReason => (
    value === 'ended' || value === 'skipped' || value === 'replaced' || value === 'error' || value === 'quit'
);
/**
 * 历史看板的集合 id。放在叶子类型文件里，是因为 library/core 与 services/history 都要用它，
 * 而 core 不许反向依赖 services。
 */
export const HISTORY_BOARD_ID = 'history-board' as const;
/** 历史看板的六张门卡各自的集合 id（虚拟集合：现算，不落盘）。 */
export const HISTORY_TOP10_ID = 'history-top10' as const;
export const HISTORY_TOP30_ID = 'history-top30' as const;
export const HISTORY_TOP100_ID = 'history-top100' as const;
export const HISTORY_ARTISTS_ID = 'history-artists' as const;
export const HISTORY_ALBUMS_ID = 'history-albums' as const;
export const HISTORY_RECENT_ID = 'history-recent' as const;
