// src/services/history/historyDay.ts
// The listener's day. An evening that runs past midnight is one day, so a day begins at 04:00 by
// this device's clock and zone. The same rule the play record used before these tables existed
// (the `folia_recent_plays` cache the backfill reads), kept in one place so a day in `play_daily`
// and a day in that old record are the same day.

export const DAY_BEGINS_HOUR = 4;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** The number of the listener's day that a time falls in, by this device's clock and zone. */
export const dayOf = (at: number): number => Math.floor(
    (at - new Date(at).getTimezoneOffset() * 60 * 1000 - DAY_BEGINS_HOUR * HOUR_MS) / DAY_MS,
);
